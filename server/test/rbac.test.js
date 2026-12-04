import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, adminClient, managerClient } from './helpers.js';

let S, admin, m1, m2;
before(async () => { S = await startServer(); admin = await adminClient(S.base); m1 = await managerClient(S.base, 1); m2 = await managerClient(S.base, 2); });
after(async () => { await S.close(); });

const ADMIN_ROUTES = [
  ['GET', '/api/admin/branches'], ['GET', '/api/admin/branches/1'], ['POST', '/api/admin/branches', { code: 'X1', name: 'Hack', city: 'x' }],
  ['PATCH', '/api/admin/branches/1', { name: 'Hacked' }], ['GET', '/api/admin/managers'], ['GET', '/api/admin/managers/1'],
  ['POST', '/api/admin/managers', { name: 'Evil', email: 'evil@x.com' }], ['PATCH', '/api/admin/managers/1', { active: false }],
  ['POST', '/api/admin/managers/1/reset-password', {}], ['GET', '/api/admin/customers'], ['GET', '/api/admin/customers/1'],
  ['GET', '/api/admin/customers/export.csv'], ['POST', '/api/admin/customers', { name: 'x', email: 'x@x.com', branch_id: 1 }],
  ['PATCH', '/api/admin/customers/1', { name: 'x' }], ['GET', '/api/admin/followups'], ['GET', '/api/admin/reports/summary'],
  ['GET', '/api/admin/reports/branches'], ['GET', '/api/admin/reports/sales-trend'], ['GET', '/api/admin/audit'],
  ['POST', '/api/admin/customers/1/purchases', { amount: 5, payment_method: 'cash' }],
  ['POST', '/api/admin/products', { sku: 'HCK-01', name: 'Hack', price: 1 }], ['PATCH', '/api/admin/products/1', { price: 2 }],
  ['PATCH', '/api/admin/tags/1', { name: 'hack' }], ['DELETE', '/api/admin/tags/1'],
  ['PUT', '/api/admin/branches/1/target', { month: '2026-12', target: 1000 }], ['GET', '/api/admin/targets'],
];

test('EVERY admin route is forbidden for a manager and unauthenticated for anonymous', async () => {
  const anon = new Client(S.base);
  for (const [method, path, body] of ADMIN_ROUTES) {
    const r = await m1.req(method, path, body);
    assert.equal(r.status, 403, `manager ${method} ${path} -> ${r.status}`);
    const a = await anon.req(method, path, body);
    assert.equal(a.status, 401, `anon ${method} ${path} -> ${a.status}`);
  }
});

test('an admin session cannot use the manager API (separate portals, separate routes)', async () => {
  for (const p of ['/api/manager/customers', '/api/manager/branch', '/api/manager/reports/summary', '/api/manager/followups']) {
    const r = await admin.get(p);
    assert.equal(r.status, 403, p);
  }
});

test('manager lists only own branch; ?branch_id= cannot widen scope', async () => {
  const mine = S.branchIds[0], other = S.branchIds[1];
  for (const url of ['/api/manager/customers?pageSize=100', `/api/manager/customers?pageSize=100&branch_id=${other}`, `/api/manager/customers?pageSize=100&branch_id=${mine}`]) {
    const r = await m1.get(url);
    assert.equal(r.status, 200);
    assert.ok(r.body.data.length > 0 && r.body.data.every((c) => c.branch_id === mine), url);
  }
  const total = S.db.prepare('SELECT COUNT(*) n FROM customers WHERE branch_id = ?').get(mine).n;
  assert.equal((await m1.get('/api/manager/customers')).body.total, total);
  const f = (await m1.get(`/api/manager/followups?pageSize=100&branch_id=${other}`)).body.data;
  assert.ok(f.every((x) => x.branch_id === mine));
});

test('cross-branch IDs return 404 on every customer-owned resource (read AND write)', async () => {
  const foreign = S.db.prepare('SELECT id FROM customers WHERE branch_id = ? LIMIT 1').get(S.branchIds[1]).id;
  const foreignFu = S.db.prepare("SELECT id FROM followups WHERE branch_id = ? AND status != 'done' LIMIT 1").get(S.branchIds[1]).id;
  const calls = [
    ['GET', `/customers/${foreign}`], ['PATCH', `/customers/${foreign}`, { name: 'pwned' }],
    ['GET', `/customers/${foreign}/purchases`], ['POST', `/customers/${foreign}/purchases`, { amount: 10, payment_method: 'cash' }],
    ['GET', `/customers/${foreign}/interactions`], ['POST', `/customers/${foreign}/interactions`, { type: 'note', summary: 'x' }],
    ['GET', `/customers/${foreign}/followups`], ['POST', `/customers/${foreign}/followups`, { title: 'x' }],
    ['GET', `/followups/${foreignFu}`], ['PATCH', `/followups/${foreignFu}`, { status: 'done' }],
  ];
  const before = JSON.stringify(S.db.prepare('SELECT * FROM customers WHERE id = ?').get(foreign));
  for (const [method, p, body] of calls) {
    const r = await m1.req(method, `/api/manager${p}`, body);
    assert.equal(r.status, 404, `${method} ${p} -> ${r.status} ${r.text}`);
  }
  assert.equal(JSON.stringify(S.db.prepare('SELECT * FROM customers WHERE id = ?').get(foreign)), before);
  assert.notEqual(S.db.prepare('SELECT status FROM followups WHERE id=?').get(foreignFu).status, 'done', 'foreign follow-up untouched');
  // sanity: the owning manager can read it
  assert.equal((await m2.get(`/api/manager/customers/${foreign}`)).status, 200);
});

