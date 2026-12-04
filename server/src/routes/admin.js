import { Router } from 'express';
import { z } from 'zod';
import { badRequest, conflict, notFound } from '../errors.js';
import { nowIso } from '../db.js';
import { generatePassword, hashPassword } from '../security.js';
import * as v from '../validation.js';
import { audit } from '../audit.js';
import * as products from '../services/products.js';
import * as tags from '../services/tags.js';
import * as targets from '../services/targets.js';

const branchBase = {
  // zero-width characters stripped before trim/case, then the usual shape check
code: z.string().transform((s) => s.replace(/[\u200B-\u200F\u00AD\uFEFF]/g, '').trim().toUpperCase()).pipe(z.string().regex(/^[A-Z0-9-]{2,12}$/, '2-12 letters, digits or dashes')),
  name: v.singleText(2, 120),
  address: v.optText(300),
  city: v.singleText(1, 80),
  phone: v.optPhone,
  status: z.enum(['active', 'inactive']).default('active'),
};
const createBranch = z.strictObject(branchBase);
const patchBranch = v.nonEmptyPatch(z.strictObject({ ...branchBase, status: z.enum(['active', 'inactive']) }));

const createManager = z.strictObject({
  name: v.singleText(2, 100),
  email: v.email,
  branch_id: z.preprocess((x) => (x === '' ? null : x), v.id.nullable().optional()),
  password: v.password.optional(),
});
const patchManager = v.nonEmptyPatch(z.strictObject({
  name: v.singleText(2, 100),
  email: v.email,
  branch_id: z.preprocess((x) => (x === '' ? null : x), v.id.nullable()),
  active: z.boolean(),
}));

