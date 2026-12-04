import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, adminClient, managerClient } from './helpers.js';

let S, admin, m1;
before(async () => { S = await startServer(); admin = await adminClient(S.base); m1 = await managerClient(S.base, 1); });
after(async () => { await S.close(); });

test('search, filter, sort and pagination', async () => {
  const all = (await m1.get('/api/manager/customers?pageSize=100')).body;
  const sample = all.data[0];
  const bySearch = (await m1.get(`/api/manager/customers?q=${encodeURIComponent(sample.email.slice(0, 12))}`)).body;
  assert.ok(bySearch.data.some((c) => c.id === sample.id));
  const asc = (await m1.get('/api/manager/customers?sort=name&dir=asc&pageSize=100')).body.data.map((c) => c.name.toLowerCase());
  assert.deepEqual(asc, [...asc].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const spent = (await m1.get('/api/manager/customers?sort=total_spent&dir=desc&pageSize=100')).body.data.map((c) => c.total_spent_cents);
  assert.deepEqual(spent, [...spent].sort((a, b) => b - a));
  const p1 = (await m1.get('/api/manager/customers?pageSize=10&page=1&sort=name&dir=asc')).body;
  const p2 = (await m1.get('/api/manager/customers?pageSize=10&page=2&sort=name&dir=asc')).body;
  assert.equal(p1.data.length, 10); assert.ok(!p2.data.some((c) => p1.data.some((d) => d.id === c.id)));
  assert.equal(p1.totalPages, Math.ceil(all.total / 10));
  const inactive = (await m1.get('/api/manager/customers?status=inactive&pageSize=100')).body.data;
  assert.ok(inactive.every((c) => c.status === 'inactive'));
  const big = (await m1.get('/api/manager/customers?min_spent=5000&pageSize=100')).body.data;
  assert.ok(big.every((c) => c.total_spent_cents >= 500000));
  const ranged = (await m1.get('/api/manager/customers?registered_from=2026-01-01&registered_to=2026-12-31&pageSize=100')).body.data;
  assert.ok(ranged.every((c) => c.registered_at >= '2026-01-01' && c.registered_at < '2027-01-01'));
});

test('hostile query input never reaches SQL', async () => {
  const evil = ["'; DROP TABLE customers;--", '%', '_', '\\', "' OR 1=1 --", 'x'.repeat(101)];
  for (const q of evil) {
    const r = await m1.get(`/api/manager/customers?q=${encodeURIComponent(q)}`);
    assert.ok([200, 400].includes(r.status), q);
    if (q === '%' || q === '_') assert.equal(r.body.total, 0, 'wildcards are escaped, so % matches only a literal %');
  }
  for (const bad of ['sort=name;DROP', 'sort=c.id', 'dir=sideways', 'page=0', 'page=-1', 'pageSize=1000', 'pageSize=abc', 'status=hacked', 'branch_id=abc']) {
    assert.equal((await admin.get(`/api/admin/customers?${bad}`)).status, 400, bad);
  }
  assert.ok(S.db.prepare('SELECT COUNT(*) n FROM customers').get().n > 100);
});

test('create / update / validation / duplicates', async () => {
  const r = await m1.post('/api/manager/customers', { name: '  Asha Verma ', email: 'ASHA@Example.com', phone: '(98) 7654-3210 ', city: 'Pune' });
  assert.equal(r.status, 201);
  assert.equal(r.body.name, 'Asha Verma'); assert.equal(r.body.email, 'asha@example.com'); assert.equal(r.body.phone, '9876543210');
  assert.equal((await m1.post('/api/manager/customers', { name: 'Dup', email: 'asha@example.com' })).status, 409);
  const other = await (await managerClient(S.base, 2)).post('/api/manager/customers', { name: 'Same Email Other Branch', email: 'asha@example.com' });
  assert.equal(other.status, 201, 'same e-mail may exist in a different branch');
  for (const bad of [{}, { name: '' , email: 'a@b.com'}, { name: 'x' }, { name: 'x', email: 'not-an-email' }, { name: 'x', email: 'a@b.com', phone: 'abc' },
    { name: 'x', email: 'a@b.com', registered_at: '2999-01-01' }, { name: 'x'.repeat(121), email: 'a@b.com' }, { name: 'x', email: 'a@b.com', status: 'weird' }, { name: 5, email: 'a@b.com' }]) {
    const rr = await m1.post('/api/manager/customers', bad);
    assert.equal(rr.status, 400, JSON.stringify(bad));
  }
  const id = r.body.id;
  const up = await m1.patch(`/api/manager/customers/${id}`, { city: 'Mumbai', notes: 'VIP' });
  assert.equal(up.status, 200); assert.equal(up.body.city, 'Mumbai');
  assert.equal((await m1.patch(`/api/manager/customers/${id}`, { email: null, phone: null })).status, 400);
  assert.equal((await m1.patch(`/api/manager/customers/${id}`, {})).status, 400);
  const x = (await m1.patch(`/api/manager/customers/${id}`, { notes: '<script>alert(1)</script>' })).body;
  assert.equal(x.notes, '<script>alert(1)</script>', 'stored as plain text; the UI escapes on render');
  for (const bad of ['abc', '0', '-1', '1.5', '99999999999999999999']) assert.equal((await m1.get(`/api/manager/customers/${bad}`)).status, 404, bad);
});

test('purchases: cents, validation, totals, inactive customers', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Buyer One', email: 'buyer.one@example.com' })).body;
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 1499.5, payment_method: 'card', description: 'Jacket' })).status, 201);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 0.3, payment_method: 'cash' })).status, 201);
  for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: '10' }, { amount: 10.123 }, { amount: 1e12 }, { amount: 5, payment_method: 'bitcoin' }, { payment_method: 'cash' }, { amount: 5, payment_method: 'cash', purchased_at: '2999-01-01' }, { amount: 5, payment_method: 'cash', purchased_at: '2001-02-03' }]) {
    const body = { payment_method: 'cash', ...bad };
    assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, body)).status, 400, JSON.stringify(bad));
  }
  const got = (await m1.get(`/api/manager/customers/${c.id}`)).body;
  assert.equal(got.total_spent_cents, 149950 + 30); assert.equal(got.purchase_count, 2);
  const list = (await m1.get(`/api/manager/customers/${c.id}/purchases`)).body;
  assert.equal(list.total, 2);
  await m1.patch(`/api/manager/customers/${c.id}`, { status: 'inactive' });
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 5, payment_method: 'cash' })).status, 400);
});

