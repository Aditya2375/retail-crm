import { badRequest, conflict, notFound } from '../errors.js';
import { nowIso } from '../db.js';
import { branchWhere } from './scope.js';

export const TAG_COLORS = ['slate', 'red', 'amber', 'green', 'teal', 'blue', 'violet', 'pink'];

// Tags are a chain-wide vocabulary. Usage counts respect the caller's scope, so a manager
// sees how many of THEIR customers carry a tag, never the chain-wide count.
export function listTags(db, scope) {
  const params = [];
  const bw = branchWhere(scope, 'ct.branch_id', params);
  return db.prepare(
    `SELECT t.id, t.name, t.color, COALESCE(u.customers,0) AS customers
     FROM tags t LEFT JOIN (SELECT tag_id, COUNT(*) AS customers FROM customer_tags ct WHERE ${bw} GROUP BY tag_id) u ON u.tag_id = t.id
     ORDER BY t.name COLLATE NOCASE`,
  ).all(...params);
}

// Creating an existing tag name returns the existing row (upsert-by-name), which keeps
// imports and quick-add flows idempotent.
// The vocabulary is chain-wide and shared. A chain-wide cap would let one manager fill it and
// lock everyone else (including admins) out, so the cap is per creator and admins are exempt.
const TAG_LIMIT_PER_USER = 50;

export function createTag(db, { name, color }, user = null) {
  const existing = db.prepare('SELECT * FROM tags WHERE name = ?').get(name);
  if (existing) return { tag: existing, created: false };
  if (user && user.role !== 'admin') {
    const mine = db.prepare('SELECT COUNT(*) n FROM tags WHERE created_by = ?').get(user.id).n;
    if (mine >= TAG_LIMIT_PER_USER) {
      throw badRequest(`You have reached the tag limit (${TAG_LIMIT_PER_USER}). Ask an admin to delete unused tags.`);
    }
  }
  const r = db.prepare('INSERT INTO tags (name, color, created_by, created_at) VALUES (?,?,?,?)').run(name, color ?? 'slate', user?.id ?? null, nowIso());
  return { tag: db.prepare('SELECT * FROM tags WHERE id = ?').get(Number(r.lastInsertRowid)), created: true };
}

export function updateTag(db, id, patch) {
  const t = db.prepare('SELECT * FROM tags WHERE id = ?').get(id);
  if (!t) throw notFound('Tag not found');
  const m = { ...t, ...patch };
  try {
    db.prepare('UPDATE tags SET name=?, color=? WHERE id=?').run(m.name, m.color, id);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw conflict('A tag with this name already exists', { name: 'Tag name already exists' });
    throw e;
  }
  return db.prepare('SELECT * FROM tags WHERE id = ?').get(id);
}

export function deleteTag(db, id) {
  const t = db.prepare('SELECT * FROM tags WHERE id = ?').get(id);
  if (!t) throw notFound('Tag not found');
  db.prepare('DELETE FROM tags WHERE id = ?').run(id); // assignments cascade
}

export const tagsOf = (db, customerId) =>
  db.prepare('SELECT t.id, t.name, t.color FROM customer_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.customer_id = ? ORDER BY t.name COLLATE NOCASE').all(customerId);

// Replace the tag set of a customer that was ALREADY looked up inside the caller's scope.
export function setCustomerTags(db, customer, tagIds) {
  const ids = [...new Set(tagIds)];
  if (ids.length > 25) throw badRequest('At most 25 tags per customer', { tag_ids: 'At most 25 tags' });
  if (ids.length) {
    const found = db.prepare(`SELECT id FROM tags WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    if (found.length !== ids.length) throw badRequest('Unknown tag', { tag_ids: 'One or more tags do not exist' });
  }
  db.transaction(() => {
    db.prepare('DELETE FROM customer_tags WHERE customer_id = ?').run(customer.id);
    const ins = db.prepare('INSERT INTO customer_tags (customer_id, branch_id, tag_id, created_at) VALUES (?,?,?,?)');
    for (const t of ids) ins.run(customer.id, customer.branch_id, t, nowIso());
  })();
  return tagsOf(db, customer.id);
}
