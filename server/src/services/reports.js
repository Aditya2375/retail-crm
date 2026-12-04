import { badRequest } from '../errors.js';
import { nowIso } from '../db.js';
import { branchWhere } from './scope.js';
import { localDate, shiftSql, tz } from './tz.js';
import { tierSql } from './loyalty.js';
import { HEALTHS, healthSql } from './health.js';
import { currentMonth, monthRange, targetProgress } from './targets.js';

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();

// Range is [from 00:00Z, to+1day 00:00Z). Default: the last 30 days including today.
export function resolveRange({ from, to }) {
  const today = localDate();
  const toDate = to ?? today;
  const fromDate = from ?? new Date(Date.parse(`${toDate}T00:00:00Z`) - 29 * DAY).toISOString().slice(0, 10);
  // Local midnight expressed as a UTC instant.
  const off = tz.offsetMin * 60_000;
  const start = Date.parse(`${fromDate}T00:00:00Z`) - off;
  const end = Date.parse(`${toDate}T00:00:00Z`) + DAY - off;
  if (end <= start) throw badRequest('"from" must not be after "to"');
  const days = Math.round((end - start) / DAY);
  if (days > 3660) throw badRequest("Date range too large (max 10 years)");
  const prevEnd = start;
  const prevStart = start - (end - start);
  return { from: fromDate, to: toDate, start: iso(start), end: iso(end), days, prevStart: iso(prevStart), prevEnd: iso(prevEnd) };
}

function metrics(db, scope, branchId, start, end) {
  const p1 = [];
  const bw1 = branchWhere(scope, 'branch_id', p1, branchId);
  const sales = db.prepare(
    `SELECT COALESCE(SUM(amount_cents),0) AS revenue_cents, COUNT(*) AS orders, COUNT(DISTINCT customer_id) AS buying_customers
     FROM purchases WHERE ${bw1} AND purchased_at >= ? AND purchased_at < ?`,
  ).get(...p1, start, end);
  const p2 = [];
  const bw2 = branchWhere(scope, 'branch_id', p2, branchId);
  const newCustomers = db.prepare(`SELECT COUNT(*) n FROM customers WHERE ${bw2} AND registered_at >= ? AND registered_at < ?`).get(...p2, start, end).n;
  return { ...sales, new_customers: newCustomers, avg_order_cents: sales.orders ? Math.round(sales.revenue_cents / sales.orders) : 0 };
}

const pct = (cur, prev) => (prev === 0 ? (cur === 0 ? 0 : null) : Math.round(((cur - prev) / prev) * 1000) / 10);

export function summary(db, scope, range, branchId = null) {
  const cur = metrics(db, scope, branchId, range.start, range.end);
  const prev = metrics(db, scope, branchId, range.prevStart, range.prevEnd);
  const p = [];
  const bw = branchWhere(scope, 'c.branch_id', p, branchId);
  const totals = db.prepare(`SELECT COUNT(*) AS total_customers, COALESCE(SUM(c.status='active'),0) AS active_customers FROM customers c WHERE ${bw}`).get(...p);
  const p2 = [localDate()];
  const bw2 = branchWhere(scope, 'branch_id', p2, branchId);
  const f = db.prepare(
    `SELECT COALESCE(SUM(status IN ('open','in_progress')),0) AS open_followups,
            COALESCE(SUM(status IN ('open','in_progress') AND due_at IS NOT NULL AND substr(due_at,1,10) < substr(?,1,10)),0) AS overdue_followups,
            COALESCE(SUM(kind='inquiry' AND status IN ('open','in_progress')),0) AS open_inquiries
     FROM followups WHERE ${bw2}`,
  ).get(...p2);
  let branchesActive = null;
  if (scope.isAdmin && branchId == null) branchesActive = db.prepare("SELECT COUNT(*) n FROM branches WHERE status='active'").get().n;
  // Target progress whenever exactly one branch is in view (a manager always; an admin who
  // picked a branch). Admins on "all branches" get target rows per branch instead (branches report).
  const singleBranch = scope.branchId ?? branchId;
  const target = singleBranch != null ? targetProgress(db, singleBranch) : null;
  return {
    range: { from: range.from, to: range.to, days: range.days },
    current: cur,
    previous: prev,
    change_pct: {
      revenue: pct(cur.revenue_cents, prev.revenue_cents),
      orders: pct(cur.orders, prev.orders),
      new_customers: pct(cur.new_customers, prev.new_customers),
      avg_order: pct(cur.avg_order_cents, prev.avg_order_cents),
    },
    totals: { ...totals, ...f, active_branches: branchesActive },
    target,
  };
}