test('interactions and follow-up lifecycle', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Talker', phone: '9000000001' })).body;
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/interactions`, { type: 'call', summary: 'Asked about sizes' })).status, 201);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/interactions`, { type: 'fax', summary: 'x' })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/interactions`, { type: 'call', summary: '' })).status, 400);
  assert.equal((await m1.get(`/api/manager/customers/${c.id}/interactions`)).body.total, 1);
  const f = await m1.post(`/api/manager/customers/${c.id}/followups`, { title: 'Call back', kind: 'inquiry', priority: 'high', due_at: '2020-01-01' });
  assert.equal(f.status, 201); assert.equal(f.body.overdue, 1); assert.equal(f.body.status, 'open');
  const od = (await m1.get('/api/manager/followups?overdue=true&pageSize=100')).body.data;
  assert.ok(od.some((x) => x.id === f.body.id) && od.every((x) => x.overdue === 1 && ['open', 'in_progress'].includes(x.status)));
  const done = await m1.patch(`/api/manager/followups/${f.body.id}`, { status: 'done', resolution_note: 'Sorted' });
  assert.equal(done.body.status, 'done'); assert.ok(done.body.completed_at); assert.equal(done.body.overdue, 0);
  const reopened = await m1.patch(`/api/manager/followups/${f.body.id}`, { status: 'open' });
  assert.equal(reopened.body.completed_at, null);
  assert.equal((await m1.patch(`/api/manager/followups/${f.body.id}`, { status: 'weird' })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/followups`, { title: '' })).status, 400);
  assert.equal((await m1.get(`/api/manager/followups?status=active&pageSize=100`)).body.data.every((x) => ['open', 'in_progress'].includes(x.status)), true);
});