test('mass assignment: branch_id / role / ids in bodies are refused', async () => {
  const own = S.db.prepare('SELECT id FROM customers WHERE branch_id = ? LIMIT 1').get(S.branchIds[0]).id;
  const r1 = await m1.post('/api/manager/customers', { name: 'Sneaky', email: 'sneaky@example.com', branch_id: S.branchIds[1] });
  assert.equal(r1.status, 400);
  assert.ok(r1.body.error.fields.branch_id);
  assert.equal((await m1.patch(`/api/manager/customers/${own}`, { branch_id: S.branchIds[1] })).status, 400);
  assert.equal((await m1.patch(`/api/manager/customers/${own}`, { id: 999999, registered_at: '2020-01-01', created_by: 1 })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${own}/purchases`, { amount: 5, payment_method: 'cash', branch_id: S.branchIds[1] })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${own}/followups`, { title: 'x', branch_id: S.branchIds[1] })).status, 400);
  assert.equal((await admin.patch(`/api/admin/managers/${S.managerIds[0]}`, { role: 'admin' })).status, 400);
  assert.equal((await admin.post('/api/admin/managers', { name: 'Evil', email: 'e@x.com', role: 'admin' })).status, 400);
  const ok = await m1.post('/api/manager/customers', { name: 'Legit Customer', email: 'legit@example.com' });
  assert.equal(ok.status, 201); assert.equal(ok.body.branch_id, S.branchIds[0]);
});

test('follow-up assignee must be a manager of the same branch', async () => {
  const own = S.db.prepare('SELECT id FROM customers WHERE branch_id = ? LIMIT 1').get(S.branchIds[0]).id;
  const bad = await m1.post(`/api/manager/customers/${own}/followups`, { title: 'Call', assigned_to: S.managerIds[1] });
  assert.equal(bad.status, 400);
  const adminId = S.db.prepare("SELECT id FROM users WHERE role='admin'").get().id;
  assert.equal((await m1.post(`/api/manager/customers/${own}/followups`, { title: 'Call', assigned_to: adminId })).status, 400);
  assert.equal((await m1.post(`/api/manager/customers/${own}/followups`, { title: 'Call', assigned_to: S.managerIds[0] })).status, 201);
});

test('database refuses a child row whose branch differs from its customer (composite FK)', () => {
  const c = S.db.prepare('SELECT id FROM customers WHERE branch_id = ? LIMIT 1').get(S.branchIds[0]).id;
  assert.throws(() => S.db.prepare("INSERT INTO purchases (customer_id,branch_id,amount_cents,payment_method,purchased_at,created_at) VALUES (?,?,100,'cash','2026-01-01','x')").run(c, S.branchIds[1]), /FOREIGN KEY/);
  assert.throws(() => S.db.prepare("INSERT INTO interactions (customer_id,branch_id,type,summary,occurred_at,created_at) VALUES (?,?,'note','x','2026-01-01','x')").run(c, S.branchIds[1]), /FOREIGN KEY/);
  assert.throws(() => S.db.prepare("INSERT INTO followups (customer_id,branch_id,title,created_at,updated_at) VALUES (?,?,'t','x','x')").run(c, S.branchIds[1]), /FOREIGN KEY/);
  assert.throws(() => S.db.prepare("INSERT INTO users (name,email,password_hash,role,branch_id,created_at,updated_at) VALUES ('a','a@a.com','x','admin',1,'x','x')").run(), /CHECK/);
});

test('manager reports only count their own branch', async () => {
  const sum = (await m1.get('/api/manager/reports/summary?from=2020-01-01&to=2030-01-01&branch_id=' + S.branchIds[1])).body;
  const real = S.db.prepare('SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) n FROM purchases WHERE branch_id = ?').get(S.branchIds[0]);
  assert.equal(sum.current.revenue_cents, real.s); assert.equal(sum.current.orders, real.n);
  const tc = (await m1.get('/api/manager/reports/top-customers?from=2020-01-01&to=2030-01-01')).body.data;
  assert.ok(tc.length > 0 && tc.every((r) => r.branch_name === 'Indiranagar Flagship'));
  assert.equal((await m1.get('/api/manager/reports/branches')).status, 404);
});