// How the customer base splits across loyalty tiers (lifetime spend), inside the scope.
export function tierDistribution(db, scope, branchId = null) {
  const p = [];
  const bw = branchWhere(scope, 'c.branch_id', p, branchId);
  const rows = db.prepare(
    `SELECT ${tierSql('s.total')} AS tier, COUNT(*) AS customers,
            COALESCE(SUM(COALESCE(s.total,0)),0) AS lifetime_value_cents
     FROM customers c LEFT JOIN (SELECT customer_id, SUM(amount_cents) AS total FROM purchases GROUP BY customer_id) s ON s.customer_id = c.id
     WHERE ${bw} GROUP BY tier`,
  ).all(...p);
  const order = ['platinum', 'gold', 'silver', 'bronze'];
  return rows.sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier));
}

// Best-selling products by revenue in the range, from line-item snapshots.
export function topProducts(db, scope, range, branchId = null, limit = 10) {
  const p = [];
  const bw = branchWhere(scope, 'pi.branch_id', p, branchId);
  return db.prepare(
    `SELECT pi.product_id, pi.name, SUM(pi.qty) AS units, SUM(pi.qty * pi.unit_price_cents) AS revenue_cents,
            COUNT(DISTINCT pi.purchase_id) AS orders
     FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
     WHERE ${bw} AND pu.purchased_at >= ? AND pu.purchased_at < ?
     GROUP BY COALESCE(pi.product_id, -1), pi.name ORDER BY revenue_cents DESC, pi.name LIMIT ?`,
  ).all(...p, range.start, range.end, limit);
}

function assertGranularity(range, granularity) {
  if (granularity === 'day' && range.days > 366) throw badRequest('Daily view supports up to 366 days. Use monthly grouping for longer ranges.');
}

function buckets(range, granularity) {
  const keys = [];
  const off = tz.offsetMin * 60_000;
  const s = new Date(Date.parse(range.start) + off), e = Date.parse(range.end) + off;
  if (granularity === 'month') {
    let y = s.getUTCFullYear(), m = s.getUTCMonth();
    while (Date.UTC(y, m, 1) < e) { keys.push(`${y}-${String(m + 1).padStart(2, '0')}`); m++; if (m > 11) { m = 0; y++; } }
  } else {
    for (let t = Date.parse(range.start) + off; t < e; t += DAY) keys.push(iso(t).slice(0, 10));
  }
  return keys;
}
const keyLen = (g) => (g === 'month' ? 7 : 10);

export function salesTrend(db, scope, range, granularity, branchId = null) {
  assertGranularity(range, granularity);
  const p = [];
  const bw = branchWhere(scope, 'branch_id', p, branchId);
  const rows = db.prepare(
    `SELECT substr(datetime(purchased_at, '${shiftSql()}'),1,${keyLen(granularity)}) AS k, SUM(amount_cents) AS revenue_cents, COUNT(*) AS orders
     FROM purchases WHERE ${bw} AND purchased_at >= ? AND purchased_at < ? GROUP BY k`,
  ).all(...p, range.start, range.end);
  const m = new Map(rows.map((r) => [r.k, r]));
  return { granularity, points: buckets(range, granularity).map((k) => ({ period: k, revenue_cents: m.get(k)?.revenue_cents ?? 0, orders: m.get(k)?.orders ?? 0 })) };
}

