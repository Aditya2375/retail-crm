import crypto from 'node:crypto';
import { AppError, forbidden, unauthenticated } from '../errors.js';
import { nowIso } from '../db.js';
import { safeEqual, sha256 } from '../security.js';

export const COOKIE = 'sid';

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) { try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ } }
  }
  return out;
}

export function setSessionCookie(res, token, config) {
  const attrs = [`${COOKIE}=${token}`, 'HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${Math.floor(config.sessionAbsoluteMs / 1000)}`];
  if (config.cookieSecure) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}
export function clearSessionCookie(res, config) {
  const attrs = [`${COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=0'];
  if (config.cookieSecure) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

// Origin check: browsers always send Origin on cross-site POST/PATCH/etc. If it is present
// it must be this server or an explicitly allowed origin.
export function originGuard(config) {
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next();
    let host;
    try { host = new URL(origin).host; } catch { return next(forbidden('Bad origin', 'BAD_ORIGIN')); }
    if (host === req.get('host') || config.allowedOrigins.includes(origin)) return next();
    next(forbidden('Cross-origin request blocked', 'BAD_ORIGIN'));
  };
}

// Loads the session AND re-reads the user row on every request, so deactivating a manager,
// changing their branch or their role takes effect immediately, not at next login.
export function authenticate(db, config) {
  const sel = db.prepare(`
    SELECT s.id AS sid, s.csrf_token, s.created_at AS s_created, s.last_seen_at, s.expires_at,
           u.id, u.name, u.email, u.role, u.branch_id, u.active, u.must_change_password,
           b.status AS branch_status, b.name AS branch_name
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN branches b ON b.id = u.branch_id
    WHERE s.id = ?`);
  const del = db.prepare('DELETE FROM sessions WHERE id = ?');
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?');
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token || token.length > 200) return next(unauthenticated());
    const row = sel.get(sha256(token));
    if (!row) return next(unauthenticated());
    const now = Date.now();
    const idleExpired = now - Date.parse(row.last_seen_at) > config.sessionIdleMs;
    const absExpired = now > Date.parse(row.expires_at);
    if (idleExpired || absExpired || !row.active) {
      del.run(row.sid);
      return next(unauthenticated('Session expired, please sign in again'));
    }
    touch.run(nowIso(), row.sid);
    req.user = {
      id: row.id, name: row.name, email: row.email, role: row.role, branch_id: row.branch_id,
      branch_name: row.branch_name, branch_status: row.branch_status,
      must_change_password: !!row.must_change_password,
    };
    req.session = { id: row.sid, csrf: row.csrf_token };
    next();
  };
}

export const requireRole = (role) => (req, _res, next) =>
  req.user.role === role ? next() : next(forbidden(`${role} access only`));

// A user holding a temporary password can do nothing except change it.
export const passwordGate = (req, _res, next) =>
  req.user.must_change_password
    ? next(forbidden('You must change your temporary password first', 'PASSWORD_CHANGE_REQUIRED'))
    : next();

// Managers are bound to ONE branch, taken from the database row, never from the request.
export const requireBranch = (req, _res, next) => {
  if (!req.user.branch_id) return next(forbidden('No branch assigned to your account yet', 'NO_BRANCH'));
  if (req.user.branch_status !== 'active') return next(forbidden('Your branch is inactive', 'BRANCH_INACTIVE'));
  next();
};

export const csrfGuard = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = req.get('x-csrf-token');
  if (!sent || !safeEqual(sent, req.session.csrf)) return next(forbidden('Missing or invalid CSRF token', 'BAD_CSRF'));
  next();
};

export function errorHandler(config) {
  return (err, req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details ? { fields: err.details } : {}) } });
    }
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request body too large' } });
    if (typeof err?.message === 'string' && err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: { code: 'CONFLICT', message: 'That value already exists' } });
    }
    const id = crypto.randomUUID();
    console.error(`[${id}]`, req.method, req.path, err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong', ...(config.env === 'production' ? {} : {}), reference: id } });
  };
}
