import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, adminClient, managerClient, DEMO } from './helpers.js';

let S;
before(async () => { S = await startServer({ trustProxy: true }); });
after(async () => { await S.close(); });

test('admin and manager portals reject the other role with the same generic error', async () => {
  const a = new Client(S.base);
  const wrong = await a.login('manager', DEMO.admin.email, DEMO.admin.password);
  const bad = await new Client(S.base).login('manager', 'nobody@x.com', 'whatever123A');
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, bad.body);
  assert.equal(a.cookie, null, 'no session cookie issued on wrong portal');
  const m = new Client(S.base);
  assert.equal((await m.login('admin', 'manager1@retailchain.test', DEMO.managerPassword)).status, 401);
});

test('session cookie is HttpOnly + SameSite=Strict and token is not stored in clear', async () => {
  const c = new Client(S.base);
  const r = await c.login('admin', DEMO.admin.email, DEMO.admin.password);
  const sc = r.setCookie.find((x) => x.startsWith('sid='));
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/); assert.match(sc, /Path=\//);
  const token = sc.split(';')[0].slice(4);
  assert.equal(S.db.prepare('SELECT COUNT(*) n FROM sessions WHERE id = ?').get(token).n, 0);
  assert.ok(!JSON.stringify(r.body).includes(token));
});

test('passwords are stored as scrypt hashes, never plain', () => {
  const rows = S.db.prepare('SELECT password_hash FROM users').all();
  for (const r of rows) { assert.match(r.password_hash, /^scrypt\$/); assert.ok(!r.password_hash.includes('Demo2026')); }
});

test('no session -> 401 on every protected prefix; logout destroys session', async () => {
  const anon = new Client(S.base);
  for (const p of ['/api/auth/me', '/api/admin/branches', '/api/admin/customers', '/api/manager/customers', '/api/manager/reports/summary']) {
    assert.equal((await anon.get(p)).status, 401, p);
  }
  const c = await managerClient(S.base, 2);
  assert.equal((await c.get('/api/manager/customers')).status, 200);
  const old = c.cookie;
  assert.equal((await c.post('/api/auth/logout')).status, 200);
  const replay = new Client(S.base); replay.cookie = old;
  assert.equal((await replay.get('/api/manager/customers')).status, 401);
});

test('lockout is per email+IP: a stranger cannot lock the real user out', async () => {
  const attackerIp = { 'X-Forwarded-For': '6.6.6.6' }, realIp = { 'X-Forwarded-For': '1.1.1.1' };
  const c = new Client(S.base);
  for (let i = 0; i < 5; i++) assert.equal((await c.login('admin', 'admin@retailchain.test', 'Wrong-pass-1', attackerIp)).status, 401);
  // attacker's IP is now locked, even with the right password
  assert.equal((await new Client(S.base).login('admin', 'admin@retailchain.test', DEMO.admin.password, attackerIp)).status, 401);
  // the real admin, from another IP, is unaffected
  assert.equal((await new Client(S.base).login('admin', 'admin@retailchain.test', DEMO.admin.password, realIp)).status, 200);
  // lock expires
  S.db.prepare('UPDATE login_attempts SET locked_until = ?').run(new Date(Date.now() - 1000).toISOString());
  assert.equal((await new Client(S.base).login('admin', 'admin@retailchain.test', DEMO.admin.password, attackerIp)).status, 200);
});

test('a successful login clears that IP\'s failure count', async () => {
  const ip = { 'X-Forwarded-For': '2.2.2.2' };
  const c = new Client(S.base);
  for (let i = 0; i < 4; i++) await c.login('manager', 'manager5@retailchain.test', 'Wrong-pass-1', ip);
  assert.equal((await c.login('manager', 'manager5@retailchain.test', DEMO.managerPassword, ip)).status, 200);
  for (let i = 0; i < 4; i++) await new Client(S.base).login('manager', 'manager5@retailchain.test', 'Wrong-pass-1', ip);
  assert.equal((await new Client(S.base).login('manager', 'manager5@retailchain.test', DEMO.managerPassword, ip)).status, 200, '4+4 failures split by a success never lock');
});

test('login validation: malformed bodies are rejected, extra fields refused, SQL-ish input is just a wrong password', async () => {
  const c = new Client(S.base);
  assert.equal((await c.req('POST', '/api/auth/admin/login', { email: 'x' })).status, 400);
  assert.equal((await c.req('POST', '/api/auth/admin/login', { email: DEMO.admin.email, password: 'x', role: 'admin' })).status, 400);
  assert.equal((await c.req('POST', '/api/auth/admin/login', { email: "admin@retailchain.test' OR '1'='1", password: "' OR '1'='1" })).status, 400);
  assert.equal((await c.req('POST', '/api/auth/admin/login', { email: DEMO.admin.email, password: { $ne: 1 } })).status, 400);
  assert.equal((await c.req('POST', '/api/auth/admin/login', '{bad json', { headers: { 'Content-Type': 'application/json' } })).status, 400);
});

