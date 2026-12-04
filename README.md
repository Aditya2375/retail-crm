# Retail Chain CRM

A centralized CRM for a retail chain. Two roles, **Admin** (whole chain) and **Manager** (one branch only), each with their own login, their own API routes and their own screens. Branch isolation is enforced in the API queries and again in the database schema.

Stack: Node 22 + Express 5, SQLite (better-sqlite3), React 19 + Vite, plain CSS. No other frameworks.

## Run it

```bash
npm install && npm --prefix client install
npm run build            # builds the React app into client/dist
npm run seed             # DEMO data: 5 branches, 352 customers, ~1000 purchases (skip if you want an empty system)
npm start                # http://localhost:4000  (serves API + UI)
```

Demo logins (seed data only):

| Role | Email | Password |
|---|---|---|
| Admin | admin@retailchain.test | Admin#Demo2026 |
| Manager (Indiranagar) | manager1@retailchain.test | Manager#Demo2026 |
| Managers 2 to 5 | manager2..5@retailchain.test | Manager#Demo2026 |

Real setup without demo data: `ADMIN_EMAIL=you@x.com ADMIN_NAME="You" ADMIN_PASSWORD='Str0ng#Password' npm run create-admin`. Admins can only be created this way, never through the API.

Development with hot reload: `npm run dev:server` and `npm run dev:client` (Vite on :5173 proxies /api to :4000).

Tests: `npm test` (43 API tests: auth, sessions, lockout, RBAC matrix, branch isolation, validation, injection, timezone-aware reports math).

## Environment variables

`PORT` (4000), `DB_FILE` (./data/crm.db), `NODE_ENV=production` (turns on Secure cookies), `SESSION_IDLE_MIN` (30), `SESSION_ABSOLUTE_HOURS` (8), `ALLOWED_ORIGINS` (extra browser origins), `TRUST_PROXY=true` (behind a reverse proxy, so rate limits see real IPs), `COOKIE_SECURE`, `SCRYPT_N`.

Behind HTTPS in production set `NODE_ENV=production` and `TRUST_PROXY=true`.

## Layout

```
server/src
  app.js            wiring: middleware order, the two route trees
  config.js db.js   settings, schema
  security.js       scrypt hashing, tokens, temp-password generator
  validation.js     every input rule (zod)
  middleware/       session auth, role gate, branch gate, CSRF, origin guard, errors
  routes/           auth.js, admin.js (branches, managers, audit), shared.js (customers, follow-ups, reports for BOTH portals)
  services/         customers, followups, reports, scope (the branch-isolation helper)
  seed.js create-admin.js
server/test         43 tests (node:test)
client/src          React app: pages/, components/, api.js, auth.jsx
docs                WALKTHROUGH.md, REQUIREMENTS.md, CRITIC_REPORT.md, screens/
```
