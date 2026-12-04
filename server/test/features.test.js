import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, adminClient, managerClient } from './helpers.js';
import { localDate } from '../src/services/tz.js';

let S, admin, m1, m2;
before(async () => { S = await startServer(); admin = await adminClient(S.base); m1 = await managerClient(S.base, 1); m2 = await managerClient(S.base, 2); });
after(async () => { await S.close(); });

const someCustomer = (branchIdx = 0) => S.db.prepare('SELECT id FROM customers WHERE branch_id = ? LIMIT 1').get(S.branchIds[branchIdx]).id;

// ---------- products ----------
test('products: admin creates, updates, deactivates; duplicate SKU is 409; managers read active only', async () => {
  const bad = await admin.post('/api/admin/products', { sku: 'X', name: 'Bad', price: 10 });
  assert.equal(bad.status, 400, 'SKU too short rejected');
  const c = await admin.post('/api/admin/products', { sku: 'TEST-001', name: 'Test Widget', category: 'Test', price: 249.5 });
  assert.equal(c.status, 201);
  assert.equal(c.body.price_cents, 24950, 'rupees stored as cents');
  assert.equal((await admin.post('/api/admin/products', { sku: 'test-001', name: 'Dup', price: 1 })).status, 409, 'SKU unique, case-insensitive');
  const u = await admin.patch(`/api/admin/products/${c.body.id}`, { price: 299, category: 'Gadgets' });
  assert.equal(u.body.price_cents, 29900);
  // manager reads active catalogue, admin sees inactive after deactivation
  await admin.patch(`/api/admin/products/${c.body.id}`, { status: 'inactive' });
  assert.ok(!(await m1.get('/api/manager/products?q=Widget')).body.data.some((p) => p.id === c.body.id), 'inactive hidden from manager');
  assert.ok((await admin.get('/api/admin/products?q=Widget&status=inactive')).body.data.some((p) => p.id === c.body.id));
  await admin.patch(`/api/admin/products/${c.body.id}`, { status: 'active' });
});

test('purchase with line items: server prices the bill, snapshots names, forbids double-sourcing the total', async () => {
  const cid = someCustomer();
  const prod = (await m1.get('/api/manager/products')).body.data[0];
  const both = await m1.post(`/api/manager/customers/${cid}/purchases`, { amount: 100, payment_method: 'upi', items: [{ product_id: prod.id, qty: 2 }] });
  assert.equal(both.status, 400, 'amount + items rejected');
  const neither = await m1.post(`/api/manager/customers/${cid}/purchases`, { payment_method: 'upi' });
  assert.equal(neither.status, 400);
  const unknown = await m1.post(`/api/manager/customers/${cid}/purchases`, { payment_method: 'upi', items: [{ product_id: 999999, qty: 1 }] });
  assert.equal(unknown.status, 400);
  const r = await m1.post(`/api/manager/customers/${cid}/purchases`, { payment_method: 'card', items: [{ product_id: prod.id, qty: 3 }] });
  assert.equal(r.status, 201);
  const detail = await m1.get(`/api/manager/customers/${cid}/purchases/${r.body.id}`);
  assert.equal(detail.body.amount_cents, prod.price_cents * 3, 'total = qty * catalogue price');
  assert.equal(detail.body.items.length, 1);
  assert.equal(detail.body.items[0].unit_price_cents, prod.price_cents, 'price snapshot');
  assert.ok(detail.body.description.includes(prod.name), 'auto description');
  assert.equal(detail.body.customer.id, cid, 'invoice context');
  // price change later must NOT rewrite the snapshot
  await admin.patch(`/api/admin/products/${prod.id}`, { price: (prod.price_cents / 100) + 111 });
  const again = await m1.get(`/api/manager/customers/${cid}/purchases/${r.body.id}`);
  assert.equal(again.body.items[0].unit_price_cents, prod.price_cents);
  await admin.patch(`/api/admin/products/${prod.id}`, { price: prod.price_cents / 100 });
  // cross-branch purchase detail is 404 for another manager
  assert.equal((await m2.get(`/api/manager/customers/${cid}/purchases/${r.body.id}`)).status, 404);
});