test('CSRF: mutating call without token is rejected, with token works; bad Origin rejected', async () => {
  const c = await managerClient(S.base, 1);
  const body = { name: 'Csrf Test', email: 'csrf.test@example.com' };
  assert.equal((await c.post('/api/manager/customers', body, { csrf: false })).status, 403);
  assert.equal((await c.post('/api/manager/customers', body, { headers: { 'x-csrf-token': 'nope' } })).status, 403);
  assert.equal((await c.post('/api/manager/customers', body, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await c.post('/api/manager/customers', body)).status, 201);
});

test('temporary password flow: new manager can only change password, other sessions die, then works', async () => {
  const admin = await adminClient(S.base);
  const created = await admin.post('/api/admin/managers', { name: 'Temp Manager', email: 'temp.mgr@retailchain.test', branch_id: S.branchIds[0] });
  assert.equal(created.status, 201);
  const temp = created.body.temporary_password;
  assert.ok(temp && temp.length >= 12);
  assert.ok(!S.db.prepare('SELECT password_hash FROM users WHERE email=?').get('temp.mgr@retailchain.test').password_hash.includes(temp));
  const m = new Client(S.base);
  assert.equal((await m.login('manager', 'temp.mgr@retailchain.test', temp)).status, 200);
  const blocked = await m.get('/api/manager/customers');
  assert.equal(blocked.status, 403); assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal((await m.get('/api/auth/me')).status, 200);
  const m2 = new Client(S.base); await m2.login('manager', 'temp.mgr@retailchain.test', temp);
  assert.equal((await m.post('/api/auth/change-password', { current_password: temp, new_password: 'short' })).status, 400);
  const weak = await m.post('/api/auth/change-password', { current_password: temp, new_password: 'Password1234' });
  assert.equal(weak.status, 400, 'Password1234 caught by the deny-list');
  assert.match(weak.body.error.fields.new_password, /common|predictable/i);
  assert.equal((await m.post('/api/auth/change-password', { current_password: 'Wrong-password1', new_password: 'Brand#NewPass1' })).status, 400);
  assert.equal((await m.post('/api/auth/change-password', { current_password: temp, new_password: 'Brand#NewPass1' })).status, 200);
  assert.equal((await m.get('/api/manager/customers')).status, 200);
  assert.equal((await m2.get('/api/manager/customers')).status, 401, 'other session invalidated');
  assert.equal((await new Client(S.base).login('manager', 'temp.mgr@retailchain.test', temp)).status, 401);
});

test('deactivating or moving a manager takes effect on the very next request', async () => {
  const admin = await adminClient(S.base);
  const m = await managerClient(S.base, 3);
  const before = (await m.get('/api/manager/customers?pageSize=1')).body.data[0];
  assert.equal(before.branch_id, S.branchIds[2]);
  // reassign: sessions are killed, new login sees the new branch only
  assert.equal((await admin.patch(`/api/admin/managers/${S.managerIds[2]}`, { branch_id: S.branchIds[4] })).status, 200);
  assert.equal((await m.get('/api/manager/customers')).status, 401);
  const m3 = await managerClient(S.base, 3);
  const rows = (await m3.get('/api/manager/customers?pageSize=100')).body.data;
  assert.ok(rows.length > 0 && rows.every((r) => r.branch_id === S.branchIds[4]));
  assert.equal((await admin.patch(`/api/admin/managers/${S.managerIds[2]}`, { active: false })).status, 200);
  assert.equal((await m3.get('/api/manager/customers')).status, 401);
  assert.equal((await new Client(S.base).login('manager', 'manager3@retailchain.test', DEMO.managerPassword)).status, 401);
  await admin.patch(`/api/admin/managers/${S.managerIds[2]}`, { active: true, branch_id: S.branchIds[2] });
});

test('idle and absolute session expiry', async () => {
  const c = await managerClient(S.base, 4);
  const sid = S.db.prepare('SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1').get().id;
  S.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(new Date(Date.now() - 31 * 60_000).toISOString(), sid);
  assert.equal((await c.get('/api/manager/customers')).status, 401);
  const c2 = await managerClient(S.base, 4);
  const sid2 = S.db.prepare('SELECT id FROM sessions ORDER BY created_at DESC LIMIT 1').get().id;
  S.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), sid2);
  assert.equal((await c2.get('/api/manager/customers')).status, 401);
});

test('manager without a branch, or on an inactive branch, gets nothing', async () => {
  const admin = await adminClient(S.base);
  const c = await admin.post('/api/admin/managers', { name: 'No Branch', email: 'nobranch@retailchain.test', password: 'Zebra!Garden77x' });
  assert.equal(c.status, 201);
  const m = new Client(S.base);
  await m.login('manager', 'nobranch@retailchain.test', 'Zebra!Garden77x');
  S.db.prepare('UPDATE users SET must_change_password = 0 WHERE email = ?').run('nobranch@retailchain.test');
  const r = await m.get('/api/manager/customers');
  assert.equal(r.status, 403); assert.equal(r.body.error.code, 'NO_BRANCH');
  const m5 = await managerClient(S.base, 5);
  await admin.patch(`/api/admin/branches/${S.branchIds[4]}`, { status: 'inactive' });
  assert.equal((await m5.get('/api/manager/customers')).body.error.code, 'BRANCH_INACTIVE');
  await admin.patch(`/api/admin/branches/${S.branchIds[4]}`, { status: 'active' });
});

test('security headers are present on API and client responses', async () => {
  const r = await fetch(`${S.base}/api/health`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(r.headers.get('permissions-policy'), /camera=\(\)/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('x-powered-by'), null);
});
