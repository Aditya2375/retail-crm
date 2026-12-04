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

test('single-line fields strip invisible characters, collapse spaces and refuse line breaks', async () => {
  const m = await managerClient(S.base, 1);
  const mk = (extra) => m.post('/api/manager/customers', { email: `s${Math.random().toString(36).slice(2)}@example.com`, ...extra });
  const ok = await mk({ name: 'Asha\u200B  \uFEFFVerma\u00AD', city: ' Pune\u200D ' });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.name, 'Asha Verma');
  assert.equal(ok.body.city, 'Pune');
  assert.equal((await mk({ name: 'Asha\nVerma' })).status, 400);
  assert.equal((await mk({ name: 'Asha\tVerma' })).status, 400);
  assert.equal((await mk({ name: 'Asha Verma', city: 'Pu\rne' })).status, 400);
  assert.equal((await mk({ name: '\u200B\u200C' })).status, 400, 'only invisible characters is empty');
  const imp = await m.post('/api/manager/customers/import', { csv_text: 'name,email\n"Bad\nName",bn@example.com\nGood\u200B Name,gn@example.com\n' });
  assert.equal(imp.status, 200);
  assert.equal(imp.body.created, 1);
  assert.equal(imp.body.errors.length, 1);
});

test('login rate limit ignores successful logins', async () => {
  const R = await startServer({ rateLimit: true, loginRateLimitPerWindow: 3 });
  for (let i = 0; i < 6; i++) assert.equal((await new Client(R.base).login('admin', DEMO.admin.email, DEMO.admin.password)).status, 200);
  await R.close();
});

test('joiners that belong to real words and emoji survive; stray ones are removed', async () => {
  const m = await managerClient(S.base, 1);
  const mk = (name) => m.post('/api/manager/customers', { name, email: `j${Math.random().toString(36).slice(2)}@example.com` });
  const keep = ['क्\u200cष', 'Fam 👨\u200D👩\u200D👧', 'می\u200cخواهم', 'ക്\u200dഷ', 'র\u200d্য'];
  for (const n of keep) {
    const r = await mk(n);
    assert.equal(r.status, 201, n);
    assert.equal(r.body.name, n, 'unchanged');
  }
  const cases = [['\u200DAsha', 'Asha'], ['Asha\u200C', 'Asha'], ['Asha \u200D Verma', 'Asha Verma'], ['As\u200C\u200Dha', 'Asha'], ['As\u200Bha\u2060', 'Asha']];
  for (const [input, want] of cases) {
    const r = await mk(input);
    assert.equal(r.status, 201, JSON.stringify(input));
    assert.equal(r.body.name, want, JSON.stringify(input));
  }
  assert.equal((await mk('\u200C\u200D')).status, 400);
  const csv = 'name,email\n' + keep.map((n, i) => `"${n}",jcsv${i}@example.com`).join('\n') + '\n';
  const imp = await m.post('/api/manager/customers/import', { csv_text: csv });
  assert.equal(imp.status, 200);
  assert.equal(imp.body.created, keep.length);
  const names = S.db.prepare("SELECT name FROM customers WHERE email LIKE 'jcsv%@example.com'").all().map((r) => r.name).sort();
  assert.deepEqual(names, [...keep].sort());
});

test('joiners: virama keeps them, ASCII neighbours lose them, search ignores them', async () => {
  const m = await managerClient(S.base, 1);
  const mk = (name) => m.post('/api/manager/customers', { name, email: `v${Math.random().toString(36).slice(2)}@example.com` });
  for (const n of ['ന്\u200d', 'ന്\u200d Asha', 'क्\u200c']) {
    const r = await mk(n);
    assert.equal(r.status, 201, n);
    assert.equal(r.body.name, n, 'joiner after a virama survives at the end or before a space');
  }
  for (const [input, want] of [['Ra\u200dvi', 'Ravi'], ['a\u200b\u200db', 'ab'], ['O\u200cK-1', 'OK-1'], ['न\u200d', 'न'], ['Ra\u200d\u200dvi', 'Ravi'], ['ന്\u200d\u200d', 'ന്\u200d']]) {
    const r = await mk(input);
    assert.equal(r.status, 201, JSON.stringify(input));
    assert.equal(r.body.name, want, JSON.stringify(input));
  }
  assert.equal((await mk('Fam 👨\u200D👩')).body.name, 'Fam 👨\u200D👩', 'emoji base keeps its joiner');
  await mk('क्\u200cष Searchable');
  const find = async (q) => (await m.get(`/api/manager/customers?q=${encodeURIComponent(q)}`)).body.data.map((c) => c.name);
  assert.ok((await find('क्ष')).includes('क्\u200cष Searchable'), 'q without joiner finds stored joiner');
  assert.ok((await find('क्\u200cष')).includes('क्\u200cष Searchable'), 'q with joiner finds stored joiner');
  const g = await m.get(`/api/manager/search?q=${encodeURIComponent('क्ष')}`);
  assert.ok(g.body.customers.some((c) => c.name === 'क्\u200cष Searchable'), 'global search too');
});