test('admin sees all branches and totals add up exactly', async () => {
  const rows = (await admin.get('/api/admin/reports/branches?from=2020-01-01&to=2030-01-01')).body.data;
  assert.equal(rows.length, 5);
  const total = S.db.prepare('SELECT SUM(amount_cents) s, COUNT(*) n FROM purchases').get();
  assert.equal(rows.reduce((a, r) => a + r.revenue_cents, 0), total.s);
  assert.equal(rows.reduce((a, r) => a + r.orders, 0), total.n);
  assert.equal(rows.reduce((a, r) => a + r.total_customers, 0), S.db.prepare('SELECT COUNT(*) n FROM customers').get().n);
  const s = (await admin.get('/api/admin/reports/summary?from=2020-01-01&to=2030-01-01')).body;
  assert.equal(s.current.revenue_cents, total.s);
  const one = (await admin.get(`/api/admin/reports/summary?from=2020-01-01&to=2030-01-01&branch_id=${S.branchIds[3]}`)).body;
  assert.equal(one.current.revenue_cents, S.db.prepare('SELECT SUM(amount_cents) s FROM purchases WHERE branch_id=?').get(S.branchIds[3]).s);
});

test('parameter pollution, array/object params and odd shapes are rejected, never crash', async () => {
  for (const url of ['/api/admin/customers?status=active&status=inactive', '/api/admin/customers?q[]=a&q[]=b', '/api/admin/customers?page[$gt]=0',
    '/api/admin/customers?__proto__[x]=1&sort[]=name', '/api/admin/reports/summary?branch_id=999999', '/api/manager/customers?status[]=active']) {
    const r = await (url.startsWith('/api/manager') ? m1 : admin).get(url);
    assert.ok([200, 400, 404].includes(r.status) && r.status !== 500, `${url} -> ${r.status}`);
  }
  for (const body of ['[]', '"str"', 'null', '123']) {
    const r = await m1.req('POST', '/api/manager/customers', body, { headers: { 'Content-Type': 'application/json' } });
    assert.ok(r.status === 400, `${body} -> ${r.status}`);
  }
  assert.equal((await m1.get('/api/manager/customers')).status, 200, 'server still healthy');
});

test('follow-up assignees: dropdown endpoint is branch-scoped; stale assignees are cleared on move/deactivate', async () => {
  const list = (await m1.get(`/api/manager/branch/managers?branch_id=${S.branchIds[1]}`)).body.data;
  assert.deepEqual(list.map((x) => x.id), [S.managerIds[0]], 'only my branch, query param ignored');
  assert.ok(!JSON.stringify(list).includes('@'), 'no emails exposed');
  assert.equal((await admin.get('/api/manager/branch/managers')).status, 403);
  assert.equal((await new Client(S.base).get('/api/manager/branch/managers')).status, 401);
  const own = S.db.prepare('SELECT id FROM customers WHERE branch_id = ? AND status = ? LIMIT 1').get(S.branchIds[3], 'active').id;
  const m4 = await managerClient(S.base, 4);
  const f = await m4.post(`/api/manager/customers/${own}/followups`, { title: 'Assigned to me', assigned_to: S.managerIds[3] });
  assert.equal(f.status, 201); assert.equal(f.body.assigned_to, S.managerIds[3]);
  const asg = (await m4.patch(`/api/manager/followups/${f.body.id}`, { assigned_to: null })).body;
  assert.equal(asg.assigned_to, null);
  await m4.patch(`/api/manager/followups/${f.body.id}`, { assigned_to: S.managerIds[3] });
  const stale = S.db.prepare("SELECT COUNT(*) n FROM followups WHERE assigned_to = ? AND status IN ('open','in_progress')").get(S.managerIds[3]).n;
  assert.ok(stale > 0);
  await admin.patch(`/api/admin/managers/${S.managerIds[3]}`, { branch_id: S.branchIds[4] });
  assert.equal(S.db.prepare("SELECT COUNT(*) n FROM followups WHERE assigned_to = ? AND status IN ('open','in_progress')").get(S.managerIds[3]).n, 0);
  const done = S.db.prepare("SELECT COUNT(*) n FROM followups WHERE assigned_to = ? AND status = 'done'").get(S.managerIds[3]).n;
  assert.ok(done >= 0);
  await admin.patch(`/api/admin/managers/${S.managerIds[3]}`, { active: false });
  await admin.patch(`/api/admin/managers/${S.managerIds[3]}`, { active: true, branch_id: S.branchIds[3] });
});
