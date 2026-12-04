import { branchWhere } from './scope.js';
import { localDate } from './tz.js';

// The notification centre: follow-ups that need attention NOW (overdue, due today), plus a
// count of open inquiries. Branch-scoped like everything else. Cheap enough to poll.
export function notifications(db, scope) {
  const today = localDate();
  // NOTE: SQLite binds ? by position across the whole statement, so the placeholders inside
  // the SELECT list (today) must come BEFORE the scope's branch_id in the params array.
  const p1 = [today, today]; const bw1 = branchWhere(scope, 'f.branch_id', p1);
  const counts = db.prepare(
    `SELECT COALESCE(SUM(f.status IN ('open','in_progress') AND f.due_at IS NOT NULL AND substr(f.due_at,1,10) < ?),0) AS overdue,
            COALESCE(SUM(f.status IN ('open','in_progress') AND f.due_at IS NOT NULL AND substr(f.due_at,1,10) = ?),0) AS due_today,
            COALESCE(SUM(f.status IN ('open','in_progress') AND f.kind = 'inquiry'),0) AS open_inquiries
     FROM followups f WHERE ${bw1}`,
  ).get(...p1);
  const p2 = [today]; const bw2 = branchWhere(scope, 'f.branch_id', p2);
  const items = db.prepare(
    `SELECT f.id, f.title, f.kind, f.priority, f.due_at, f.customer_id, c.name AS customer_name,
            (substr(f.due_at,1,10) < ?) AS overdue
     FROM followups f JOIN customers c ON c.id = f.customer_id AND c.branch_id = f.branch_id
     WHERE ${bw2} AND f.status IN ('open','in_progress') AND f.due_at IS NOT NULL AND substr(f.due_at,1,10) <= ?
     ORDER BY f.due_at, CASE f.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END LIMIT 10`,
  ).all(...p2, today);
  return { ...counts, items };
}