export function adminCoreRouter(db, config) {
  const r = Router();

  // ---------------- branches ----------------
  const branchSelect = `SELECT b.*,
    (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.role='manager') AS manager_count,
    (SELECT COUNT(*) FROM customers c WHERE c.branch_id = b.id) AS customer_count FROM branches b`;

  r.get('/branches', (_req, res) => res.json({ data: db.prepare(`${branchSelect} ORDER BY b.name`).all() }));

  r.get('/branches/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    const b = db.prepare(`${branchSelect} WHERE b.id = ?`).get(id);
    if (!b) throw notFound('Branch not found');
    const managers = db.prepare("SELECT id, name, email, active FROM users WHERE branch_id = ? AND role='manager' ORDER BY name").all(id);
    res.json({ ...b, managers });
  });

  r.post('/branches', (req, res) => {
    const b = v.parse(createBranch, req.body);
    const now = nowIso();
    try {
      const info = db.prepare('INSERT INTO branches (code,name,address,city,phone,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(b.code, b.name, b.address ?? null, b.city, b.phone ?? null, b.status, now, now);
      const id = Number(info.lastInsertRowid);
      audit(db, req, 'branch.created', 'branch', id, { code: b.code });
      res.status(201).json(db.prepare(`${branchSelect} WHERE b.id = ?`).get(id));
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw conflict('A branch with this code or name already exists');
      throw e;
    }
  });

  r.patch('/branches/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    const patch = v.parse(patchBranch, req.body);
    const cur = db.prepare('SELECT * FROM branches WHERE id = ?').get(id);
    if (!cur) throw notFound('Branch not found');
    const m = { ...cur, ...patch };
    try {
      db.prepare('UPDATE branches SET code=?, name=?, address=?, city=?, phone=?, status=?, updated_at=? WHERE id=?')
        .run(m.code, m.name, m.address ?? null, m.city, m.phone ?? null, m.status, nowIso(), id);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw conflict('A branch with this code or name already exists');
      throw e;
    }
    audit(db, req, 'branch.updated', 'branch', id, { fields: Object.keys(patch) });
    res.json(db.prepare(`${branchSelect} WHERE b.id = ?`).get(id));
  });

  // ---------------- managers ----------------
  const managerSelect = `SELECT u.id, u.name, u.email, u.role, u.branch_id, u.active, u.must_change_password, u.last_login_at, u.created_at,
    b.name AS branch_name FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE u.role = 'manager'`;

  function assertAssignableBranch(branchId) {
    if (branchId == null) return;
    const b = db.prepare('SELECT status FROM branches WHERE id = ?').get(branchId);
    if (!b) throw badRequest('Unknown branch', { branch_id: 'Unknown branch' });
    if (b.status !== 'active') throw badRequest('Cannot assign a manager to an inactive branch', { branch_id: 'Branch is inactive' });
  }

  r.get('/managers', (req, res) => {
    const q = v.parse(z.object({ branch_id: v.id.optional(), active: z.enum(['true', 'false']).optional() }), req.query);
    const where = []; const params = [];
    if (q.branch_id) { where.push('u.branch_id = ?'); params.push(q.branch_id); }
    if (q.active) { where.push('u.active = ?'); params.push(q.active === 'true' ? 1 : 0); }
    res.json({ data: db.prepare(`${managerSelect} ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY u.name`).all(...params) });
  });

  r.post('/managers', async (req, res) => {
    const b = v.parse(createManager, req.body);
    assertAssignableBranch(b.branch_id ?? null);
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(b.email)) throw conflict('A user with this email already exists');
    const temp = b.password ?? generatePassword();
    const hash = await hashPassword(temp, config.scryptN);
    const now = nowIso();
    const info = db.prepare(
      "INSERT INTO users (name,email,password_hash,role,branch_id,active,must_change_password,created_at,updated_at) VALUES (?,?,?,'manager',?,1,1,?,?)",
    ).run(b.name, b.email, hash, b.branch_id ?? null, now, now);
    const id = Number(info.lastInsertRowid);
    audit(db, req, 'manager.created', 'user', id, { branch_id: b.branch_id ?? null });
    // The temporary password is shown ONCE here and never stored in readable form.
    res.status(201).json({ ...db.prepare(`${managerSelect} AND u.id = ?`).get(id), temporary_password: temp });
  });

  r.get('/managers/:id', (req, res) => {
    const m = db.prepare(`${managerSelect} AND u.id = ?`).get(v.idParam(req.params.id));
    if (!m) throw notFound('Manager not found');
    res.json(m);
  });

  r.patch('/managers/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    const patch = v.parse(patchManager, req.body);
    const cur = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'manager'").get(id);
    if (!cur) throw notFound('Manager not found');
    if ('branch_id' in patch && patch.branch_id !== cur.branch_id) assertAssignableBranch(patch.branch_id);
    if (patch.email && patch.email !== cur.email.toLowerCase() && db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(patch.email, id)) throw conflict('A user with this email already exists');
    const m = { ...cur, ...patch, active: 'active' in patch ? (patch.active ? 1 : 0) : cur.active };
    db.transaction(() => {
      db.prepare('UPDATE users SET name=?, email=?, branch_id=?, active=?, updated_at=? WHERE id=?').run(m.name, m.email, m.branch_id ?? null, m.active, nowIso(), id);
      // Deactivation / branch change / email change: kill live sessions so it is immediate.
      if (!m.active || m.branch_id !== cur.branch_id || m.email !== cur.email) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      // Open work must not stay assigned to someone who left the branch or was deactivated.
      if (!m.active || m.branch_id !== cur.branch_id) {
        db.prepare("UPDATE followups SET assigned_to = NULL, updated_at = ? WHERE assigned_to = ? AND status IN ('open','in_progress')").run(nowIso(), id);
      }
    })();
    audit(db, req, 'manager.updated', 'user', id, { fields: Object.keys(patch), from_branch: cur.branch_id, to_branch: m.branch_id ?? null });
    res.json(db.prepare(`${managerSelect} AND u.id = ?`).get(id));
  });

  r.post('/managers/:id/reset-password', async (req, res) => {
    const id = v.idParam(req.params.id);
    const cur = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'manager'").get(id);
    if (!cur) throw notFound('Manager not found');
    const temp = generatePassword();
    const hash = await hashPassword(temp, config.scryptN);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash=?, must_change_password=1, updated_at=? WHERE id=?').run(hash, nowIso(), id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM login_attempts WHERE email = ? OR email = ?').run(db.prepare('SELECT email FROM users WHERE id = ?').get(id).email, `pwchange:${id}`);
    })();
    audit(db, req, 'manager.password_reset', 'user', id);
    res.json({ temporary_password: temp });
  });

  // ---------------- products (chain-wide catalogue) ----------------
  const productBase = {
    sku: v.singleText(2, 40).pipe(z.string().regex(/^[A-Za-z0-9-]{2,40}$/, '2-40 letters, digits or dashes')),
    name: v.singleText(1, 120),
    category: v.optSingle(60),
    price: v.amount, // a catalogue product must cost something (0.01 minimum), unlike a target which may be 0
  };
  r.post('/products', (req, res) => {
    const id = products.createProduct(db, v.parse(z.strictObject(productBase), req.body));
    audit(db, req, 'product.created', 'product', id);
    res.status(201).json(products.getProduct(db, id));
  });
  r.patch('/products/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    const patch = v.parse(v.nonEmptyPatch(z.strictObject({ ...productBase, status: z.enum(['active', 'inactive']) })), req.body);
    const p = products.updateProduct(db, id, patch);
    audit(db, req, 'product.updated', 'product', id, { fields: Object.keys(patch) });
    res.json(p);
  });

  // ---------------- tags (vocabulary admin) ----------------
  r.patch('/tags/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    const patch = v.parse(v.nonEmptyPatch(z.strictObject({ name: v.singleText(1, 40), color: v.tagColor })), req.body);
    const t = tags.updateTag(db, id, patch);
    audit(db, req, 'tag.updated', 'tag', id, { fields: Object.keys(patch) });
    res.json(t);
  });
  r.delete('/tags/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    tags.deleteTag(db, id);
    audit(db, req, 'tag.deleted', 'tag', id);
    res.json({ ok: true });
  });

  // ---------------- branch targets ----------------
  r.put('/branches/:id/target', (req, res) => {
    const id = v.idParam(req.params.id);
    const b = v.parse(z.strictObject({ month: v.month, target: v.price }), req.body);
    const t = targets.setTarget(db, req.user, id, b.month, b.target);
    audit(db, req, 'target.updated', 'branch', id, { month: b.month, target_cents: b.target });
    res.json(t);
  });
  r.get('/targets', (req, res) => {
    const q = v.parse(z.object({ month: v.month.optional() }).strip(), req.query);
    res.json({ data: targets.listTargets(db, q.month) });
  });

  r.get('/audit', (req, res) => {
    const q = v.parse(z.object({ ...v.pagination }), req.query);
    const total = db.prepare('SELECT COUNT(*) n FROM audit_log').get().n;
    const data = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?').all(q.pageSize, (q.page - 1) * q.pageSize);
    res.json({ data, page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) });
  });

  return r;
}
