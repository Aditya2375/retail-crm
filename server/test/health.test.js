import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, adminClient, managerClient } from './helpers.js';
import { healthOf, healthSql, HEALTH_KEYS } from '../src/services/health.js';

let S;
before(async () => { S = await startServer(); });
after(async () => { await S.close(); });

const DAY = 86_400_000;
const ago = (d) => new Date(Date.now() - d * DAY).toISOString();

test('healthOf follows the written rules at every boundary', () => {
  const now = Date.now();
  const h = (regDays, lastDays, count) => healthOf({ registeredAt: ago(regDays), lastAt: lastDays == null ? null : ago(lastDays), count }, now);
  assert.equal(h(10, null, 0), 'new');
  assert.equal(h(10, 2, 9), 'new', 'new wins over loyal in the first 30 days');
  assert.equal(h(200, 10, 4), 'loyal');
  assert.equal(h(200, 10, 3), 'active', 'loyal needs 4 orders');
  assert.equal(h(200, 60, 9), 'active', 'loyal needs a purchase inside 45 days');
  assert.equal(h(400, 89, 1), 'active');
  assert.equal(h(400, 100, 1), 'at_risk');
  assert.equal(h(400, 179, 1), 'at_risk');
  assert.equal(h(400, 190, 1), 'lost');
  assert.equal(h(60, null, 0), 'active', 'never bought: judged by registration date');
  assert.equal(h(120, null, 0), 'at_risk');
  assert.equal(h(300, null, 0), 'lost');
});

test('the SQL expression agrees with the JS rules for every seeded customer', () => {
  const rows = S.db.prepare(
    `SELECT c.id, c.registered_at, s.cnt, s.last_at, ${healthSql('s.last_at', 's.cnt', 'c.registered_at')} AS h
     FROM customers c LEFT JOIN (SELECT customer_id, COUNT(*) cnt, MAX(purchased_at) last_at FROM purchases GROUP BY customer_id) s ON s.customer_id = c.id`).all();
  assert.ok(rows.length > 100);
  const seen = new Set();
  for (const r of rows) {
    assert.equal(r.h, healthOf({ registeredAt: r.registered_at, lastAt: r.last_at, count: r.cnt }), `customer ${r.id}`);
    seen.add(r.h);
  }
  assert.ok(seen.size >= 4, `demo data should show a spread of segments, saw ${[...seen]}`);
});

test('health appears on lists, filters, and the distribution adds up (admin and manager)', async () => {
  const a = await adminClient(S.base);
  const all = await a.get('/api/admin/customers?pageSize=100&page=1');
  assert.ok(all.body.data.every((c) => HEALTH_KEYS.includes(c.health)));
  let sum = 0;
  for (const k of HEALTH_KEYS) {
    const r = await a.get(`/api/admin/customers?health=${k}&pageSize=1`);
    assert.equal(r.status, 200);
    sum += r.body.total;
  }
  assert.equal(sum, S.db.prepare('SELECT COUNT(*) n FROM customers').get().n, 'every customer is in exactly one segment');
  for (const bad of ['bogus', 'constructor', '__proto__', 'toString']) assert.equal((await a.get('/api/admin/customers?health=' + bad)).status, 400);
  const dist = await a.get('/api/admin/reports/health');
  assert.equal(dist.body.data.length, 5);
  assert.equal(dist.body.data.reduce((n, x) => n + x.customers, 0), S.db.prepare("SELECT COUNT(*) n FROM customers WHERE status='active'").get().n);
  const m = await managerClient(S.base, 1);
  const md = await m.get('/api/manager/reports/health');
  const branchActive = S.db.prepare("SELECT COUNT(*) n FROM customers WHERE status='active' AND branch_id = (SELECT branch_id FROM users WHERE email='manager1@retailchain.test')").get().n;
  assert.equal(md.body.data.reduce((n, x) => n + x.customers, 0), branchActive, 'manager sees only their branch');
  const one = (await m.get('/api/manager/customers?pageSize=1')).body.data[0];
  assert.ok(HEALTH_KEYS.includes((await m.get(`/api/manager/customers/${one.id}`)).body.health));
});

