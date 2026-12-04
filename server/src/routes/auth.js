import { Router } from 'express';
import { z } from 'zod';
import { AppError, badRequest, unauthenticated } from '../errors.js';
import { nowIso } from '../db.js';
import { dummyHash, hashPassword, randomToken, sha256, verifyPassword } from '../security.js';
import { authenticate, clearSessionCookie, csrfGuard, setSessionCookie } from '../middleware/index.js';
import { email, parse, password } from '../validation.js';
import { audit } from '../audit.js';
import { DEMO } from '../seed.js';

const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) });
const changeSchema = z.strictObject({ current_password: z.string().min(1).max(128), new_password: password });
const GENERIC = 'Invalid email or password, or the account is temporarily locked';

export function authRouter(db, config) {
  const r = Router();
  const auth = authenticate(db, config);

  function publicUser(u, csrf) {
    return {
      timezone: config.reportTzName,
      user: { id: u.id, name: u.name, email: u.email, role: u.role, branch_id: u.branch_id ?? null, branch_name: u.branch_name ?? null, must_change_password: !!u.must_change_password },
      csrfToken: csrf,
    };
  }

  // One login handler per portal: /admin/login only ever lets admins in, /manager/login only managers.
  const login = (role) => async (req, res) => {
    const { email: mail, password: pw } = parse(loginSchema, req.body);
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
    const ip = req.ip || 'unknown';
    const isLocked = () => {
      const a = db.prepare('SELECT locked_until FROM login_attempts WHERE email = ? AND ip = ?').get(mail, ip);
      return !!(a?.locked_until && Date.parse(a.locked_until) > Date.now());
    };
    const lockedBefore = isLocked();
    // Always run one scrypt, so response time doesn't reveal whether the e-mail exists.
    const ok = await verifyPassword(pw, user ? user.password_hash : await dummyHash(config.scryptN));
    // Re-read the lock AFTER the await: parallel requests that all passed the first check must not
    // each get a free guess once an earlier one has tripped the lock.
    const locked = lockedBefore || isLocked();
    if (!user || locked || !user.active) {
      if (user) audit(db, { ip: req.ip, user: null }, 'login.rejected', 'user', user.id, { role, reason: locked ? 'locked' : 'inactive' });
      throw unauthenticated(GENERIC);
    }
    if (!ok) {
      const lockUntil = new Date(Date.now() + config.lockoutMs).toISOString();
      // One atomic statement: the increment happens inside SQLite, never from a value read earlier.
      const row = db.prepare(`INSERT INTO login_attempts (email, ip, fails, locked_until, updated_at)
                  VALUES (@mail, @ip, CASE WHEN 1 >= @max THEN 0 ELSE 1 END, CASE WHEN 1 >= @max THEN @lock END, @now)
                  ON CONFLICT(email, ip) DO UPDATE SET
                    fails = CASE WHEN fails + 1 >= @max THEN 0 ELSE fails + 1 END,
                    locked_until = CASE WHEN fails + 1 >= @max THEN @lock ELSE locked_until END,
                    updated_at = @now
                  RETURNING locked_until`)
        .get({ mail, ip, max: config.maxFailedLogins, lock: lockUntil, now: nowIso() });
      const justLocked = row.locked_until === lockUntil;
      audit(db, { ip: req.ip, user: null }, justLocked ? 'login.locked' : 'login.failed', 'user', user.id, { role });
      throw unauthenticated(GENERIC);
    }
    if (user.role !== role) {
      audit(db, { ip: req.ip, user: null }, 'login.wrong_portal', 'user', user.id, { attempted: role });
      throw unauthenticated(GENERIC);
    }
    const token = randomToken(32);
    const csrf = randomToken(24);
    const now = nowIso();
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, user.id);
    db.prepare('DELETE FROM login_attempts WHERE email = ? AND ip = ?').run(mail, ip);
    db.prepare('DELETE FROM login_attempts WHERE updated_at < ?').run(new Date(Date.now() - 24 * 3_600_000).toISOString());
    db.prepare('INSERT INTO sessions (id, user_id, csrf_token, created_at, last_seen_at, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)')
      .run(sha256(token), user.id, csrf, now, now, new Date(Date.now() + config.sessionAbsoluteMs).toISOString(), req.ip ?? null, (req.get('user-agent') || '').slice(0, 200));
    // Opportunistic cleanup of dead sessions.
    db.prepare('DELETE FROM sessions WHERE expires_at < ? OR last_seen_at < ?').run(now, new Date(Date.now() - config.sessionIdleMs).toISOString());
    setSessionCookie(res, token, config);
    const branch = user.branch_id ? db.prepare('SELECT name FROM branches WHERE id = ?').get(user.branch_id) : null;
    audit(db, { ip: req.ip, user }, 'login.success', 'user', user.id, { role });
    res.json(publicUser({ ...user, branch_name: branch?.name }, csrf));
  };
  r.post('/admin/login', login('admin'));
  r.post('/manager/login', login('manager'));

  // INTENTIONAL, DEMO-ONLY FEATURE. When DEMO_LOGIN_HINTS=true (its own switch, separate from SEED_DEMO) the
  // sign-in page can offer one-click chips for the synthetic demo accounts. An account is listed only while
  // it still has its seeded password, so a changed password disappears from the list. Off by default: a real
  // installation returns an empty list and exposes nothing.
  const seededOk = new Map(); // password_hash -> still the seeded password? (a changed password is a new hash)
  r.get('/demo-accounts', async (_req, res) => {
    if (process.env.DEMO_LOGIN_HINTS !== 'true') return res.json({ accounts: [] });
    const rows = db.prepare(`SELECT u.role, u.email, u.password_hash, u.active, b.name AS branch FROM users u LEFT JOIN branches b ON b.id = u.branch_id
                             WHERE u.email LIKE '%@retailchain.test' AND u.active = 1 ORDER BY u.role, u.id`).all();
    const accounts = [];
    for (const u of rows) {
      const pw = u.role === 'admin' ? DEMO.admin.password : DEMO.managerPassword;
      if (!seededOk.has(u.password_hash)) seededOk.set(u.password_hash, await verifyPassword(pw, u.password_hash));
      if (seededOk.get(u.password_hash)) accounts.push({ role: u.role, email: u.email, branch: u.branch, password: pw });
    }
    res.json({ accounts });
  });

  r.get('/me', auth, (req, res) => res.json(publicUser(req.user, req.session.csrf)));

  r.post('/logout', auth, csrfGuard, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
    clearSessionCookie(res, config);
    audit(db, req, 'logout', 'user', req.user.id);
    res.json({ ok: true });
  });

  r.post('/change-password', auth, csrfGuard, async (req, res) => {
    const body = parse(changeSchema, req.body);
    // Wrong "current password" guesses are counted per user, so a hijacked session cannot be used
    // to brute-force the real password. Five misses lock this form for the lockout period.
    const key = `pwchange:${req.user.id}`;
    const pwLocked = () => {
      const a = db.prepare('SELECT locked_until FROM login_attempts WHERE email = ? AND ip = ?').get(key, 'user');
      return !!(a?.locked_until && Date.parse(a.locked_until) > Date.now());
    };
    const tooMany = () => new AppError(429, 'RATE_LIMITED', 'Too many incorrect attempts. Try again in about 15 minutes');
    if (pwLocked()) throw tooMany();
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    const good = await verifyPassword(body.current_password, row.password_hash);
    if (pwLocked()) throw tooMany();
    if (!good) {
      const lockUntil = new Date(Date.now() + config.lockoutMs).toISOString();
      db.prepare(`INSERT INTO login_attempts (email, ip, fails, locked_until, updated_at)
                  VALUES (@key, 'user', CASE WHEN 1 >= @max THEN 0 ELSE 1 END, CASE WHEN 1 >= @max THEN @lock END, @now)
                  ON CONFLICT(email, ip) DO UPDATE SET
                    fails = CASE WHEN fails + 1 >= @max THEN 0 ELSE fails + 1 END,
                    locked_until = CASE WHEN fails + 1 >= @max THEN @lock ELSE locked_until END,
                    updated_at = @now`)
        .run({ key, max: config.maxFailedLogins, lock: lockUntil, now: nowIso() });
      audit(db, req, 'password.change_failed', 'user', req.user.id);
      throw badRequest('Current password is incorrect');
    }
    db.prepare('DELETE FROM login_attempts WHERE email = ? AND ip = ?').run(key, 'user');
    if (body.new_password === body.current_password) throw badRequest('Choose a password different from the current one');
    if (body.new_password.toLowerCase().includes(req.user.email.split('@')[0].toLowerCase()) && req.user.email.split('@')[0].length >= 4) {
      throw badRequest('Password must not contain your email name');
    }
    const hash = await hashPassword(body.new_password, config.scryptN);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hash, nowIso(), req.user.id);
      // Every OTHER session of this user is killed; the current one is kept.
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id, req.session.id);
    })();
    audit(db, req, 'password.changed', 'user', req.user.id);
    res.json({ ok: true });
  });

  return r;
}
