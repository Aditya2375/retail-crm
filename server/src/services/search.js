import { branchWhere } from './scope.js';

const escLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Global search across the three things people actually look for: customers, open
// follow-ups, and products. Everything branch-scoped as usual; small caps per group.
export function searchAll(db, scope, q) {
  const like = `%${escLike(q)}%`;
  const p1 = []; const bw1 = branchWhere(scope, 'c.branch_id', p1);
  const customers = db.prepare(
    `SELECT c.id, c.name, c.email, c.phone, c.city, c.status, b.name AS branch_name
     FROM customers c JOIN branches b ON b.id = c.branch_id
     WHERE ${bw1} AND (c.name LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\')
     ORDER BY c.status = 'active' DESC, c.name COLLATE NOCASE LIMIT 6`,
  ).all(...p1, like, like, like);
  const p2 = []; const bw2 = branchWhere(scope, 'f.branch_id', p2);
  const followups = db.prepare(
    `SELECT f.id, f.title, f.kind, f.status, f.due_at, f.customer_id, c.name AS customer_name
     FROM followups f JOIN customers c ON c.id = f.customer_id AND c.branch_id = f.branch_id
     WHERE ${bw2} AND f.status IN ('open','in_progress') AND (f.title LIKE ? ESCAPE '\\' OR f.details LIKE ? ESCAPE '\\')
     ORDER BY f.due_at IS NULL, f.due_at LIMIT 5`,
  ).all(...p2, like, like);
  const products = db.prepare(
    `SELECT id, sku, name, category, price_cents FROM products
     WHERE status = 'active' AND (name LIKE ? ESCAPE '\\' OR sku LIKE ? ESCAPE '\\') ORDER BY name COLLATE NOCASE LIMIT 5`,
  ).all(like, like);
  return { customers, followups, products };
}