// ---------- tags & tiers ----------
test('tags: create is idempotent by name, assign replaces the set, list filters by tag', async () => {
  const t1 = await m1.post('/api/manager/tags', { name: 'Callback Friday', color: 'teal' });
  assert.equal(t1.status, 201);
  const t2 = await m1.post('/api/manager/tags', { name: 'callback friday' });
  assert.equal(t2.status, 200);
  assert.equal(t2.body.id, t1.body.id, 'same name returns existing tag');
  const cid = someCustomer();
  const put = await m1.put(`/api/manager/customers/${cid}/tags`, { tag_ids: [t1.body.id] });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.tags.map((t) => t.id), [t1.body.id]);
  assert.equal((await m1.put(`/api/manager/customers/${cid}/tags`, { tag_ids: [999999] })).status, 400, 'unknown tag');
  const filtered = await m1.get(`/api/manager/customers?tag_id=${t1.body.id}`);
  assert.ok(filtered.body.data.length >= 1 && filtered.body.data.every((c) => c.tags.some((t) => t.id === t1.body.id)));
  // a manager cannot touch another branch's customer tags
  const foreign = someCustomer(1);
  assert.equal((await m1.put(`/api/manager/customers/${foreign}/tags`, { tag_ids: [t1.body.id] })).status, 404);
  // admin renames and deletes; assignments cascade on delete
  const renamed = await admin.patch(`/api/admin/tags/${t1.body.id}`, { name: 'Callback Saturday' });
  assert.equal(renamed.body.name, 'Callback Saturday');
  await admin.delete(`/api/admin/tags/${t1.body.id}`);
  assert.equal((await m1.get(`/api/manager/customers/${cid}`)).body.tags.length, 0, 'delete cascades assignments');
});

test('loyalty tiers: computed from lifetime spend, filterable, never stored', async () => {
  const cid = someCustomer();
  // ~₹2.5L lifetime -> platinum
  await m1.post(`/api/manager/customers/${cid}/purchases`, { amount: 250000, payment_method: 'card' });
  const c = await m1.get(`/api/manager/customers/${cid}`);
  assert.equal(c.body.tier, 'platinum');
  const plat = await m1.get('/api/manager/customers?tier=platinum');
  assert.ok(plat.body.data.some((x) => x.id === cid));
  assert.ok(plat.body.data.every((x) => x.tier === 'platinum'));
  const tiers = await m1.get('/api/manager/reports/tiers');
  const total = S.db.prepare('SELECT COUNT(*) n FROM customers WHERE branch_id = ?').get(S.branchIds[0]).n;
  assert.equal(tiers.body.data.reduce((a, t) => a + t.customers, 0), total, 'tier buckets cover every customer');
});

// ---------- bulk & import ----------
test('bulk actions: deactivate, activate, tag; foreign ids fail the whole call with 404', async () => {
  const ids = S.db.prepare('SELECT id FROM customers WHERE branch_id = ? LIMIT 3').all(S.branchIds[0]).map((r) => r.id);
  const tag = await m1.post('/api/manager/tags', { name: 'Bulk Tag' });
  const add = await m1.post('/api/manager/customers/bulk', { ids, action: 'add_tag', tag_id: tag.body.id });
  assert.equal(add.body.matched, 3);
  assert.equal(add.body.updated, 3);
  assert.equal((await m1.post('/api/manager/customers/bulk', { ids, action: 'add_tag' })).status, 400, 'tag action needs tag_id');
  const off = await m1.post('/api/manager/customers/bulk', { ids, action: 'deactivate' });
  assert.equal(off.body.matched, 3);
  const rows = S.db.prepare(`SELECT status FROM customers WHERE id IN (${ids.join(',')})`).all();
  assert.ok(rows.every((r) => r.status === 'inactive'));
  await m1.post('/api/manager/customers/bulk', { ids, action: 'activate' });
  const foreign = someCustomer(1);
  assert.equal((await m1.post('/api/manager/customers/bulk', { ids: [ids[0], foreign], action: 'deactivate' })).status, 404, 'one foreign id sinks the call');
  assert.equal((await m1.post('/api/manager/customers/bulk', { ids: [], action: 'activate' })).status, 400);
  // cleanup
  await m1.post('/api/manager/customers/bulk', { ids, action: 'remove_tag', tag_id: tag.body.id });
});