export function acquisitionTrend(db, scope, range, granularity, branchId = null) {
  assertGranularity(range, granularity);
  const p = [];
  const bw = branchWhere(scope, 'branch_id', p, branchId);
  const rows = db.prepare(
    `SELECT substr(datetime(registered_at, '${shiftSql()}'),1,${keyLen(granularity)}) AS k, COUNT(*) AS n FROM customers
     WHERE ${bw} AND registered_at >= ? AND registered_at < ? GROUP BY k`,
  ).all(...p, range.start, range.end);
  const m = new Map(rows.map((r) => [r.k, r.n]));
  return { granularity, points: buckets(range, granularity).map((k) => ({ period: k, new_customers: m.get(k) ?? 0 })) };
}

// Admin only: one row per branch. Each metric is a separate grouped subquery, joined on
// branch_id, so joins can never multiply rows and inflate totals.
export function branchPerformance(db, range) {
  const mrMonth = currentMonth();
  const mr = monthRange(mrMonth);
  const rows = db.prepare(
    `SELECT b.id, b.code, b.name, b.city, b.status,
       COALESCE(s.revenue_cents,0) AS revenue_cents, COALESCE(s.orders,0) AS orders,
       CASE WHEN COALESCE(s.orders,0) > 0 THEN CAST(ROUND(1.0*s.revenue_cents/s.orders) AS INTEGER) ELSE 0 END AS avg_order_cents,
       COALESCE(s.buying_customers,0) AS buying_customers,
       COALESCE(n.new_customers,0) AS new_customers, COALESCE(t.total_customers,0) AS total_customers,
       COALESCE(f.open_followups,0) AS open_followups, COALESCE(f.overdue_followups,0) AS overdue_followups,
       COALESCE(pv.revenue_cents,0) AS previous_revenue_cents
     FROM branches b
     LEFT JOIN (SELECT branch_id, SUM(amount_cents) revenue_cents, COUNT(*) orders, COUNT(DISTINCT customer_id) buying_customers FROM purchases WHERE purchased_at >= ? AND purchased_at < ? GROUP BY branch_id) s ON s.branch_id = b.id
     LEFT JOIN (SELECT branch_id, SUM(amount_cents) revenue_cents FROM purchases WHERE purchased_at >= ? AND purchased_at < ? GROUP BY branch_id) pv ON pv.branch_id = b.id
     LEFT JOIN (SELECT branch_id, COUNT(*) new_customers FROM customers WHERE registered_at >= ? AND registered_at < ? GROUP BY branch_id) n ON n.branch_id = b.id
     LEFT JOIN (SELECT branch_id, COUNT(*) total_customers FROM customers GROUP BY branch_id) t ON t.branch_id = b.id
     LEFT JOIN (SELECT branch_id, SUM(status IN ('open','in_progress')) open_followups,
                SUM(status IN ('open','in_progress') AND due_at IS NOT NULL AND substr(due_at,1,10) < substr(?,1,10)) overdue_followups FROM followups GROUP BY branch_id) f ON f.branch_id = b.id
     LEFT JOIN branch_targets tg ON tg.branch_id = b.id AND tg.month = ?
     LEFT JOIN (SELECT branch_id, SUM(amount_cents) month_revenue_cents FROM purchases WHERE purchased_at >= ? AND purchased_at < ? GROUP BY branch_id) mr ON mr.branch_id = b.id
     ORDER BY revenue_cents DESC, b.name`,
  ).all(range.start, range.end, range.prevStart, range.prevEnd, range.start, range.end, localDate(), mrMonth, mr.start, mr.end);
  const totalRevenue = rows.reduce((a, r) => a + r.revenue_cents, 0);
  return rows.map((r, i) => ({
    ...r, rank: i + 1,
    revenue_share_pct: totalRevenue ? Math.round((r.revenue_cents / totalRevenue) * 1000) / 10 : 0,
    revenue_change_pct: pct(r.revenue_cents, r.previous_revenue_cents),
    target_month: mrMonth,
    target_cents: r.target_cents ?? null,
    month_revenue_cents: r.month_revenue_cents ?? 0,
    target_progress_pct: r.target_cents ? Math.round(((r.month_revenue_cents ?? 0) / r.target_cents) * 1000) / 10 : null,
  }));
}