test('admin can create customers in any active branch and manage everything', async () => {
  const r = await admin.post('/api/admin/customers', { name: 'Admin Made', email: 'admin.made@example.com', branch_id: S.branchIds[4] });
  assert.equal(r.status, 201); assert.equal(r.body.branch_id, S.branchIds[4]);
  assert.equal((await admin.post('/api/admin/customers', { name: 'x', email: 'x1@example.com' })).status, 400, 'branch_id required');
  assert.equal((await admin.post('/api/admin/customers', { name: 'x', email: 'x2@example.com', branch_id: 9999 })).status, 400);
  assert.equal((await admin.patch(`/api/admin/customers/${r.body.id}`, { name: 'Renamed' })).status, 200);
  const f = (await admin.get(`/api/admin/customers?branch_id=${S.branchIds[4]}&pageSize=100`)).body.data;
  assert.ok(f.length > 0 && f.every((c) => c.branch_id === S.branchIds[4]));
  const all = (await admin.get('/api/admin/customers?pageSize=1')).body.total;
  assert.equal(all, S.db.prepare('SELECT COUNT(*) n FROM customers').get().n);
});

test('admin: branch + manager management validation', async () => {
  const b = await admin.post('/api/admin/branches', { code: 'pune-01', name: 'Pune Store', city: 'Pune', phone: '+91 20 5555 1234' });
  assert.equal(b.status, 201); assert.equal(b.body.code, 'PUNE-01');
  assert.equal((await admin.post('/api/admin/branches', { code: 'PUNE-01', name: 'Other', city: 'Pune' })).status, 409);
  assert.equal((await admin.post('/api/admin/branches', { code: 'x', name: 'Other', city: 'Pune' })).status, 400);
  assert.equal((await admin.patch(`/api/admin/branches/${b.body.id}`, { status: 'inactive' })).status, 200);
  assert.equal((await admin.post('/api/admin/managers', { name: 'Late Hire', email: 'late@x.com', branch_id: b.body.id })).status, 400, 'inactive branch refused');
  assert.equal((await admin.post('/api/admin/managers', { name: 'Dup', email: 'MANAGER1@retailchain.test' })).status, 409);
  assert.equal((await admin.post('/api/admin/managers', { name: 'Weak', email: 'weak@x.com', password: 'password' })).status, 400);
  const rp = await admin.post(`/api/admin/managers/${S.managerIds[3]}/reset-password`, {});
  assert.equal(rp.status, 200); assert.ok(rp.body.temporary_password);
  assert.equal((await admin.get('/api/admin/managers/999999')).status, 404);
  const audit = (await admin.get('/api/admin/audit')).body.data;
  assert.ok(audit.some((a) => a.action === 'manager.password_reset'));
  assert.ok(!JSON.stringify(audit).includes(rp.body.temporary_password), 'secrets never in audit log');
});

test('CSV export neutralises spreadsheet formulas and is admin-only', async () => {
  await admin.post('/api/admin/customers', { name: '=HYPERLINK("http://evil","x")', email: 'csv.inj@example.com', branch_id: S.branchIds[0] });
  const r = await admin.get('/api/admin/customers/export.csv?q=csv.inj');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/);
  const lines = r.text.trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes(`"'=HYPERLINK(""http://evil"",""x"")"`), lines[1]);
  const full = await admin.get('/api/admin/customers/export.csv');
  assert.equal(full.text.trim().split('\r\n').length - 1, S.db.prepare('SELECT COUNT(*) n FROM customers').get().n);
  assert.equal((await m1.get('/api/admin/customers/export.csv')).status, 403);
});

