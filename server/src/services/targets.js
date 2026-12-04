import { notFound } from '../errors.js';
import { nowIso } from '../db.js';
import { localDate, tz } from './tz.js';

const DAY = 86_400_000;

export function setTarget(db, user, branchId, month, targetCents) {
  if (!db.prepare('SELECT 1 FROM branches WHERE id = ?').get(branchId)) throw notFound('Branch not found');
  db.prepare(
    `INSERT INTO branch_targets (branch_id, month, target_cents, updated_by, updated_at) VALUES (?,?,?,?,?)
     ON CONFLICT(branch_id, month) DO UPDATE SET target_cents = excluded.target_cents, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(branchId, month, targetCents, user.id, nowIso());
  return db.prepare('SELECT * FROM branch_targets WHERE branch_id = ? AND month = ?').get(branchId, month);
}

export const getTarget = (db, branchId, month) =>
  db.prepare('SELECT * FROM branch_targets WHERE branch_id = ? AND month = ?').get(branchId, month);

// UTC instants covering a local-time month 'YYYY-MM'.
export function monthRange(month) {
  const off = tz.offsetMin * 60_000;
  const [y, m] = month.split('-').map(Number);
  const start = Date.parse(`${month}-01T00:00:00Z`) - off;
  const end = Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1) - off;
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

export const currentMonth = () => localDate().slice(0, 7);

// Progress of one branch against its target for a month (null target = not set).
export function targetProgress(db, branchId, month = currentMonth()) {
  const t = getTarget(db, branchId, month);
  const { start, end } = monthRange(month);
  const revenue = db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS r FROM purchases WHERE branch_id = ? AND purchased_at >= ? AND purchased_at < ?')
    .get(branchId, start, end).r;
  return {
    month,
    target_cents: t?.target_cents ?? null,
    revenue_cents: revenue,
    progress_pct: t?.target_cents ? Math.round((revenue / t.target_cents) * 1000) / 10 : null,
    updated_at: t?.updated_at ?? null,
  };
}

export function listTargets(db, month = currentMonth()) {
  return db.prepare(
    `SELECT b.id AS branch_id, b.name AS branch_name, t.target_cents, t.updated_at
     FROM branches b LEFT JOIN branch_targets t ON t.branch_id = b.id AND t.month = ? ORDER BY b.name COLLATE NOCASE`,
  ).all(month);
}
export { DAY };