test('CSV import: per-row errors, duplicates flagged, manager rows land in own branch', async () => {
  const csv = [
    'name,email,phone,city',
    'Import One,import.one@example.com,+919812345678,Pune',
    'Import Two,,+919812345679,Pune',
    'No Contact,,,',
    'Dup Email,import.one@example.com,,',
  ].join('\n');
  const r = await m1.post('/api/manager/customers/import', { csv_text: csv });
  assert.equal(r.status, 200);
  assert.equal(r.body.total, 4);
  assert.equal(r.body.created, 2, 'two valid rows');
  assert.equal(r.body.errors.length, 2, 'one invalid + one duplicate');
  assert.ok(r.body.errors.some((e) => e.name === 'No Contact'));
  assert.ok(r.body.errors.some((e) => /duplicate/i.test(e.message)));
  const found = await m1.get('/api/manager/customers?q=import.one');
  assert.equal(found.body.data[0].branch_id, S.branchIds[0]);
  assert.equal((await m1.post('/api/manager/customers/import', { csv_text: 'email\nx@x.com' })).status, 400, 'name column required');
  // admin must name a branch
  assert.equal((await admin.post('/api/admin/customers/import', { csv_text: 'name\nX' })).status, 400);
  const okA = await admin.post('/api/admin/customers/import', { csv_text: 'name,email\nAdmin Imp,admin.imp@example.com', branch_id: S.branchIds[2] });
  assert.equal(okA.body.created, 1);
});

// ---------- timeline / search / notifications ----------
test('timeline merges purchases, interactions and follow-ups, newest first', async () => {
  const cid = someCustomer();
  await m1.post(`/api/manager/customers/${cid}/interactions`, { type: 'call', summary: 'Timeline probe call' });
  const tl = (await m1.get(`/api/manager/customers/${cid}/timeline`)).body.data;
  assert.ok(tl.length > 0);
  assert.equal(tl[0].title, 'Timeline probe call');
  assert.ok([...new Set(tl.map((x) => x.kind))].length >= 2, 'multiple event kinds');
  for (let i = 1; i < tl.length; i++) assert.ok(tl[i - 1].at >= tl[i].at, 'sorted desc');
  assert.equal((await m2.get(`/api/manager/customers/${cid}/timeline`)).status, 404);
});

test('global search finds customers/follow-ups/products inside the caller scope only', async () => {
  const cid = someCustomer();
  const name = S.db.prepare('SELECT name FROM customers WHERE id = ?').get(cid).name;
  const r = await m1.get(`/api/manager/search?q=${encodeURIComponent(name.slice(0, 5))}`);
  assert.ok(r.body.customers.some((c) => c.id === cid));
  const foreignName = S.db.prepare('SELECT name FROM customers WHERE branch_id = ? LIMIT 1').get(S.branchIds[1]).name;
  const rf = await m1.get(`/api/manager/search?q=${encodeURIComponent(foreignName)}`);
  assert.ok(!rf.body.customers.some((c) => c.branch_name === 'Koramangala Store'), 'no cross-branch hits');
  assert.equal((await m1.get('/api/manager/search?q=x')).status, 400, 'min 2 chars');
  const rp = await m1.get('/api/manager/search?q=Kurta');
  assert.ok(rp.body.products.length > 0, 'products searchable');
});

test('notifications: overdue + due today counts and top items, branch-scoped', async () => {
  const cid = someCustomer();
  await m1.post(`/api/manager/customers/${cid}/followups`, { title: 'Overdue probe', due_at: '2020-01-01', priority: 'high' });
  const n = await m1.get('/api/manager/notifications');
  assert.ok(n.body.overdue >= 1);
  assert.ok(n.body.items.some((i) => i.title === 'Overdue probe' && i.overdue === 1));
  const n2 = await m2.get('/api/manager/notifications');
  assert.ok(!n2.body.items.some((i) => i.title === 'Overdue probe'), 'scoped');
});

// ---------- targets ----------
test('branch targets: admin sets, manager dashboard shows progress, month validated', async () => {
  const month = localDate().slice(0, 7); // same business-month logic the server uses
  const bad = await admin.put(`/api/admin/branches/${S.branchIds[0]}/target`, { month: '2026-13', target: 1000 });
  assert.equal(bad.status, 400);
  const t = await admin.put(`/api/admin/branches/${S.branchIds[0]}/target`, { month, target: 100000 });
  assert.equal(t.status, 200);
  assert.equal(t.body.target_cents, 10000000);
  const sum = await m1.get('/api/manager/reports/summary');
  assert.ok(sum.body.target, 'manager summary carries target block');
  assert.equal(sum.body.target.target_cents, 10000000);
  assert.ok(sum.body.target.revenue_cents >= 0);
  assert.ok(sum.body.target.progress_pct > 0);
  const list = await admin.get(`/api/admin/targets?month=${month}`);
  assert.ok(list.body.data.some((x) => x.branch_id === S.branchIds[0] && x.target_cents === 10000000));
  const perf = (await admin.get('/api/admin/reports/branches')).body.data;
  assert.ok(perf.every((b) => 'target_progress_pct' in b), 'branch table carries target progress');
});