export function topCustomers(db, scope, range, branchId = null, limit = 10) {
  const p = [];
  const bw = branchWhere(scope, 'p.branch_id', p, branchId);
  return db.prepare(
    `SELECT c.id, c.name, b.name AS branch_name, SUM(p.amount_cents) AS revenue_cents, COUNT(*) AS orders
     FROM purchases p JOIN customers c ON c.id = p.customer_id AND c.branch_id = p.branch_id JOIN branches b ON b.id = p.branch_id
     WHERE ${bw} AND p.purchased_at >= ? AND p.purchased_at < ? GROUP BY c.id ORDER BY revenue_cents DESC, c.id LIMIT ?`,
  ).all(...p, range.start, range.end, limit);
}

export function paymentMix(db, scope, range, branchId = null) {
  const p = [];
  const bw = branchWhere(scope, 'branch_id', p, branchId);
  return db.prepare(
    `SELECT payment_method, SUM(amount_cents) AS revenue_cents, COUNT(*) AS orders FROM purchases
     WHERE ${bw} AND purchased_at >= ? AND purchased_at < ? GROUP BY payment_method ORDER BY revenue_cents DESC`,
  ).all(...p, range.start, range.end);
}

// Customers by relationship health (see health.js), always all five buckets so charts never jump.
export function healthDistribution(db, scope, branchId = null) {
  const p = [];
  const bw = branchWhere(scope, 'c.branch_id', p, branchId);
  const rows = db.prepare(
    `SELECT ${healthSql('s.last_at', 's.cnt', 'c.registered_at')} AS health, COUNT(*) AS customers
     FROM customers c LEFT JOIN (SELECT customer_id, COUNT(*) AS cnt, MAX(purchased_at) AS last_at FROM purchases GROUP BY customer_id) s ON s.customer_id = c.id
     WHERE ${bw} AND c.status = 'active' GROUP BY health`,
  ).all(...p);
  const by = new Map(rows.map((r) => [r.health, r.customers]));
  return HEALTHS.map((h) => ({ health: h.key, label: h.label, customers: by.get(h.key) ?? 0 }));
}

// Cohort retention: customers grouped by the month they registered; for each following month,
// the share of the cohort that bought at least once. Last 6 registration months, local calendar.
export function cohortRetention(db, scope, branchId = null, months = 6) {
  const shift = shiftSql();
  const cur = localDate().slice(0, 7);
  const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const first = addMonths(cur, -(months - 1));
  const p1 = [shift];
  const bw1 = branchWhere(scope, 'c.branch_id', p1, branchId);
  const sizes = db.prepare(
    `SELECT strftime('%Y-%m', c.registered_at, ?) AS cm, COUNT(*) AS n FROM customers c WHERE ${bw1} GROUP BY cm HAVING cm >= ?`,
  ).all(...p1, first);
  const p2 = [shift, shift];
  const bw2 = branchWhere(scope, 'c.branch_id', p2, branchId);
  const buys = db.prepare(
    `SELECT strftime('%Y-%m', c.registered_at, ?) AS cm, strftime('%Y-%m', p.purchased_at, ?) AS pm, COUNT(DISTINCT c.id) AS n
     FROM customers c JOIN purchases p ON p.customer_id = c.id WHERE ${bw2} GROUP BY cm, pm HAVING cm >= ?`,
  ).all(...p2, first);
  const sizeBy = new Map(sizes.map((r) => [r.cm, r.n]));
  const buyBy = new Map(buys.map((r) => [`${r.cm}|${r.pm}`, r.n]));
  const cohorts = [];
  for (let i = 0; i < months; i++) {
    const cm = addMonths(first, i);
    const size = sizeBy.get(cm) ?? 0;
    const cells = [];
    for (let k = 0; k <= months - 1 - i; k++) {
      const bought = buyBy.get(`${cm}|${addMonths(cm, k)}`) ?? 0;
      cells.push({ offset: k, bought, pct: size ? Math.round((bought / size) * 100) : null });
    }
    cohorts.push({ month: cm, size, cells });
  }
  return { months, cohorts };
}

