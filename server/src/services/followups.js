import { badRequest, notFound } from '../errors.js';
import { nowIso } from '../db.js';
import { assertActive, getCustomer } from './customers.js';
import { branchWhere } from './scope.js';
import { localDate } from './tz.js';

function assertAssignee(db, assignedTo, branchId) {
  if (assignedTo == null) return;
  const u = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'manager' AND active = 1 AND branch_id = ?").get(assignedTo, branchId);
  if (!u) throw badRequest('Assignee must be an active manager of the same branch', { assigned_to: 'Not a manager of this branch' });
}

const SELECT = `SELECT f.*, c.name AS customer_name, b.name AS branch_name, a.name AS assigned_to_name,
  CASE WHEN f.status IN ('open','in_progress') AND f.due_at IS NOT NULL AND substr(f.due_at,1,10) < substr(?,1,10) THEN 1 ELSE 0 END AS overdue
  FROM followups f JOIN customers c ON c.id = f.customer_id JOIN branches b ON b.id = f.branch_id
  LEFT JOIN users a ON a.id = f.assigned_to`;

export function listFollowups(db, scope, q) {
  const now = localDate();
  const params = [now];
  const where = [branchWhere(scope, 'f.branch_id', params, q.branch_id)];
  if (q.customer_id) { where.push('f.customer_id = ?'); params.push(q.customer_id); }
  if (q.status === 'active') where.push("f.status IN ('open','in_progress')");
  else if (q.status) { where.push('f.status = ?'); params.push(q.status); }
  if (q.kind) { where.push('f.kind = ?'); params.push(q.kind); }
  if (q.priority) { where.push('f.priority = ?'); params.push(q.priority); }
  if (q.overdue) { where.push("f.status IN ('open','in_progress') AND f.due_at IS NOT NULL AND substr(f.due_at,1,10) < substr(?,1,10)"); params.push(now); }
  if (q.mine != null) { where.push('f.assigned_to = ?'); params.push(q.mine); }
  const w = where.join(' AND ');
  const countParams = params.slice(1);
  const total = db.prepare(`SELECT COUNT(*) n FROM followups f WHERE ${w}`).get(...countParams).n;
  const data = db.prepare(
    `${SELECT} WHERE ${w} ORDER BY (f.status IN ('done','cancelled')) ASC, (f.due_at IS NULL) ASC, f.due_at ASC, f.id DESC LIMIT ? OFFSET ?`,
  ).all(...params, q.pageSize, (q.page - 1) * q.pageSize);
  return { data, page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) };
}

export function getFollowup(db, scope, followupId) {
  const params = [localDate(), followupId];
  const bw = branchWhere(scope, 'f.branch_id', params);
  const row = db.prepare(`${SELECT} WHERE f.id = ? AND ${bw}`).get(...params);
  if (!row) throw notFound('Follow-up not found');
  return row;
}

export function createFollowup(db, scope, user, customerId, b) {
  const c = getCustomer(db, scope, customerId);
  assertActive(c, 'a follow-up');
  assertAssignee(db, b.assigned_to, c.branch_id);
  const now = nowIso();
  const r = db.prepare(
    `INSERT INTO followups (customer_id, branch_id, kind, title, details, priority, status, due_at, assigned_to, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,'open',?,?,?,?,?)`,
  ).run(customerId, c.branch_id, b.kind ?? 'follow_up', b.title, b.details ?? null, b.priority ?? 'medium', b.due_at ?? null, b.assigned_to ?? null, user.id, now, now);
  return Number(r.lastInsertRowid);
}

export function updateFollowup(db, scope, followupId, patch) {
  const f = getFollowup(db, scope, followupId);
  const m = { ...f, ...patch };
  if ('assigned_to' in patch) assertAssignee(db, patch.assigned_to, f.branch_id);
  const completedAt = m.status === 'done' ? (f.completed_at ?? nowIso()) : null;
  db.prepare(
    `UPDATE followups SET kind=?, title=?, details=?, priority=?, status=?, due_at=?, assigned_to=?, resolution_note=?, completed_at=?, updated_at=? WHERE id=? AND branch_id=?`,
  ).run(m.kind, m.title, m.details ?? null, m.priority, m.status, m.due_at ?? null, m.assigned_to ?? null, m.resolution_note ?? null, completedAt, nowIso(), followupId, f.branch_id);
  return f;
}