test('reports: ranges, trends fill gaps, bad input rejected', async () => {
  const t = (await admin.get('/api/admin/reports/sales-trend?from=2026-11-01&to=2026-11-30')).body;
  assert.equal(t.points.length, 30);
  const m = (await admin.get('/api/admin/reports/sales-trend?from=2026-01-15&to=2026-04-02&granularity=month')).body;
  assert.deepEqual(m.points.map((p) => p.period), ['2026-01', '2026-02', '2026-03', '2026-04']);
  const sumRev = (await admin.get('/api/admin/reports/sales-trend?from=2020-01-01&to=2026-12-31&granularity=month')).body.points.reduce((a, p) => a + p.revenue_cents, 0);
  assert.equal(sumRev, S.db.prepare('SELECT SUM(amount_cents) s FROM purchases').get().s);
  const acq = (await admin.get('/api/admin/reports/acquisition?from=2020-01-01&to=2026-12-31&granularity=month')).body.points.reduce((a, p) => a + p.new_customers, 0);
  assert.equal(acq, S.db.prepare('SELECT COUNT(*) n FROM customers').get().n);
  for (const bad of ['from=2026-02-30', 'from=2026-05-01&to=2026-04-01', 'from=nope', 'from=1990-01-01&to=2026-01-01', 'granularity=hour']) {
    assert.equal((await admin.get(`/api/admin/reports/sales-trend?${bad}`)).status, 400, bad);
  }
});

test('errors never leak internals; unknown routes 404 as JSON; body limits', async () => {
  const r = await admin.get('/api/admin/nope');
  assert.equal(r.status, 404); assert.equal(r.body.error.code, 'NOT_FOUND');
  const big = await m1.req('POST', '/api/manager/customers', { name: 'x'.repeat(200_000), email: 'a@b.com' });
  assert.equal(big.status, 413);
  const res = await m1.get('/api/manager/customers');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.ok(res.headers.get('content-security-policy'));
  assert.ok(!JSON.stringify(res.body).includes('password_hash'));
  assert.ok(!(await admin.get('/api/admin/managers')).text.includes('password_hash'), 'manager list never contains hashes');
});

test('integrity: registration date cannot move after first purchase; daily view capped', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Early Bird', email: 'early.bird@example.com', registered_at: '2026-01-01' })).body;
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 10, payment_method: 'cash', purchased_at: '2026-02-01' })).status, 201);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 10, payment_method: 'cash', purchased_at: '2025-12-31' })).status, 400);
  assert.equal((await m1.patch(`/api/manager/customers/${c.id}`, { registered_at: '2026-03-01' })).status, 400);
  assert.equal((await m1.patch(`/api/manager/customers/${c.id}`, { registered_at: '2026-01-15' })).status, 200);
  assert.equal((await admin.get('/api/admin/reports/sales-trend?from=2025-01-01&to=2026-12-31&granularity=day')).status, 400);
  assert.equal((await admin.get('/api/admin/reports/sales-trend?from=2025-01-01&to=2026-12-31&granularity=month')).status, 200);
});

test('CSV starts with a UTF-8 BOM for Excel', async () => {
  const r = await admin.req('GET', '/api/admin/customers/export.csv?pageSize=1', undefined, { raw: true });
  const buf = new Uint8Array(await r.arrayBuffer());
  assert.deepEqual([...buf.slice(0, 3)], [0xef, 0xbb, 0xbf]);
});

test('a follow-up due today is not overdue until the day is over', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Due Today', phone: '9000000002' })).body;
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const a = (await m1.post(`/api/manager/customers/${c.id}/followups`, { title: 'today', due_at: today })).body;
  const b = (await m1.post(`/api/manager/customers/${c.id}/followups`, { title: 'yesterday', due_at: yesterday })).body;
  assert.equal(a.overdue, 0); assert.equal(b.overdue, 1);
});

test('sub-cent amounts are rejected cleanly (400, never 500)', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Tiny Buyer', phone: '9000000003' })).body;
  for (const amount of [0.001, 1e-9, 0.004, 0.009999]) {
    const r = await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount, payment_method: 'cash' });
    assert.equal(r.status, 400, String(amount));
  }
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 0.01, payment_method: 'cash' })).status, 201);
});

