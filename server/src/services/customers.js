import { badRequest, conflict, notFound } from '../errors.js';
import { nowIso } from '../db.js';
import { branchWhere } from './scope.js';

const escLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const SORTS = {
  name: 'c.name COLLATE NOCASE',
  registered_at: 'c.registered_at',
  city: 'c.city COLLATE NOCASE',
  total_spent: 'total_spent_cents',
  purchase_count: 'purchase_count',
  last_purchase: 'last_purchase_at',
  status: 'c.status',
};
export const SORT_KEYS = Object.keys(SORTS);

// Per-customer purchase totals. For a manager the aggregation itself is limited to their branch
// (Number() of a DB integer, never user input), so one branch's query never scans the whole chain.
const purchaseAgg = (scope) => `(SELECT customer_id, SUM(amount_cents) AS total, COUNT(*) AS cnt, MAX(purchased_at) AS last_at FROM purchases${scope.branchId != null ? ` WHERE branch_id = ${Number(scope.branchId)}` : ''} GROUP BY customer_id) p`;

export function listCustomers(db, scope, q) {
  const params = [];
  const where = [branchWhere(scope, 'c.branch_id', params, q.branch_id)];
  if (q.status) { where.push('c.status = ?'); params.push(q.status); }
  if (q.city) { where.push('c.city = ? COLLATE NOCASE'); params.push(q.city); }
  if (q.registered_from) { where.push('c.registered_at >= ?'); params.push(q.registered_from); }
  if (q.registered_to) { where.push('c.registered_at < ?'); params.push(q.registered_to); }
  if (q.min_spent != null) { where.push('COALESCE(p.total,0) >= ?'); params.push(Math.round(q.min_spent * 100)); }
  if (q.max_spent != null) { where.push('COALESCE(p.total,0) <= ?'); params.push(Math.round(q.max_spent * 100)); }
  if (q.q) {
    const like = `%${escLike(q.q)}%`;
    const digits = q.q.replace(/\D/g, '');
    const parts = ["c.name LIKE ? ESCAPE '\\'", "c.email LIKE ? ESCAPE '\\'", "c.phone LIKE ? ESCAPE '\\'"];
    params.push(like, like, like);
    if (digits.length >= 3) { parts.push("c.phone LIKE ? ESCAPE '\\'"); params.push(`%${digits}%`); }
    where.push(`(${parts.join(' OR ')})`);
  }
  const from = `FROM customers c JOIN branches b ON b.id = c.branch_id LEFT JOIN ${purchaseAgg(scope)} ON p.customer_id = c.id WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...params).n;
  const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
  const rows = db.prepare(
    `SELECT c.*, b.name AS branch_name, b.code AS branch_code,
            COALESCE(p.total,0) AS total_spent_cents, COALESCE(p.cnt,0) AS purchase_count, p.last_at AS last_purchase_at
     ${from} ORDER BY ${SORTS[q.sort]} ${dir}, c.id ASC LIMIT ? OFFSET ?`,
  ).all(...params, q.pageSize, (q.page - 1) * q.pageSize);
  return { data: rows, page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) };
}

// Fetch one customer INSIDE the scope. A customer of another branch is indistinguishable
// from one that does not exist (404), so ids cannot be probed.
export function getCustomer(db, scope, customerId) {
  const params = [customerId];
  const bw = branchWhere(scope, 'c.branch_id', params);
  const row = db.prepare(
    `SELECT c.*, b.name AS branch_name, b.code AS branch_code,
            COALESCE(p.total,0) AS total_spent_cents, COALESCE(p.cnt,0) AS purchase_count, p.last_at AS last_purchase_at
     FROM customers c JOIN branches b ON b.id = c.branch_id LEFT JOIN ${purchaseAgg(scope)} ON p.customer_id = c.id
     WHERE c.id = ? AND ${bw}`,
  ).get(...params);
  if (!row) throw notFound('Customer not found');
  return row;
}

export function createCustomer(db, scope, user, body) {
  const branchId = scope.isAdmin ? body.branch_id : scope.branchId;
  if (!branchId) throw badRequest('branch_id is required');
  const branch = db.prepare('SELECT id, status FROM branches WHERE id = ?').get(branchId);
  if (!branch) throw badRequest('Unknown branch', { branch_id: 'Unknown branch' });
  if (branch.status !== 'active') throw badRequest('Branch is inactive', { branch_id: 'Branch is inactive' });
  if (!body.email && !body.phone) throw badRequest('Provide an email or a phone number', { email: 'Email or phone is required', phone: 'Email or phone is required' });
  const now = nowIso();
  try {
    const r = db.prepare(
      `INSERT INTO customers (branch_id, name, email, phone, address, city, notes, status, registered_at, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(branchId, body.name, body.email ?? null, body.phone ?? null, body.address ?? null, body.city ?? null, body.notes ?? null,
      body.status ?? 'active', body.registered_at ?? now, user.id, now, now);
    return Number(r.lastInsertRowid);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw conflict('A customer with this email already exists in this branch');
    throw e;
  }
}