test('top products report comes from line items', async () => {
  const r = await m1.get('/api/manager/reports/top-products');
  assert.ok(r.body.data.length > 0);
  assert.ok(r.body.data[0].revenue_cents >= r.body.data[r.body.data.length - 1].revenue_cents, 'sorted');
});

// ---------- retest fixes (round 2) ----------
test('product price: 0 and negative rejected, 0.01 accepted', async () => {
  assert.equal((await admin.post('/api/admin/products', { sku: 'ZERO-1', name: 'Freebie', price: 0 })).status, 400, 'Rs 0 product rejected');
  assert.equal((await admin.post('/api/admin/products', { sku: 'NEG-1', name: 'Negative', price: -5 })).status, 400);
  const ok = await admin.post('/api/admin/products', { sku: 'PAISA-1', name: 'One Paisa', price: 0.01 });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.price_cents, 1);
});

test('line-item total is capped like a manual amount', async () => {
  const cid = someCustomer();
  const big = (await admin.post('/api/admin/products', { sku: 'LUXE-1', name: 'Very Expensive', price: 10000000 })).body;
  const r = await m1.post(`/api/manager/customers/${cid}/purchases`, { payment_method: 'card', items: [{ product_id: big.id, qty: 2 }] });
  assert.equal(r.status, 400, '2 x 1 crore exceeds the cap');
  assert.match(r.body.error.message, /too large/i);
  const ok = await m1.post(`/api/manager/customers/${cid}/purchases`, { payment_method: 'card', items: [{ product_id: big.id, qty: 1 }] });
  assert.equal(ok.status, 201, '1 x 1 crore is exactly at the cap and allowed');
});

test('tag cap is per creator: a manager at the cap is blocked, admins and other managers are not', async () => {
  const m1id = S.db.prepare("SELECT id FROM users WHERE email = 'manager1@retailchain.test'").get().id;
  const now = new Date().toISOString();
  const mine = S.db.prepare('SELECT COUNT(*) n FROM tags WHERE created_by = ?').get(m1id).n;
  const ins = S.db.prepare("INSERT INTO tags (name, color, created_by, created_at) VALUES (?, 'slate', ?, ?)");
  for (let i = mine; i < 50; i++) ins.run(`M1 Filler ${i}`, m1id, now);
  const blocked = await m1.post('/api/manager/tags', { name: 'M1 One Too Many' });
  assert.equal(blocked.status, 400, 'manager at the per-creator cap is blocked');
  assert.match(blocked.body.error.message, /limit/i);
  const adminOk = await admin.post('/api/admin/tags', { name: 'Admin Still Works' });
  assert.equal(adminOk.status, 201, 'admins are exempt');
  const m2Ok = await m2.post('/api/manager/tags', { name: 'M2 Unaffected' });
  assert.equal(m2Ok.status, 201, 'other managers are unaffected');
  const again = await m1.post('/api/manager/tags', { name: 'M1 Filler 10' });
  assert.equal(again.status, 200, 'existing name resolves even at the cap');
});

test('CSV import applies the shared-phone guard as a row error', async () => {
  const first = await m1.post('/api/manager/customers', { name: 'Import Phone Owner', phone: '9111111111' });
  assert.equal(first.status, 201);
  const csv = [
    'name,email,phone,city',
    'Import Fresh,fresh.imp@example.com,9222222222,Pune',
    'Import Clash,clash.imp@example.com,9111111111,Pune',
    'Import Clash Two,clash2.imp@example.com,9111111111,Pune',
  ].join('\n');
  const r = await m1.post('/api/manager/customers/import', { csv_text: csv });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, 1, 'only the clean row imports');
  assert.equal(r.body.errors.length, 2, 'both shared-phone rows are errors');
  assert.match(r.body.errors[0].message, /Phone already used by Import Phone Owner/);
  // a repeated phone INSIDE the file is caught too (second occurrence errors)
  assert.match(r.body.errors[1].message, /Phone already used/);
});

