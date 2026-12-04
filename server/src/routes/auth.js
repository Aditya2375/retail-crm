import { Router } from 'express';
import { z } from 'zod';
import { badRequest, unauthenticated } from '../errors.js';
import { nowIso } from '../db.js';
import { dummyHash, hashPassword, randomToken, sha256, verifyPassword } from '../security.js';
import { authenticate, clearSessionCookie, csrfGuard, setSessionCookie } from '../middleware/index.js';
import { email, parse, password } from '../validation.js';
import { audit } from '../audit.js';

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
    const attempt = db.prepare('SELECT * FROM login_attempts WHERE email = ? AND ip = ?').get(mail, ip);
    const locked = attempt?.locked_until && Date.parse(attempt.locked_until) > Date.now();
    // Always run one scrypt, so response time doesn't reveal whether the e-mail exists.
    const ok = await verifyPassword(pw, user ? user.password_hash : await dummyHash(config.scryptN));
    if (!user || locked || !user.active) {
      if (user) audit(db, { ip: req.ip, user: null }, 'login.rejected', 'user', user.id, { role, reason: locked ? 'locked' : 'inactive' });
      throw unauthenticated(GENERIC);
    }
    if (!ok) {
      const prevFails = attempt?.fails ?? 0;
      const fails = prevFails + 1;
      const lockUntil = fails >= config.maxFailedLogins ? new Date(Date.now() + config.lockoutMs).toISOString() : null;
      db.prepare(`INSERT INTO login_attempts (email, ip, fails, locked_until, updated_at) VALUES (?,?,?,?,?)
                  ON CONFLICT(email, ip) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until, updated_at = excluded.updated_at`)
        .run(mail, ip, lockUntil ? 0 : fails, lockUntil, nowIso());
      audit(db, { ip: req.ip, user: null }, lockUntil ? 'login.locked' : 'login.failed', 'user', user.id, { role });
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

  r.get('/me', auth, (req, res) => res.json(publicUser(req.user, req.session.csrf)));

  r.post('/logout', auth, csrfGuard, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.session.id);
    clearSessionCookie(res, config);
    audit(db, req, 'logout', 'user', req.user.id);
    res.json({ ok: true });
  });

  r.post('/change-password', auth, csrfGuard, async (req, res) => {
    const body = parse(changeSchema, req.body);
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!(await verifyPassword(body.current_password, row.password_hash))) throw badRequest('Current password is incorrect');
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
