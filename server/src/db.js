import Database from 'better-sqlite3';
import { phoneKey } from './validation.js';
import fs from 'node:fs';
import path from 'node:path';

// Branch isolation is enforced twice: in every query (scope filters) and in the
// schema itself. Child rows (purchases, interactions, follow-ups) carry the
// branch_id AND a composite foreign key (customer_id, branch_id) -> customers(id, branch_id),
// so the database refuses a child row whose branch differs from its customer's branch.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS branches (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(code) BETWEEN 2 AND 12),
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 2 AND 120),
  address     TEXT,
  city        TEXT NOT NULL,
  phone       TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY,
  name                 TEXT NOT NULL,
  email                TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL CHECK (role IN ('admin','manager')),
  branch_id            INTEGER REFERENCES branches(id),
  active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0,1)),
  last_login_at        TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  CHECK (role = 'manager' OR branch_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_users_branch ON users(branch_id);

-- Lockout is per (email + client IP), so a stranger guessing an admin's password can lock out
-- only their own IP, never the real admin signing in from somewhere else.
CREATE TABLE IF NOT EXISTS login_attempts (
  email        TEXT NOT NULL COLLATE NOCASE,
  ip           TEXT NOT NULL,
  fails        INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (email, ip)
);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,               -- sha256 of the cookie token, never the token itself
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY,
  branch_id     INTEGER NOT NULL REFERENCES branches(id),
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  email         TEXT COLLATE NOCASE,
  phone         TEXT,
  phone_key     TEXT,
  address       TEXT,
  city          TEXT,
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  registered_at TEXT NOT NULL,
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL),
  UNIQUE (id, branch_id),
  UNIQUE (branch_id, email)
);
CREATE INDEX IF NOT EXISTS idx_customers_branch_reg ON customers(branch_id, registered_at);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS purchases (
  id             INTEGER PRIMARY KEY,
  customer_id    INTEGER NOT NULL,
  branch_id      INTEGER NOT NULL,
  amount_cents   INTEGER NOT NULL CHECK (amount_cents > 0),
  description    TEXT,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','card','upi','other')),
  purchased_at   TEXT NOT NULL,
  created_by     INTEGER REFERENCES users(id),
  created_at     TEXT NOT NULL,
  FOREIGN KEY (customer_id, branch_id) REFERENCES customers(id, branch_id)
);
CREATE INDEX IF NOT EXISTS idx_purchases_branch_date ON purchases(branch_id, purchased_at);
CREATE INDEX IF NOT EXISTS idx_purchases_customer ON purchases(customer_id, purchased_at);

CREATE TABLE IF NOT EXISTS interactions (
  id          INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  branch_id   INTEGER NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('call','email','visit','message','complaint','note')),
  summary     TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 2000),
  occurred_at TEXT NOT NULL,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL,
  FOREIGN KEY (customer_id, branch_id) REFERENCES customers(id, branch_id)
);
CREATE INDEX IF NOT EXISTS idx_interactions_customer ON interactions(customer_id, occurred_at);

CREATE TABLE IF NOT EXISTS followups (
  id              INTEGER PRIMARY KEY,
  customer_id     INTEGER NOT NULL,
  branch_id       INTEGER NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'follow_up' CHECK (kind IN ('follow_up','inquiry')),
  title           TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  details         TEXT,
  priority        TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done','cancelled')),
  due_at          TEXT,
  assigned_to     INTEGER REFERENCES users(id),
  resolution_note TEXT,
  completed_at    TEXT,
  created_by      INTEGER REFERENCES users(id),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  FOREIGN KEY (customer_id, branch_id) REFERENCES customers(id, branch_id)
);
CREATE INDEX IF NOT EXISTS idx_followups_branch_status ON followups(branch_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_followups_customer ON followups(customer_id);

-- Chain-wide product catalogue ("inventory-light": products + prices, no stock counts).
-- Admins manage it; both roles read active products for the purchase form.
CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY,
  sku         TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(sku) BETWEEN 2 AND 40),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  category    TEXT,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- Line items of a purchase. name/price are SNAPSHOTS: editing the catalogue later never
-- rewrites the history of what was actually sold. A purchase can exist without items
-- (manual amount only), but when items exist their sum always equals purchases.amount_cents.
CREATE TABLE IF NOT EXISTS purchase_items (
  id               INTEGER PRIMARY KEY,
  purchase_id      INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  branch_id        INTEGER NOT NULL,
  product_id       INTEGER REFERENCES products(id),
  name             TEXT NOT NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0)
);
CREATE INDEX IF NOT EXISTS idx_pitems_purchase ON purchase_items(purchase_id);
CREATE INDEX IF NOT EXISTS idx_pitems_branch ON purchase_items(branch_id, product_id);

-- Global tag vocabulary for segmenting customers. Any signed-in user can create a tag;
-- only admins rename or delete. Assignments respect branch isolation via the composite FK.
CREATE TABLE IF NOT EXISTS tags (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 40),
  color      TEXT NOT NULL DEFAULT 'slate',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customer_tags (
  customer_id INTEGER NOT NULL,
  branch_id   INTEGER NOT NULL,
  tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (customer_id, tag_id),
  FOREIGN KEY (customer_id, branch_id) REFERENCES customers(id, branch_id)
);
CREATE INDEX IF NOT EXISTS idx_ct_tag ON customer_tags(tag_id);

-- Monthly revenue target per branch (month is 'YYYY-MM' in the business timezone).
CREATE TABLE IF NOT EXISTS branch_targets (
  branch_id    INTEGER NOT NULL REFERENCES branches(id),
  month        TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  target_cents INTEGER NOT NULL CHECK (target_cents >= 0),
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (branch_id, month)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY,
  at         TEXT NOT NULL,
  user_id    INTEGER,
  user_email TEXT,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INTEGER,
  detail     TEXT,
  ip         TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  // Migrations for databases created before a column existed.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('tags') WHERE name = 'created_by'").get()) {
    db.exec('ALTER TABLE tags ADD COLUMN created_by INTEGER REFERENCES users(id)');
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('customers') WHERE name = 'phone_key'").get()) {
    db.exec('ALTER TABLE customers ADD COLUMN phone_key TEXT');
  }
  // Backfill the phone comparison key (see phoneKey in validation.js).
  const missingKey = db.prepare('SELECT id, phone FROM customers WHERE phone IS NOT NULL AND phone_key IS NULL').all();
  if (missingKey.length) {
    const setKey = db.prepare('UPDATE customers SET phone_key = ? WHERE id = ?');
    for (const row of missingKey) setKey.run(phoneKey(row.phone), row.id);
  }
  return db;
}

export const nowIso = () => new Date().toISOString();