test('weak and predictable passwords are refused', async () => {
  for (const pw of ['Password1234', 'Welcome12345', 'Qwerty12345x', 'Abcd123456A', 'Aaaaaaaaaa1A', 'Passw0rd2026X', 'Changeme2026']) {
    const r = await admin.post('/api/admin/managers', { name: 'Weak One', email: `weak${Math.random().toString(36).slice(2)}@x.com`, password: pw });
    assert.equal(r.status, 400, pw);
  }
  assert.equal((await admin.post('/api/admin/managers', { name: 'Strong One', email: 'strong.one@x.com', password: 'Quokka!Ridge-52' })).status, 201);
});

test('CSV: phones stay clean, other text cells are formula-guarded', async () => {
  await admin.post('/api/admin/customers', { name: 'Phone Clean', email: 'phone.clean@example.com', phone: '+919876500000', city: '=cmd', branch_id: S.branchIds[0] });
  const r = await admin.get('/api/admin/customers/export.csv?q=phone.clean');
  const row = r.text.trim().split('\r\n')[1];
  assert.ok(row.includes(',+919876500000,'), row);
  assert.ok(row.includes(",'=cmd,"), row);
});

test('inactive customers are read-only for new records, everywhere', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Went Quiet', phone: '9000000004' })).body;
  const fu = (await m1.post(`/api/manager/customers/${c.id}/followups`, { title: 'before' })).body;
  await m1.patch(`/api/manager/customers/${c.id}`, { status: 'inactive' });
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 5, payment_method: 'cash' })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/interactions`, { type: 'note', summary: 'x' })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/followups`, { title: 'x' })).status, 400);
  assert.equal((await m1.patch(`/api/manager/followups/${fu.id}`, { status: 'done' })).status, 200, 'existing follow-ups can still be closed');
  await m1.patch(`/api/manager/customers/${c.id}`, { status: 'active' });
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/interactions`, { type: 'note', summary: 'back' })).status, 201);
});

test('purchase earlier than registration time is refused; date-only on registration day is fine', async () => {
  const reg = new Date(Date.now() - 3600_000).toISOString();
  const c = (await m1.post('/api/manager/customers', { name: 'Fresh Face', phone: '9000000005', registered_at: reg })).body;
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 5, payment_method: 'cash', purchased_at: new Date(Date.now() - 2 * 3600_000).toISOString() })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 5, payment_method: 'cash', purchased_at: reg.slice(0, 10) })).status, 201);
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 5, payment_method: 'cash' })).status, 201);
});

test('reports bucket by local (IST) day, not UTC day', async () => {
  const c = (await m1.post('/api/manager/customers', { name: 'Night Owl', phone: '9000000006', registered_at: '2026-01-01' })).body;
  const day = async () => (await m1.get('/api/manager/reports/sales-trend?from=2026-11-10&to=2026-11-12')).body.points;
  const before = await day();
  // 20:00 UTC on Nov 10 is 01:30 IST on Nov 11
  assert.equal((await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 100, payment_method: 'cash', purchased_at: '2026-11-10T20:00:00.000Z' })).status, 201);
  const after = await day();
  assert.deepEqual(after.map((p) => p.period), ['2026-11-10', '2026-11-11', '2026-11-12']);
  assert.equal(after[1].revenue_cents - before[1].revenue_cents, 10000);
  assert.equal(after[0].revenue_cents, before[0].revenue_cents);
  // range edges are local midnight: an 18:29 UTC purchase on Nov 12 (23:59 IST) is inside Nov 12
  await m1.post(`/api/manager/customers/${c.id}/purchases`, { amount: 7, payment_method: 'cash', purchased_at: '2026-11-12T18:29:00.000Z' });
  assert.equal((await day())[2].revenue_cents - after[2].revenue_cents, 700);
  assert.equal((await m1.get('/api/manager/reports/summary')).body.range.to, new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
});