export function updateCustomer(db, scope, customerId, patch) {
  const existing = getCustomer(db, scope, customerId);
  const merged = { ...existing, ...patch };
  if (!merged.email && !merged.phone) throw badRequest('A customer needs an email or a phone number', { email: 'Email or phone is required' });
  if (patch.registered_at) {
    const first = db.prepare('SELECT MIN(purchased_at) AS m FROM purchases WHERE customer_id = ?').get(customerId).m;
    if (first && patch.registered_at.slice(0, 10) > first.slice(0, 10)) {
      throw badRequest('Registration date cannot be after the first purchase', { registered_at: `Customer already has a purchase on ${first.slice(0, 10)}` });
    }
  }
  try {
    db.prepare(
      `UPDATE customers SET name=?, email=?, phone=?, address=?, city=?, notes=?, status=?, registered_at=?, updated_at=? WHERE id=? AND branch_id=?`,
    ).run(merged.name, merged.email ?? null, merged.phone ?? null, merged.address ?? null, merged.city ?? null, merged.notes ?? null,
      merged.status, merged.registered_at, nowIso(), customerId, existing.branch_id);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw conflict('A customer with this email already exists in this branch');
    throw e;
  }
  return existing;
}

// Rule: an INACTIVE customer is read-only for new records (purchases, interactions, follow-ups).
// Reactivate first. Existing follow-ups can still be closed or edited.
export function assertActive(customer, what) {
  if (customer.status !== 'active') throw badRequest(`This customer is inactive. Reactivate them before adding ${what}.`);
}

// ---- child records ---------------------------------------------------------
// Each child insert copies branch_id from the customer that was just looked up inside the
// scope. The client never supplies it; the composite FK in the schema double-checks it.
export function listPurchases(db, scope, customerId, { page, pageSize }) {
  const c = getCustomer(db, scope, customerId);
  const total = db.prepare('SELECT COUNT(*) n FROM purchases WHERE customer_id = ? AND branch_id = ?').get(customerId, c.branch_id).n;
  const data = db.prepare(
    `SELECT p.*, u.name AS created_by_name FROM purchases p LEFT JOIN users u ON u.id = p.created_by
     WHERE p.customer_id = ? AND p.branch_id = ? ORDER BY p.purchased_at DESC, p.id DESC LIMIT ? OFFSET ?`,
  ).all(customerId, c.branch_id, pageSize, (page - 1) * pageSize);
  return { data, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
export function addPurchase(db, scope, user, customerId, b) {
  const c = getCustomer(db, scope, customerId);
  assertActive(c, 'a purchase');
  const purchasedAt = b.purchased_at ?? nowIso();
  // A date-only purchase (stored as midnight UTC) is compared by day; a purchase with a real
  // time must not be earlier than the registration moment itself.
  const dateOnly = purchasedAt.endsWith('T00:00:00.000Z');
  const tooEarly = dateOnly ? purchasedAt.slice(0, 10) < c.registered_at.slice(0, 10) : purchasedAt < c.registered_at;
  if (tooEarly) throw badRequest('Purchase date cannot be before the customer registered', { purchased_at: 'Before registration date' });
  const r = db.prepare(
    `INSERT INTO purchases (customer_id, branch_id, amount_cents, description, payment_method, purchased_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
  ).run(customerId, c.branch_id, b.amount, b.description ?? null, b.payment_method, purchasedAt, user.id, nowIso());
  return Number(r.lastInsertRowid);
}

export function listInteractions(db, scope, customerId, { page, pageSize }) {
  const c = getCustomer(db, scope, customerId);
  const total = db.prepare('SELECT COUNT(*) n FROM interactions WHERE customer_id = ? AND branch_id = ?').get(customerId, c.branch_id).n;
  const data = db.prepare(
    `SELECT i.*, u.name AS created_by_name FROM interactions i LEFT JOIN users u ON u.id = i.created_by
     WHERE i.customer_id = ? AND i.branch_id = ? ORDER BY i.occurred_at DESC, i.id DESC LIMIT ? OFFSET ?`,
  ).all(customerId, c.branch_id, pageSize, (page - 1) * pageSize);
  return { data, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
export function addInteraction(db, scope, user, customerId, b) {
  const c = getCustomer(db, scope, customerId);
  assertActive(c, 'an interaction');
  const r = db.prepare(
    `INSERT INTO interactions (customer_id, branch_id, type, summary, occurred_at, created_by, created_at) VALUES (?,?,?,?,?,?,?)`,
  ).run(customerId, c.branch_id, b.type, b.summary, b.occurred_at ?? nowIso(), user.id, nowIso());
  return Number(r.lastInsertRowid);
}

export function customersToCsv(rows) {
  // Cells beginning with = + - @ tab or CR are prefixed with ' so Excel never runs them as formulas.
  const cell = (v, kind = 'text') => {
    let s = v == null ? '' : String(v);
    // Plain phone numbers and numbers are safe; every other text cell is guarded.
    const safeNumber = kind === 'phone' && /^\+?\d{7,15}$/.test(s);
    if (!safeNumber && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['id', 'branch', 'name', 'email', 'phone', 'city', 'status', 'registered_at', 'purchases', 'total_spent', 'last_purchase_at'];
  const lines = [head.join(',')];
  for (const r of rows) {
    lines.push([r.id, r.branch_name, r.name, r.email, [r.phone, 'phone'], r.city, r.status, r.registered_at, r.purchase_count,
      (r.total_spent_cents / 100).toFixed(2), r.last_purchase_at].map((v) => (Array.isArray(v) ? cell(v[0], v[1]) : cell(v))).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