// "Chain pulse": a few plain facts computed from the same tables as the charts, plus the numbers
// behind the win-back simulator. Everything is scoped like every other report.
export function insights(db, scope, branchId = null, nowMs = Date.now()) {
  const p = [];
  const bw = branchWhere(scope, 'p.branch_id', p, branchId);
  const d30 = iso(nowMs - 30 * DAY), d60 = iso(nowMs - 60 * DAY);
  const rev = (from, to) => db.prepare(`SELECT COALESCE(SUM(p.amount_cents),0) AS c, COUNT(*) AS n FROM purchases p WHERE ${bw} AND p.purchased_at >= ? AND p.purchased_at < ?`).get(...p, from, to);
  const cur = rev(d30, iso(nowMs + DAY)), prev = rev(d60, d30);

  const pp = [];
  const bwp = branchWhere(scope, 'p.branch_id', pp, branchId);
  const topProduct = db.prepare(
    `SELECT i.name, SUM(i.qty) AS units FROM purchase_items i JOIN purchases p ON p.id = i.purchase_id
     WHERE ${bwp} AND p.purchased_at >= ? GROUP BY i.name ORDER BY units DESC, i.name LIMIT 1`,
  ).get(...pp, d30) ?? null;

  let topBranch = null;
  if (scope.branchId == null && branchId == null && cur.c > 0) {
    const b = db.prepare(
      `SELECT b.name, SUM(p.amount_cents) AS c FROM purchases p JOIN branches b ON b.id = p.branch_id
       WHERE p.purchased_at >= ? GROUP BY b.id ORDER BY c DESC LIMIT 1`,
    ).get(d30);
    if (b) topBranch = { name: b.name, share_pct: Math.round((b.c / cur.c) * 100) };
  }

  const cp = [];
  const bwc = branchWhere(scope, 'c.branch_id', cp, branchId);
  const rows = db.prepare(
    `SELECT c.id, c.registered_at, COALESCE(s.total,0) AS total, COALESCE(s.cnt,0) AS cnt, s.last_at,
            ${healthSql('s.last_at', 's.cnt', 'c.registered_at', nowMs)} AS health
     FROM customers c LEFT JOIN (SELECT customer_id, SUM(amount_cents) AS total, COUNT(*) AS cnt, MAX(purchased_at) AS last_at FROM purchases GROUP BY customer_id) s ON s.customer_id = c.id
     WHERE ${bwc} AND c.status = 'active'`,
  ).all(...cp);
  const risk = rows.filter((r) => r.health === 'at_risk');
  const lifetime = risk.reduce((n, r) => n + r.total, 0);
  // What an at-risk customer used to be worth per 90 days of being a customer (never below 90 days of tenure).
  const quarter = risk.reduce((n, r) => n + r.total / Math.max(1, (nowMs - Date.parse(r.registered_at)) / (90 * DAY)), 0);
  const buyers = rows.filter((r) => r.cnt > 0);
  return {
    revenue_30_cents: cur.c, revenue_prev_30_cents: prev.c, orders_30: cur.n,
    top_product: topProduct, top_branch: topBranch,
    repeat_rate_pct: buyers.length ? Math.round((buyers.filter((r) => r.cnt >= 2).length / buyers.length) * 100) : 0,
    at_risk: { count: risk.length, lifetime_cents: Math.round(lifetime), quarter_cents: Math.round(quarter) },
  };
}
