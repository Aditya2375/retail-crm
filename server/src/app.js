import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultConfig } from './config.js';
import { openDb } from './db.js';
import { authRouter } from './routes/auth.js';
import { adminCoreRouter } from './routes/admin.js';
import { sharedRouter } from './routes/shared.js';
import { adminScope, managerScope } from './services/scope.js';
import { authenticate, csrfGuard, errorHandler, originGuard, passwordGate, requireBranch, requireRole } from './middleware/index.js';
import { AppError } from './errors.js';
import { setTz } from './services/tz.js';

export function createApp(overrides = {}) {
  const config = { ...defaultConfig, ...overrides };
  const db = overrides.db ?? openDb(config.dbFile);
  setTz(config.reportTzName, config.reportTzOffsetMin);
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"] } } }));
  app.use((_req, res, next) => { res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'); next(); });
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // The CSV import body is allowed to be bigger than a normal API call (schema caps the
  // text at 500 KB), so it gets its own parser first; express.json skips an already-read body.
  app.use('/api/:portal/customers/import', express.json({ limit: '600kb' }));
  app.use('/api', express.json({ limit: '100kb' }));
  app.use('/api', originGuard(config));

  if (config.rateLimit) {
    app.use('/api', rateLimit({ windowMs: 60_000, limit: config.apiRateLimitPerMinute, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } } }));
    app.use('/api/auth/admin/login', rateLimit({ windowMs: 15 * 60_000, limit: config.loginRateLimitPerWindow, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } } }));
    app.use('/api/auth/manager/login', rateLimit({ windowMs: 15 * 60_000, limit: config.loginRateLimitPerWindow, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } } }));
  }

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter(db, config));

  const auth = authenticate(db, config);

  // ---------- ADMIN: /api/admin/*  (admin role only) ----------
  const adminChain = [auth, requireRole('admin'), passwordGate, csrfGuard];
  app.use('/api/admin', ...adminChain, adminCoreRouter(db, config), sharedRouter(db, { isAdmin: true, scopeOf: () => adminScope() }));

  // ---------- MANAGER: /api/manager/*  (manager role, bound to ONE branch) ----------
  // scopeOf reads branch_id from the authenticated user's DB row. There is no request field
  // (body, query, path) that can change it.
  const managerChain = [auth, requireRole('manager'), passwordGate, requireBranch, csrfGuard];
  app.get('/api/manager/branch', ...managerChain, (req, res) => {
    res.json(db.prepare('SELECT id, code, name, address, city, phone, status FROM branches WHERE id = ?').get(req.user.branch_id));
  });
  // Assignee dropdown: active managers of the CALLER'S branch only (branch comes from the session row).
  app.get('/api/manager/branch/managers', ...managerChain, (req, res) => {
    res.json({ data: db.prepare("SELECT id, name FROM users WHERE role = 'manager' AND active = 1 AND branch_id = ? ORDER BY name").all(req.user.branch_id) });
  });
  app.use('/api/manager', ...managerChain, sharedRouter(db, { isAdmin: false, scopeOf: (req) => managerScope(req.user) }));

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Unknown API route')));

  // ---------- built React client ----------
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (config.serveClient && fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    // index.html must never be cached, otherwise a deploy can leave browsers on stale asset names.
    app.get(/^\/(?!api\/).*/, (_req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(dist, 'index.html')); });
  }

  app.use(errorHandler(config));
  return { app, db, config };
}
