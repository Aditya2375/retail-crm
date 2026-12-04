// DEMO DATA ONLY. Creates 5 branches, 1 admin, 5 managers, ~360 customers with purchases,
// interactions and follow-ups, using a fixed random seed so every run looks the same.
import { defaultConfig } from './config.js';
import { nowIso, openDb } from './db.js';
import { hashPassword } from './security.js';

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
  const items = ['Kurta set', 'Running shoes', 'Denim jacket', 'Headphones', 'Backpack', 'Watch', 'Home decor', 'Kitchen set', 'Sunglasses', 'Formal shirt', 'Sneakers', 'Handbag'];
  const ci = db.prepare('INSERT INTO customers (branch_id,name,email,phone,address,city,notes,status,registered_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const pi = db.prepare('INSERT INTO purchases (customer_id,branch_id,amount_cents,description,payment_method,purchased_at,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)');
  const ii = db.prepare('INSERT INTO interactions (customer_id,branch_id,type,summary,occurred_at,created_by,created_at) VALUES (?,?,?,?,?,?,?)');
  const fi = db.prepare('INSERT INTO followups (customer_id,branch_id,kind,title,details,priority,status,due_at,assigned_to,resolution_note,completed_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');

  db.transaction(() => {
    branches.forEach(([, , city, weight], bIdx) => {
      const n = Math.round(80 * weight);
      for (let k = 0; k < n; k++) {
        const fn = pick(first), ln = pick(last);
        const reg = int(2, 330);
        const email = `${fn}.${ln}.${bIdx}${k}@example.com`.toLowerCase();
        const cid = Number(ci.run(ids[bIdx], `${fn} ${ln}`, email, `+91${int(7000000000, 9999999999)}`, `${int(1, 99)} ${pick(['MG Road', 'Park Street', 'Lake View', 'Hill Road'])}`, city, null, rnd() < 0.92 ? 'active' : 'inactive', at(reg), mgrIds[bIdx], created, created).lastInsertRowid);
        const orders = int(0, 6);
        for (let o = 0; o < orders; o++) {
          const when = at(int(0, reg - 1 < 0 ? 0 : reg - 1));
          pi.run(cid, ids[bIdx], int(399, 12999) * 100 * (rnd() < 0.1 ? 3 : 1), pick(items), pick(['cash', 'card', 'upi', 'upi', 'card']), when, mgrIds[bIdx], created);
        }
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
