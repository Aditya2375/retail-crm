// DEMO DATA ONLY. Creates 5 branches, 1 admin, 5 managers, ~360 customers with purchases,
// interactions and follow-ups, using a fixed random seed so every run looks the same.
import { defaultConfig } from './config.js';
import { nowIso, openDb } from './db.js';
import { hashPassword } from './security.js';
import { phoneKey } from './validation.js';
import { localDate } from './services/tz.js';

if (import.meta.url === `file://${process.argv[1]}` && defaultConfig.env === 'production' && process.env.ALLOW_SEED !== 'true') {
  console.error('Refusing to seed demo data in production (set ALLOW_SEED=true to override).');
  process.exit(1);
}

export const DEMO = {
  admin: { email: 'admin@retailchain.test', password: 'Admin#Demo2026' },
  managerPassword: 'Manager#Demo2026',
};

export async function seed(db, N = defaultConfig.scryptN) {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) throw new Error('Database is not empty. Delete data/crm.db first.');
  let s = 20261204;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const DAY = 86_400_000, now = Date.now();
  const at = (daysAgo) => new Date(now - daysAgo * DAY - int(0, 80_000) * 1000).toISOString();

  const branches = [
    ['BLR-01', 'Indiranagar Flagship', 'Bengaluru', 1.0], ['BLR-02', 'Koramangala Store', 'Bengaluru', 0.8],
    ['DEL-01', 'Connaught Place Store', 'Delhi', 0.9], ['MUM-01', 'Bandra Store', 'Mumbai', 1.1], ['HYD-01', 'Banjara Hills Store', 'Hyderabad', 0.6],
  ];
  const created = nowIso();
  const bi = db.prepare('INSERT INTO branches (code,name,address,city,phone,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
  const ids = branches.map(([code, name, city]) => Number(bi.run(code, name, `${int(1, 200)} Main Road`, city, `+9180${int(10000000, 99999999)}`, 'active', created, created).lastInsertRowid));

  const ui = db.prepare('INSERT INTO users (name,email,password_hash,role,branch_id,active,must_change_password,created_at,updated_at) VALUES (?,?,?,?,?,1,0,?,?)');
  ui.run('Chain Admin', DEMO.admin.email, await hashPassword(DEMO.admin.password, N), 'admin', null, created, created);
  const mh = await hashPassword(DEMO.managerPassword, N);
  const mgrNames = ['Anita Rao', 'Rohit Menon', 'Priya Sharma', 'Kabir Shah', 'Neha Reddy'];
  const mgrIds = ids.map((bid, i) => Number(ui.run(mgrNames[i], `manager${i + 1}@retailchain.test`, mh, 'manager', bid, created, created).lastInsertRowid));

  const first = ['Aarav', 'Vivaan', 'Diya', 'Ishaan', 'Anaya', 'Kavya', 'Rahul', 'Sneha', 'Arjun', 'Meera', 'Karan', 'Pooja', 'Dev', 'Tara', 'Nikhil', 'Isha', 'Varun', 'Ritu', 'Sahil', 'Zoya'];
  const last = ['Sharma', 'Verma', 'Iyer', 'Nair', 'Gupta', 'Patel', 'Khan', 'Reddy', 'Das', 'Mehta', 'Joshi', 'Bose', 'Kapoor', 'Menon', 'Singh'];

  // ---- product catalogue ----
  const catalogue = [
    ['APP-KUR-001', 'Cotton Kurta Set', 'Apparel', 189900], ['APP-KUR-002', 'Silk Kurta Set', 'Apparel', 349900],
    ['APP-DNM-001', 'Denim Jacket', 'Apparel', 279900], ['APP-SHT-001', 'Formal Shirt', 'Apparel', 149900],
    ['APP-SNK-001', 'Running Shoes', 'Footwear', 329900], ['APP-SNK-002', 'Canvas Sneakers', 'Footwear', 199900],
    ['ACC-WCH-001', 'Analog Watch', 'Accessories', 499900], ['ACC-SNG-001', 'Sunglasses', 'Accessories', 129900],
    ['ACC-BAG-001', 'Leather Handbag', 'Accessories', 399900], ['ACC-BPK-001', 'Travel Backpack', 'Accessories', 249900],
    ['HOM-DEC-001', 'Home Decor Set', 'Home', 219900], ['HOM-KIT-001', 'Kitchen Starter Set', 'Home', 289900],
    ['ELC-HDP-001', 'Wireless Headphones', 'Electronics', 549900], ['ELC-SPK-001', 'Bluetooth Speaker', 'Electronics', 299900],
    ['APP-SAR-001', 'Festive Saree', 'Apparel', 599900], ['ACC-WLT-001', 'Leather Wallet', 'Accessories', 99900],
  ];
  const prodIns = db.prepare('INSERT INTO products (sku,name,category,price_cents,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)');
  const prodIds = catalogue.map(([sku, name, cat, price]) => Number(prodIns.run(sku, name, cat, price, 'active', created, created).lastInsertRowid));
  const prodRows = prodIds.map((id, i) => ({ id, name: catalogue[i][1], price_cents: catalogue[i][3] }));

  // ---- tag vocabulary ----
  const tagIns = db.prepare('INSERT INTO tags (name,color,created_at) VALUES (?,?,?)');
  const tagIds = {};
  for (const [name, color] of [['VIP', 'violet'], ['At Risk', 'red'], ['New', 'green'], ['Wholesale', 'blue'], ['Festival Shopper', 'amber']]) {
    tagIds[name] = Number(tagIns.run(name, color, created).lastInsertRowid);
  }
  const ctIns = db.prepare('INSERT OR IGNORE INTO customer_tags (customer_id,branch_id,tag_id,created_at) VALUES (?,?,?,?)');

  // ---- branch targets for the current month (₹8L - ₹15L) ----
  const thisMonth = localDate().slice(0, 7);
  const tgtIns = db.prepare('INSERT INTO branch_targets (branch_id,month,target_cents,updated_by,updated_at) VALUES (?,?,?,?,?)');
  ids.forEach((bid, i) => tgtIns.run(bid, thisMonth, (800000 + i * 175000) * 100, 1, created));
  const ci = db.prepare('INSERT INTO customers (branch_id,name,email,phone,phone_key,address,city,notes,status,registered_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const pi = db.prepare('INSERT INTO purchases (customer_id,branch_id,amount_cents,description,payment_method,purchased_at,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)');
  const pii = db.prepare('INSERT INTO purchase_items (purchase_id,branch_id,product_id,name,qty,unit_price_cents) VALUES (?,?,?,?,?,?)');
  const ii = db.prepare('INSERT INTO interactions (customer_id,branch_id,type,summary,occurred_at,created_by,created_at) VALUES (?,?,?,?,?,?,?)');
  const fi = db.prepare('INSERT INTO followups (customer_id,branch_id,kind,title,details,priority,status,due_at,assigned_to,resolution_note,completed_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');

  db.transaction(() => {
    branches.forEach(([, , city, weight], bIdx) => {
      const n = Math.round(80 * weight);
      for (let k = 0; k < n; k++) {
        const fn = pick(first), ln = pick(last);
        const reg = int(2, 330);
        const email = `${fn}.${ln}.${bIdx}${k}@example.com`.toLowerCase();
        const phone = `+91${int(7000000000, 9999999999)}`;
        const cid = Number(ci.run(ids[bIdx], `${fn} ${ln}`, email, phone, phoneKey(phone), `${int(1, 99)} ${pick(['MG Road', 'Park Street', 'Lake View', 'Hill Road'])}`, city, null, rnd() < 0.92 ? 'active' : 'inactive', at(reg), mgrIds[bIdx], created, created).lastInsertRowid);
        const orders = int(0, 6);
        for (let o = 0; o < orders; o++) {
          const when = at(int(0, reg - 1 < 0 ? 0 : reg - 1));
          // Build the bill from 1-3 catalogue lines, exactly like the API does.
          const lines = [];
          const nLines = int(1, 3);
          for (let l = 0; l < nLines; l++) {
            const p = pick(prodRows);
            if (!lines.some((x) => x.id === p.id)) lines.push({ ...p, qty: int(1, rnd() < 0.15 ? 4 : 2) });
          }
          const bulk = rnd() < 0.08 ? 3 : 1; // occasional wholesale bill
          const total = lines.reduce((a, l) => a + l.qty * bulk * l.price_cents, 0);
          const desc = lines.map((l) => `${l.qty * bulk} × ${l.name}`).join(', ');
          const pid = Number(pi.run(cid, ids[bIdx], total, desc, pick(['cash', 'card', 'upi', 'upi', 'card']), when, mgrIds[bIdx], created).lastInsertRowid);
          for (const l of lines) pii.run(pid, ids[bIdx], l.id, l.name, l.qty * bulk, l.price_cents);
        }
        // Segment a slice of customers so tags and tier filters have something to show.
        if (rnd() < 0.12) ctIns.run(cid, ids[bIdx], tagIds['VIP'], created);
        if (rnd() < 0.10) ctIns.run(cid, ids[bIdx], tagIds['Festival Shopper'], created);
        if (rnd() < 0.08) ctIns.run(cid, ids[bIdx], tagIds['Wholesale'], created);
        if (reg <= 21) ctIns.run(cid, ids[bIdx], tagIds['New'], created);
        if (orders === 0 && reg > 120) ctIns.run(cid, ids[bIdx], tagIds['At Risk'], created);
        if (rnd() < 0.45) ii.run(cid, ids[bIdx], pick(['call', 'visit', 'email', 'message', 'note']), pick(['Asked about new arrivals.', 'Discussed loyalty offer.', 'Wanted size exchange.', 'Gave feedback on service.', 'Requested bulk-order pricing.']), at(int(0, reg)), mgrIds[bIdx], created);
        if (rnd() < 0.22) {
          const done = rnd() < 0.4;
          const due = new Date(now + int(-12, 14) * DAY).toISOString();
          fi.run(cid, ids[bIdx], rnd() < 0.35 ? 'inquiry' : 'follow_up', pick(['Call back about order', 'Share festive offers', 'Confirm alteration pickup', 'Resolve billing question']), null, pick(['low', 'medium', 'high']), done ? 'done' : pick(['open', 'open', 'in_progress']), due, mgrIds[bIdx], done ? 'Handled.' : null, done ? due : null, mgrIds[bIdx], created, created);
        }
      }
    });
  })();
  return { branchIds: ids, managerIds: mgrIds };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(defaultConfig.dbFile);
  await seed(db);
  console.log('Seeded. Admin:', DEMO.admin.email, '/', DEMO.admin.password, '| Managers: manager1..5@retailchain.test /', DEMO.managerPassword);
}
