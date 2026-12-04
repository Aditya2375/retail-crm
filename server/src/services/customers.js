import { AppError, badRequest, conflict, notFound } from '../errors.js';
import { phoneKey, stripJoiners } from '../validation.js';
import { nowIso } from '../db.js';
import { branchWhere } from './scope.js';
import { tierSql } from './loyalty.js';
import { healthSql } from './health.js';
import { tagsOf } from './tags.js';
import { getProduct } from './products.js';

const escLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const TIER = tierSql('p.total');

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
  const HEALTH = healthSql('p.last_at', 'p.cnt', 'c.registered_at');
  const params = [];
  const where = [branchWhere(scope, 'c.branch_id', params, q.branch_id)];
  if (q.status) { where.push('c.status = ?'); params.push(q.status); }
  if (q.city) { where.push('c.city = ? COLLATE NOCASE'); params.push(q.city); }
  if (q.registered_from) { where.push('c.registered_at >= ?'); params.push(q.registered_from); }
  if (q.registered_to) { where.push('c.registered_at < ?'); params.push(q.registered_to); }
  if (q.min_spent != null) { where.push('COALESCE(p.total,0) >= ?'); params.push(Math.round(q.min_spent * 100)); }
  if (q.max_spent != null) { where.push('COALESCE(p.total,0) <= ?'); params.push(Math.round(q.max_spent * 100)); }
  if (q.tier) { where.push(`${TIER} = ?`); params.push(q.tier); }
  if (q.health) { where.push(`${HEALTH} = ?`); params.push(q.health); }
  if (q.tag_id) {
    where.push('EXISTS (SELECT 1 FROM customer_tags ct WHERE ct.customer_id = c.id AND ct.tag_id = ?)');
    params.push(q.tag_id);
  }
  if (q.q) {
    const like = `%${escLike(stripJoiners(q.q))}%`;
    const digits = q.q.replace(/\D/g, '');
    const parts = ["REPLACE(REPLACE(c.name, char(8204), ''), char(8205), '') LIKE ? ESCAPE '\\'", "c.email LIKE ? ESCAPE '\\'", "c.phone LIKE ? ESCAPE '\\'"];
    params.push(like, like, like);
    if (digits.length >= 3) { parts.push("c.phone LIKE ? ESCAPE '\\'"); params.push(`%${digits}%`); }
    where.push(`(${parts.join(' OR ')})`);
  }
  const from = `FROM customers c JOIN branches b ON b.id = c.branch_id LEFT JOIN ${purchaseAgg(scope)} ON p.customer_id = c.id WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...params).n;
  const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
  const rows = db.prepare(
    `SELECT c.*, b.name AS branch_name, b.code AS branch_code,
            COALESCE(p.total,0) AS total_spent_cents, COALESCE(p.cnt,0) AS purchase_count, p.last_at AS last_purchase_at,
            ${TIER} AS tier, ${HEALTH} AS health
     ${from} ORDER BY ${SORTS[q.sort]} ${dir}, c.id ASC LIMIT ? OFFSET ?`,
  ).all(...params, q.pageSize, (q.page - 1) * q.pageSize);
  // Attach tags with ONE extra query for the page, not one per row.
  if (rows.length) {
    const marks = rows.map(() => '?').join(',');
    const tagRows = db.prepare(
      `SELECT ct.customer_id, t.id, t.name, t.color FROM customer_tags ct JOIN tags t ON t.id = ct.tag_id
       WHERE ct.customer_id IN (${marks}) ORDER BY t.name COLLATE NOCASE`,
    ).all(...rows.map((r) => r.id));
    const byCustomer = new Map();
    for (const t of tagRows) {
      if (!byCustomer.has(t.customer_id)) byCustomer.set(t.customer_id, []);
      byCustomer.get(t.customer_id).push({ id: t.id, name: t.name, color: t.color });
    }
    for (const r of rows) r.tags = byCustomer.get(r.id) ?? [];
  }
  for (const r of rows) delete r.phone_key; // internal comparison key, not API data
  return { data: rows, page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) };
}

// Fetch one customer INSIDE the scope. A customer of another branch is indistinguishable
// from one that does not exist (404), so ids cannot be probed.
export function getCustomer(db, scope, customerId) {
  const params = [customerId];
  const bw = branchWhere(scope, 'c.branch_id', params);
  const row = db.prepare(
    `SELECT c.*, b.name AS branch_name, b.code AS branch_code,
            COALESCE(p.total,0) AS total_spent_cents, COALESCE(p.cnt,0) AS purchase_count, p.last_at AS last_purchase_at,
            ${TIER} AS tier, ${healthSql('p.last_at', 'p.cnt', 'c.registered_at')} AS health
     FROM customers c JOIN branches b ON b.id = c.branch_id LEFT JOIN ${purchaseAgg(scope)} ON p.customer_id = c.id
     WHERE c.id = ? AND ${bw}`,
  ).get(...params);
  if (!row) throw notFound('Customer not found');
  delete row.phone_key; // internal comparison key, not API data
  row.tags = tagsOf(db, row.id);
  return row;
}

// Phone numbers are deliberately NOT unique (families share a number), but a duplicate
// inside one branch is almost always a data-entry mistake, so it needs an explicit
// "save anyway" from the user (allow_shared_phone) instead of passing silently.
function assertPhoneFree(db, branchId, phone, allow, excludeId = null) {
  const key = phoneKey(phone);
  if (!key || allow) return;
  const other = db.prepare(
    `SELECT id, name FROM customers WHERE branch_id = ? AND phone_key = ? AND id != COALESCE(?, -1) LIMIT 1`,
  ).get(branchId, key, excludeId);
  if (other) {
    throw new AppError(409, 'PHONE_SHARED', `Another customer in this branch already uses this phone: ${other.name}`,
      { phone: `Already used by ${other.name}. Save anyway only if this is intentional.` });
  }
}

export function createCustomer(db, scope, user, body) {
  const branchId = scope.isAdmin ? body.branch_id : scope.branchId;
  if (!branchId) throw badRequest('branch_id is required');
  const branch = db.prepare('SELECT id, status FROM branches WHERE id = ?').get(branchId);
  if (!branch) throw badRequest('Unknown branch', { branch_id: 'Unknown branch' });
  if (branch.status !== 'active') throw badRequest('Branch is inactive', { branch_id: 'Branch is inactive' });
  if (!body.email && !body.phone) throw badRequest('Provide an email or a phone number', { email: 'Email or phone is required', phone: 'Email or phone is required' });
  assertPhoneFree(db, branchId, body.phone, body.allow_shared_phone);
  const now = nowIso();
  try {
    const r = db.prepare(
      `INSERT INTO customers (branch_id, name, email, phone, phone_key, address, city, notes, status, registered_at, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(branchId, body.name, body.email ?? null, body.phone ?? null, phoneKey(body.phone), body.address ?? null, body.city ?? null, body.notes ?? null,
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
  if (patch.phone !== undefined && phoneKey(patch.phone) !== phoneKey(existing.phone)) {
    assertPhoneFree(db, existing.branch_id, patch.phone, patch.allow_shared_phone, customerId);
  }
  if (patch.registered_at) {
    const first = db.prepare('SELECT MIN(purchased_at) AS m FROM purchases WHERE customer_id = ?').get(customerId).m;
    if (first && patch.registered_at.slice(0, 10) > first.slice(0, 10)) {
      throw badRequest('Registration date cannot be after the first purchase', { registered_at: `Customer already has a purchase on ${first.slice(0, 10)}` });
    }
  }
  try {
    db.prepare(
      `UPDATE customers SET name=?, email=?, phone=?, phone_key=?, address=?, city=?, notes=?, status=?, registered_at=?, updated_at=? WHERE id=? AND branch_id=?`,
    ).run(merged.name, merged.email ?? null, merged.phone ?? null, phoneKey(merged.phone), merged.address ?? null, merged.city ?? null, merged.notes ?? null,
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

  // Line items: prices and names are SNAPSHOTS from the live catalogue, and the server
  // computes the total - the client never sends an amount together with items.
  let amount = b.amount;
  let description = b.description ?? null;
  let items = [];
  if (b.items?.length) {
    items = b.items.map((it) => {
      const p = getProduct(db, it.product_id);
      if (!p || p.status !== 'active') throw badRequest('One or more products are unavailable', { items: 'Unknown or inactive product' });
      return { product_id: p.id, name: p.name, qty: it.qty, unit_price_cents: p.price_cents };
    });
    amount = items.reduce((a, i) => a + i.qty * i.unit_price_cents, 0);
    if (amount <= 0) throw badRequest('The items add up to zero', { items: 'Total is zero' });
    // Same ceiling as a manual amount (10,000,000 rupees in cents), so the items path
    // cannot exceed what the manual path allows.
    if (amount > 1_000_000_000) throw badRequest('The items total is too large', { items: 'Total exceeds the maximum of 10000000.00' });
    if (!description) description = items.map((i) => `${i.qty} × ${i.name}`).join(', ').slice(0, 300);
  }

  return db.transaction(() => {
    const r = db.prepare(
      `INSERT INTO purchases (customer_id, branch_id, amount_cents, description, payment_method, purchased_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
    ).run(customerId, c.branch_id, amount, description, b.payment_method, purchasedAt, user.id, nowIso());
    const pid = Number(r.lastInsertRowid);
    const ins = db.prepare('INSERT INTO purchase_items (purchase_id, branch_id, product_id, name, qty, unit_price_cents) VALUES (?,?,?,?,?,?)');
    for (const i of items) ins.run(pid, c.branch_id, i.product_id, i.name, i.qty, i.unit_price_cents);
    return pid;
  })();
}

// One purchase with its line items, plus the customer and branch context an invoice needs.
export function getPurchase(db, scope, customerId, purchaseId) {
  const c = getCustomer(db, scope, customerId);
  const p = db.prepare(
    `SELECT p.*, u.name AS created_by_name FROM purchases p LEFT JOIN users u ON u.id = p.created_by
     WHERE p.id = ? AND p.customer_id = ? AND p.branch_id = ?`,
  ).get(purchaseId, customerId, c.branch_id);
  if (!p) throw notFound('Purchase not found');
  const items = db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY id').all(purchaseId);
  return {
    ...p,
    items,
    customer: { id: c.id, name: c.name, email: c.email, phone: c.phone, address: c.address, city: c.city },
    branch: { id: c.branch_id, name: c.branch_name, code: c.branch_code },
  };
}

// One merged, newest-first feed of everything that happened with a customer: purchases,
// interactions, and follow-ups. This is the "activity timeline" on the customer page.
export function timeline(db, scope, customerId) {
  const c = getCustomer(db, scope, customerId);
  return db.prepare(
    `SELECT * FROM (
       SELECT 'purchase' AS kind, p.id AS id, p.purchased_at AS at,
              COALESCE(p.description, 'Purchase') AS title, p.amount_cents AS amount_cents, p.payment_method AS sub, u.name AS by
       FROM purchases p LEFT JOIN users u ON u.id = p.created_by WHERE p.customer_id = ? AND p.branch_id = ?
       UNION ALL
       SELECT 'interaction', i.id, i.occurred_at, i.summary, NULL, i.type, u.name
       FROM interactions i LEFT JOIN users u ON u.id = i.created_by WHERE i.customer_id = ? AND i.branch_id = ?
       UNION ALL
       SELECT 'followup', f.id, f.created_at, f.title, NULL, f.kind || ' · ' || replace(f.status, '_', ' '), u.name
       FROM followups f LEFT JOIN users u ON u.id = f.created_by WHERE f.customer_id = ? AND f.branch_id = ?
     ) ORDER BY at DESC, id DESC LIMIT 100`,
  ).all(customerId, c.branch_id, customerId, c.branch_id, customerId, c.branch_id);
}

// ---- bulk actions -----------------------------------------------------------
// Every id is verified INSIDE the caller's scope first: asking about a foreign customer is
// a 404 for the whole call, never a partial success that reveals which ids exist elsewhere.
export function bulkCustomers(db, scope, user, { ids, action, tag_id }) {
  const unique = [...new Set(ids)];
  const marks = unique.map(() => '?').join(',');
  const params = [...unique];
  const bw = branchWhere(scope, 'branch_id', params);
  const found = db.prepare(`SELECT id, branch_id, status FROM customers WHERE id IN (${marks}) AND ${bw}`).all(...params);
  if (found.length !== unique.length) throw notFound('One or more customers were not found');
  const now = nowIso();
  let updated = 0;
  db.transaction(() => {
    if (action === 'activate' || action === 'deactivate') {
      const status = action === 'activate' ? 'active' : 'inactive';
      const st = db.prepare(`UPDATE customers SET status = ?, updated_at = ? WHERE id = ? AND status != ?`);
      for (const c of found) updated += st.run(status, now, c.id, status).changes;
    } else if (action === 'add_tag') {
      const t = db.prepare('SELECT id FROM tags WHERE id = ?').get(tag_id);
      if (!t) throw badRequest('Unknown tag', { tag_id: 'Tag does not exist' });
      const st = db.prepare('INSERT OR IGNORE INTO customer_tags (customer_id, branch_id, tag_id, created_at) VALUES (?,?,?,?)');
      for (const c of found) updated += st.run(c.id, c.branch_id, tag_id, now).changes;
    } else if (action === 'remove_tag') {
      const st = db.prepare('DELETE FROM customer_tags WHERE tag_id = ? AND customer_id = ?');
      for (const c of found) updated += st.run(tag_id, c.id).changes;
    } else if (action === 'winback') {
      // One open "Win-back call" per customer: running it twice never piles up duplicates, and
      // inactive customers (who cannot take new activity) are skipped.
      const open = db.prepare("SELECT 1 FROM followups WHERE customer_id = ? AND title = 'Win-back call' AND status IN ('open','in_progress')");
      const last = db.prepare('SELECT MAX(purchased_at) AS d FROM purchases WHERE customer_id = ?');
      const ins = db.prepare(`INSERT INTO followups (customer_id, branch_id, kind, title, details, priority, status, due_at, assigned_to, created_by, created_at, updated_at)
                              VALUES (?,?,'follow_up','Win-back call',?,'medium','open',?,NULL,?,?,?)`);
      const due = new Date(Date.now() + 2 * 86_400_000).toISOString();
      // Only customers who are really slipping (at risk or lost) get a call; healthy ones are skipped.
      const hs = db.prepare(`SELECT ${healthSql('(SELECT MAX(purchased_at) FROM purchases WHERE customer_id = c.id)', '(SELECT COUNT(*) FROM purchases WHERE customer_id = c.id)', 'c.registered_at')} AS h FROM customers c WHERE c.id = ?`);
      for (const c of found) {
        if (c.status !== 'active' || open.get(c.id)) continue;
        if (!['at_risk', 'lost'].includes(hs.get(c.id).h)) continue;
        const d = last.get(c.id).d;
        const details = d ? `Last purchase was on ${d.slice(0, 10)}. Check in, ask what they need, mention anything new in store.` : 'No purchase yet. Check in and help them with a first order.';
        ins.run(c.id, c.branch_id, details, due, user.id, now, now);
        updated += 1;
      }
    }
  })();
  return { matched: found.length, updated, skipped: found.length - updated };
}

// ---- CSV import -------------------------------------------------------------
// Small RFC-4180-style parser: quoted fields, escaped quotes, commas, CRLF.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  const pushF = () => { row.push(field); field = ''; };
  const pushR = () => { pushF(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') pushF();
    else if (ch === '\n') pushR();
    else if (ch === '\r') { if (text[i + 1] === '\n') i++; pushR(); }
    else field += ch;
  }
  if (field !== '' || row.length) pushR();
  return rows;
}

const IMPORT_COLS = ['name', 'email', 'phone', 'city', 'address', 'notes'];

// Import customer rows (already validated by the route schema) into ONE branch, collecting
// per-row errors instead of aborting the file. Duplicate emails become error rows, and the
// shared-phone guard applies exactly like the single-customer form: importing cannot smuggle
// in a duplicate phone that the UI would make you confirm.
export function importCustomers(db, scope, user, branchId, rows) {
  const branch = db.prepare('SELECT id, status FROM branches WHERE id = ?').get(branchId);
  if (!branch) throw badRequest('Unknown branch', { branch_id: 'Unknown branch' });
  if (branch.status !== 'active') throw badRequest('Branch is inactive', { branch_id: 'Branch is inactive' });
  const results = { created: 0, errors: [] };
  const phoneTaken = db.prepare('SELECT name FROM customers WHERE branch_id = ? AND phone_key = ? LIMIT 1');
  const ins = db.prepare(
    `INSERT INTO customers (branch_id, name, email, phone, phone_key, address, city, notes, status, registered_at, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,'active',?,?,?,?)`,
  );
  rows.forEach((row, i) => {
    try {
      const key = phoneKey(row.phone);
      if (key) {
        const clash = phoneTaken.get(branchId, key);
        if (clash) throw new Error(`Phone already used by ${clash.name} in this branch`);
      }
      const now = nowIso();
      ins.run(branchId, row.name, row.email ?? null, row.phone ?? null, key, row.address ?? null, row.city ?? null, row.notes ?? null,
        row.registered_at ?? now, user.id, now, now);
      results.created++;
    } catch (e) {
      const msg = String(e.message);
      results.errors.push({ row: i + 1, name: row.name, message: msg.includes('UNIQUE') ? 'Duplicate email in this branch' : msg.startsWith('Phone already used') ? msg : 'Could not import this row' });
    }
  });
  return results;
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
  const head = ['id', 'branch', 'name', 'email', 'phone', 'city', 'status', 'registered_at', 'purchases', 'total_spent', 'last_purchase_at', 'health'];
  const lines = [head.join(',')];
  for (const r of rows) {
    lines.push([r.id, r.branch_name, r.name, r.email, [r.phone, 'phone'], r.city, r.status, r.registered_at, r.purchase_count,
      (r.total_spent_cents / 100).toFixed(2), r.last_purchase_at, r.health].map((v) => (Array.isArray(v) ? cell(v[0], v[1]) : cell(v))).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