test('win-back bulk action: one open follow-up per active customer, idempotent, branch scoped', async () => {
  const m = await managerClient(S.base, 1);
  const risky = (await m.get('/api/manager/customers?health=at_risk&status=active&pageSize=5')).body.data;
  assert.ok(risky.length >= 2, 'seed has at-risk customers in this branch');
  const ids = risky.map((c) => c.id);
  const r1 = await m.post('/api/manager/customers/bulk', { ids, action: 'winback' });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.updated, ids.length);
  assert.equal(r1.body.skipped, 0);
  const r2 = await m.post('/api/manager/customers/bulk', { ids, action: 'winback' });
  assert.equal(r2.body.updated, 0, 'second run creates nothing');
  const n = S.db.prepare(`SELECT COUNT(*) n FROM followups WHERE title='Win-back call' AND customer_id IN (${ids.map(() => '?').join(',')})`).get(...ids).n;
  assert.equal(n, ids.length);
  // inactive customers are skipped
  await m.post('/api/manager/customers/bulk', { ids: [ids[0]], action: 'deactivate' });
  S.db.prepare("UPDATE followups SET status='done' WHERE customer_id = ?").run(ids[0]);
  assert.equal((await m.post('/api/manager/customers/bulk', { ids: [ids[0]], action: 'winback' })).body.updated, 0);
  // another branch's customer cannot be targeted
  const foreign = S.db.prepare("SELECT id FROM customers WHERE branch_id != (SELECT branch_id FROM users WHERE email='manager1@retailchain.test') LIMIT 1").get().id;
  assert.equal((await m.post('/api/manager/customers/bulk', { ids: [foreign], action: 'winback' })).status, 404);
});

test('cohort retention: shape, bounds and manager isolation', async () => {
  const a = await adminClient(S.base);
  const r = await a.get('/api/admin/reports/cohorts');
  assert.equal(r.status, 200);
  assert.equal(r.body.cohorts.length, 6);
  r.body.cohorts.forEach((c, i) => {
    assert.equal(c.cells.length, 6 - i, 'older cohorts have more months of history');
    for (const cell of c.cells) {
      assert.ok(cell.bought <= c.size);
      if (c.size) assert.ok(cell.pct >= 0 && cell.pct <= 100);
      else assert.equal(cell.pct, null);
    }
  });
  const m = await managerClient(S.base, 2);
  const mr = await m.get('/api/manager/reports/cohorts');
  const total = (x) => x.body.cohorts.reduce((n, c) => n + c.size, 0);
  assert.ok(total(mr) <= total(r));
  assert.equal((await m.get('/api/manager/reports/cohorts?branch_id=1')).status, 200, 'stray branch_id is ignored for managers');
});

test('a query made only of joiners is rejected by search and means "no filter" in lists', async () => {
  const m = await managerClient(S.base, 1);
  const zw = encodeURIComponent('\u200D\u200D');
  const r = await m.get(`/api/manager/search?q=${zw}`);
  assert.equal(r.status, 400);
  const all = await m.get('/api/manager/customers?pageSize=5');
  const j = await m.get(`/api/manager/customers?pageSize=5&q=${zw}`);
  assert.equal(j.status, 200);
  assert.equal(j.body.total, all.body.total, 'empty after stripping is no filter, not a match-everything LIKE');
  const p = await m.get(`/api/manager/products?q=${zw}`);
  assert.equal(p.status, 200);
});

test('the hand-written signature customers land in the segment their story says', async () => {
  const a = await adminClient(S.base);
  const want = { 'Meera Krishnamurthy': 'loyal', 'Kavita Pillai': 'loyal', 'Sunita Deshpande': 'at_risk', 'Imran Qureshi': 'new', 'Rohan Bhattacharya': 'lost', 'Ananya Hegde': 'active' };
  for (const [name, health] of Object.entries(want)) {
    const r = await a.get(`/api/admin/customers?q=${encodeURIComponent(name)}`);
    assert.equal(r.body.data[0]?.health, health, name);
  }
});

