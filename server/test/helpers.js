import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { seed, DEMO } from '../src/seed.js';

export { DEMO };

export async function startServer(overrides = {}) {
  const db = openDb(':memory:');
  const ctx = await seed(db, 1024);
  const { app, config } = createApp({ db, env: 'test', rateLimit: false, scryptN: 1024, serveClient: false, ...overrides });
  const server = await new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, config, base, ...ctx, close: () => new Promise((r) => server.close(r)) };
}

// Minimal cookie-aware client.
export class Client {
  constructor(base) { this.base = base; this.cookie = null; this.csrf = null; }
  async req(method, path, body, { headers = {}, raw = false, csrf = true } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['Content-Type'] = h['Content-Type'] ?? 'application/json';
    if (this.cookie) h.Cookie = this.cookie;
    if (this.csrf && csrf && !('x-csrf-token' in h)) h['x-csrf-token'] = this.csrf;
    const res = await fetch(this.base + path, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const c of setCookie) { const kv = c.split(';')[0]; if (kv.startsWith('sid=')) this.cookie = kv.endsWith('=') ? null : kv; }
    if (raw) return res;
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, body: json, text, headers: res.headers, setCookie };
  }
  get(p, o) { return this.req('GET', p, undefined, o); }
  post(p, b, o) { return this.req('POST', p, b ?? {}, o); }
  patch(p, b, o) { return this.req('PATCH', p, b, o); }
  put(p, b, o) { return this.req('PUT', p, b, o); }
  delete(p, o) { return this.req('DELETE', p, undefined, o); }
  async login(portal, email, password, headers = {}) {
    const r = await this.req('POST', `/api/auth/${portal}/login`, { email, password }, { headers });
    if (r.status === 200) this.csrf = r.body.csrfToken;
    return r;
  }
}

export async function adminClient(base) { const c = new Client(base); const r = await c.login('admin', DEMO.admin.email, DEMO.admin.password); if (r.status !== 200) throw new Error('admin login failed'); return c; }
export async function managerClient(base, n = 1) {
  const c = new Client(base); const r = await c.login('manager', `manager${n}@retailchain.test`, DEMO.managerPassword);
  if (r.status !== 200) throw new Error('manager login failed ' + JSON.stringify(r.body)); return c;
}