test('CSV import accepts a body larger than the default 100kb JSON cap', async () => {
  // 500 valid rows with long notes push the request past 100 KB; it must not 413.
  const pad = 'x'.repeat(280);
  const rows = ['name,phone,notes'];
  for (let i = 0; i < 400; i++) rows.push(`Bulk Imp ${i},97${String(10000000 + i)},${pad}`);
  const r = await m1.post('/api/manager/customers/import', { csv_text: rows.join('\n') });
  assert.equal(r.status, 200, 'large import body is accepted');
  assert.equal(r.body.created, 400);
  assert.equal(r.body.errors.length, 0);
});

test('phone_key never leaks into API responses', async () => {
  const list = await m1.get('/api/manager/customers?pageSize=5');
  assert.equal(list.status, 200);
  for (const c of list.body.data) assert.ok(!('phone_key' in c), 'list rows hide phone_key');
  const one = await m1.get(`/api/manager/customers/${list.body.data[0].id}`);
  assert.ok(!('phone_key' in one.body), 'detail hides phone_key');
});

test('shared phone in one branch: warned with 409, explicit allow_shared_phone confirms', async () => {
  const first = await m1.post('/api/manager/customers', { name: 'Phone Owner', phone: '9000000001' });
  assert.equal(first.status, 201);
  const dup = await m1.post('/api/manager/customers', { name: 'Phone Sharer', phone: '9000000001' });
  assert.equal(dup.status, 409, 'duplicate phone in same branch blocked by default');
  assert.equal(dup.body.error.code, 'PHONE_SHARED');
  assert.match(dup.body.error.fields.phone, /Phone Owner/);
  const allowed = await m1.post('/api/manager/customers', { name: 'Phone Sharer', phone: '9000000001', allow_shared_phone: true });
  assert.equal(allowed.status, 201, 'explicit confirmation saves');
  // same phone in ANOTHER branch is fine
  const otherBranch = await m2.post('/api/manager/customers', { name: 'Other Branch Same Phone', phone: '9000000001' });
  assert.equal(otherBranch.status, 201, 'uniqueness is per branch, not chain-wide');
  // PATCH onto a shared phone also warns; unchanged phone does not
  const patch = await m1.patch(`/api/manager/customers/${allowed.body.id}`, { phone: '9000000001' });
  assert.equal(patch.status, 200, 'unchanged phone never warns');
  const collide = await m1.patch(`/api/manager/customers/${first.body.id}`, { phone: '9000000001' });
  assert.equal(collide.status, 200, 'own current phone is not a collision');
  const third = await m1.post('/api/manager/customers', { name: 'Third Person', phone: '9000000002' });
  const realCollide = await m1.patch(`/api/manager/customers/${third.body.id}`, { phone: '9000000001' });
  assert.equal(realCollide.status, 409, 'PATCH onto someone else\'s phone warns');
  const realAllowed = await m1.patch(`/api/manager/customers/${third.body.id}`, { phone: '9000000001', allow_shared_phone: true });
  assert.equal(realAllowed.status, 200, 'explicit confirmation saves the edit');
});

test('shared-phone check normalises +91 / 91 prefixes across create, patch and import', async () => {
  const base = await m1.post('/api/manager/customers', { name: 'Norm Owner', phone: '9333333333' });
  assert.equal(base.status, 201);
  // create with country-code variants of the same number
  for (const phone of ['+919333333333', '919333333333', '+91 93333 33333']) {
    const r = await m1.post('/api/manager/customers', { name: 'Norm Clone', phone });
    assert.equal(r.status, 409, `${phone} is the same number and must collide`);
    assert.equal(r.body.error.code, 'PHONE_SHARED');
  }
  // patch another customer onto a variant of a taken number
  const other = await m1.post('/api/manager/customers', { name: 'Norm Other', phone: '9444444444' });
  assert.equal(other.status, 201);
  const p = await m1.patch(`/api/manager/customers/${other.body.id}`, { phone: '+91 93333 33333' });
  assert.equal(p.status, 409, 'patch onto a variant of a taken phone warns');
  assert.equal(p.body.error.code, 'PHONE_SHARED');
  // reformatting your OWN number (same key) never warns
  const own = await m1.patch(`/api/manager/customers/${base.body.id}`, { phone: '+919333333333' });
  assert.equal(own.status, 200, 'own number reformatted is not a collision');
  // import with a variant fails just that row, naming the owner
  const csv = ['name,phone', 'Norm Fresh,9555555555', 'Norm Import,+919333333333'].join('\n');
  const r = await m1.post('/api/manager/customers/import', { csv_text: csv });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, 1, 'clean variant row imports');
  assert.equal(r.body.errors.length, 1);
  assert.match(r.body.errors[0].message, /Phone already used by Norm Owner/);
});
