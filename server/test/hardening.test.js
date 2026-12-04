import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, managerClient, DEMO } from './helpers.js';

let S;
before(async () => { S = await startServer({ trustProxy: true }); });
after(async () => { await S.close(); });

test('25 parallel wrong logins still trip the 5-strike lock (atomic counter)', async () => {
  const ip = { 'X-Forwarded-For': '9.9.9.9' };
  const rs = await Promise.all(Array.from({ length: 25 }, () => new Client(S.base).login('manager', 'manager3@retailchain.test', 'Wrong-pass-1', ip)));
  assert.ok(rs.every((r) => r.status === 401));
  const row = S.db.prepare("SELECT * FROM login_attempts WHERE email = 'manager3@retailchain.test' AND ip = '9.9.9.9'").get();
  assert.ok(row.locked_until && Date.parse(row.locked_until) > Date.now(), 'locked after the burst');
  assert.equal((await new Client(S.base).login('manager', 'manager3@retailchain.test', DEMO.managerPassword, ip)).status, 401, 'right password refused while locked');
});

test('a parallel burst cannot sneak a correct guess past a lock tripped mid-flight', async () => {
  const ip = { 'X-Forwarded-For': '9.9.9.10' };
  const bad = Array.from({ length: 5 }, () => new Client(S.base).login('manager', 'manager4@retailchain.test', 'Wrong-pass-1', ip));
  const good = new Client(S.base).login('manager', 'manager4@retailchain.test', DEMO.managerPassword, ip);
  await Promise.all(bad);
  const g = await good;
  // The good request either finished before the lock (200) or after it (401); a later one is always refused.
  assert.ok([200, 401].includes(g.status));
  const later = await new Client(S.base).login('manager', 'manager4@retailchain.test', DEMO.managerPassword, ip);
  if (g.status === 401) assert.equal(later.status, 401);
});

test('change-password locks after 5 wrong current passwords and clears on success', async () => {
  const c = await managerClient(S.base, 2);
  const url = '/api/auth/change-password';
  for (let i = 0; i < 4; i++) assert.equal((await c.post(url, { current_password: 'Wrong-pass-1x', new_password: 'Fresh-Pass-77xx' })).status, 400);
  // a success resets the count
  assert.equal((await c.post(url, { current_password: DEMO.managerPassword, new_password: 'Fresh-Pass-77xx' })).status, 200);
  for (let i = 0; i < 4; i++) assert.equal((await c.post(url, { current_password: 'Wrong-pass-1x', new_password: 'Other-Pass-88xx' })).status, 400);
  assert.equal((await c.post(url, { current_password: 'Wrong-pass-1x', new_password: 'Other-Pass-88xx' })).status, 400);
  const locked = await c.post(url, { current_password: 'Fresh-Pass-77xx', new_password: 'Other-Pass-88xx' });
  assert.equal(locked.status, 429, 'even the right password is refused while locked');
});

test('control characters are rejected in names, notes and CSV import', async () => {
  const m = await managerClient(S.base, 1);
  for (const bad of ['Asha\u0000Verma', 'Asha\u0007Verma', 'Asha\u202Ex', 'Asha\u007FVerma']) {
    const r = await m.post('/api/manager/customers', { name: bad, email: `c${Math.random().toString(36).slice(2)}@example.com` });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  const ok = await m.post('/api/manager/customers', { name: 'Line Note', email: `n${Date.now()}@example.com`, notes: 'line1\nline2\ttab\r\nline3' });
  assert.equal(ok.status, 201, 'tabs and newlines in notes are fine');
  assert.equal((await m.post('/api/manager/customers/import', { csv_text: 'name,email\nA\u0000B,ab@example.com\n' })).status, 400);
  const mixed = await m.post('/api/manager/customers/import', { csv_text: 'name,email,notes\nGood One,good.one@example.com,fine\nBad\u0001Two,bad.two@example.com,x\n' });
  assert.equal(mixed.status, 400, 'a file with control characters is refused as a whole');
});

test('ids with leading zeros, signs or exponents do not resolve', async () => {
  const m = await managerClient(S.base, 1);
  const id = S.db.prepare('SELECT id FROM customers WHERE branch_id = (SELECT branch_id FROM users WHERE email = ?) LIMIT 1').get('manager1@retailchain.test').id;
  assert.equal((await m.get(`/api/manager/customers/${id}`)).status, 200);
  for (const v of [`0${id}`, `00${id}`, `+${id}`, `${id}.0`, `${id}e0`, ` ${id}`]) {
    assert.equal((await m.get(`/api/manager/customers/${encodeURIComponent(v)}`)).status, 404, v);
  }
  assert.equal((await m.get(`/api/manager/customers?tag_id=001`)).status, 400);
});