test('win-back skips healthy customers and the audit log records created, not just matched', async () => {
  const m = await managerClient(S.base, 1);
  const loyal = (await m.get('/api/manager/customers?health=loyal&status=active&pageSize=2')).body.data;
  const slip = (await m.get('/api/manager/customers?health=lost&status=active&pageSize=2')).body.data;
  assert.ok(loyal.length && slip.length);
  const ids = [...loyal, ...slip].map((c) => c.id);
  const r = await m.post('/api/manager/customers/bulk', { ids, action: 'winback' });
  assert.equal(r.body.matched, ids.length);
  assert.equal(r.body.updated, slip.length, 'only lost or at-risk customers get a call');
  assert.equal(r.body.skipped, loyal.length);
  const n = S.db.prepare(`SELECT COUNT(*) n FROM followups WHERE title='Win-back call' AND customer_id IN (${loyal.map(() => '?').join(',')})`).get(...loyal.map((c) => c.id)).n;
  assert.equal(n, 0);
  const row = S.db.prepare("SELECT * FROM audit_log WHERE action = 'customers.bulk.winback' ORDER BY id DESC LIMIT 1").get();
  const meta = JSON.parse(row.details ?? row.meta ?? row.detail ?? '{}');
  assert.equal(meta.created, slip.length);
  assert.equal(meta.matched, ids.length);
});

test('demo accounts are listed only with DEMO_LOGIN_HINTS=true, and only while the password is still the seeded one', async () => {
  const before = { h: process.env.DEMO_LOGIN_HINTS, s: process.env.SEED_DEMO };
  const get = async () => (await fetch(`${S.base}/api/auth/demo-accounts`).then((r) => r.json())).accounts;
  try {
    delete process.env.DEMO_LOGIN_HINTS; process.env.SEED_DEMO = 'true';
    assert.deepEqual(await get(), [], 'SEED_DEMO alone exposes nothing');
    process.env.DEMO_LOGIN_HINTS = 'true';
    const list = await get();
    assert.equal(list.filter((a) => a.role === 'manager').length, 5);
    assert.equal(list.filter((a) => a.role === 'admin').length, 1);
    assert.ok(list.every((a) => a.email.endsWith('@retailchain.test')));
    // change manager5's password: that account must vanish from the list
    const m = await managerClient(S.base, 5);
    const ch = await m.post('/api/auth/change-password', { current_password: 'Manager#Demo2026', new_password: 'Changed#Pass2026x' });
    assert.equal(ch.status, 200);
    const after = await get();
    assert.equal(after.some((a) => a.email === 'manager5@retailchain.test'), false);
    assert.equal(after.length, list.length - 1);
  } finally {
    for (const [k, v] of [['DEMO_LOGIN_HINTS', before.h], ['SEED_DEMO', before.s]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('insights: numbers agree with the underlying tables and respect branch scope', async () => {
  const a = await adminClient(S.base);
  const m = await managerClient(S.base, 1);
  const all = (await a.get('/api/admin/reports/insights')).body;
  const mine = (await m.get('/api/manager/reports/insights')).body;
  const dist = (await a.get('/api/admin/reports/health')).body.data.find((x) => x.health === 'at_risk').customers;
  assert.equal(all.at_risk.count, dist);
  assert.ok(all.top_branch && all.top_branch.share_pct > 0 && all.top_branch.share_pct <= 100);
  assert.equal(mine.top_branch, null, 'managers never see a cross-branch comparison');
  assert.ok(mine.at_risk.count <= all.at_risk.count);
  assert.ok(all.at_risk.quarter_cents > 0 && all.at_risk.quarter_cents <= all.at_risk.lifetime_cents);
  assert.ok(all.repeat_rate_pct >= 0 && all.repeat_rate_pct <= 100);
  const d30 = new Date(Date.now() - 30 * 86_400_000).toISOString();
  assert.equal(all.revenue_30_cents, S.db.prepare('SELECT COALESCE(SUM(amount_cents),0) c FROM purchases WHERE purchased_at >= ?').get(d30).c);
  assert.equal((await a.get('/api/admin/reports/insights?branch_id=1')).status, 200);
});
