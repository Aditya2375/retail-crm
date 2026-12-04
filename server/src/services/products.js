import { conflict, notFound } from '../errors.js';
import { nowIso } from '../db.js';
import { stripJoiners } from '../validation.js';

const escLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// The catalogue is chain-wide. Managers only ever see ACTIVE products (they sell from it);
// admins see everything and can filter by status.
export function listProducts(db, { q, status, includeInactive = false } = {}) {
  const where = []; const params = [];
  if (!includeInactive) where.push("status = 'active'");
  else if (status) { where.push('status = ?'); params.push(status); }
  if (q) {
    const like = `%${escLike(stripJoiners(q))}%`;
    where.push("(REPLACE(REPLACE(name, char(8204), ''), char(8205), '') LIKE ? ESCAPE '\\' OR sku LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')");
    params.push(like, like, like);
  }
  return db.prepare(`SELECT * FROM products ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY name COLLATE NOCASE LIMIT 500`).all(...params);
}

export const getProduct = (db, id) => db.prepare('SELECT * FROM products WHERE id = ?').get(id);

export function createProduct(db, b) {
  const now = nowIso();
  try {
    const r = db.prepare('INSERT INTO products (sku, name, category, price_cents, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(b.sku, b.name, b.category ?? null, b.price, 'active', now, now);
    return Number(r.lastInsertRowid);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw conflict('A product with this SKU already exists', { sku: 'SKU already exists' });
    throw e;
  }
}

export function updateProduct(db, id, patch) {
  const p = getProduct(db, id);
  if (!p) throw notFound('Product not found');
  // The API field is `price` (rupees); the column is `price_cents`. Map explicitly, and let
  // an explicit null clear optional fields (?? would treat null as "not sent").
  const m = {
    sku: patch.sku ?? p.sku,
    name: patch.name ?? p.name,
    category: patch.category !== undefined ? patch.category : p.category,
    price_cents: patch.price !== undefined ? patch.price : p.price_cents,
    status: patch.status ?? p.status,
  };
  try {
    db.prepare('UPDATE products SET sku=?, name=?, category=?, price_cents=?, status=?, updated_at=? WHERE id=?')
      .run(m.sku, m.name, m.category ?? null, m.price_cents, m.status, nowIso(), id);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw conflict('A product with this SKU already exists', { sku: 'SKU already exists' });
    throw e;
  }
  return getProduct(db, id);
}
