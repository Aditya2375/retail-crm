# Retail Chain CRM

A centralized CRM for a retail chain. Two roles, **Admin** (whole chain) and **Manager** (one branch only), each with their own login, their own API routes and their own screens. Branch isolation is enforced in the API queries and again in the database schema.

Stack: Node 22 + Express 5, SQLite (better-sqlite3), React 19 + Vite, plain CSS. No other frameworks.

Beyond the brief: **relationship health** (every customer is Loyal, Active, New, At risk or Lost from recency and frequency, with a one-click bulk **Win-back call** that queues a follow-up only for at-risk and lost customers) and a **cohort retention heatmap**, a dashboard **win-back queue**, a **next best action** line per customer, plus loyalty tiers and lifetime value, customer segments (tags), a product catalogue with line-item purchases, printable invoices, monthly branch targets, a follow-up kanban board with drag and drop, global search (Ctrl+K), a notification centre, bulk actions, CSV import and export, customer timeline, dark mode, keyboard shortcuts, and drill-down charts.

## Live demo

https://retail-crm-djsy.onrender.com (free tier: first load after idle takes 30 to 60 seconds). The demo logins below work there. It runs on **seed data only**: all customers, emails and phone numbers are made up, the database resets on every restart, and no real personal data should ever be entered into it.

## Run it

```bash
npm install && npm --prefix client install
npm run build            # builds the React app into client/dist
npm run seed             # DEMO data: 5 branches, 359 customers, ~1100 purchases (skip if you want an empty system)
npm start                # http://localhost:4000  (serves API + UI)
```

On the hosted demo only, the sign-in page also shows one-click chips that fill in these synthetic logins. This is an intentional demo-only feature behind its own switch, `DEMO_LOGIN_HINTS=true` (separate from `SEED_DEMO`). It is off by default, an account is listed only while it still has its seeded password, and a real installation exposes nothing.

Demo logins (seed data only):

| Role | Email | Password |
|---|---|---|
| Admin | admin@retailchain.test | Admin#Demo2026 |
| Manager (Indiranagar) | manager1@retailchain.test | Manager#Demo2026 |
| Managers 2 to 5 | manager2..5@retailchain.test | Manager#Demo2026 |

Real setup without demo data: `ADMIN_EMAIL=you@x.com ADMIN_NAME="You" ADMIN_PASSWORD='Str0ng#Password' npm run create-admin`. Admins can only be created this way, never through the API.

Development with hot reload: `npm run dev:server` and `npm run dev:client` (Vite on :5173 proxies /api to :4000).

Tests: `npm test` (82 API tests: relationship health rules and win-back, cohorts, auth, sessions, atomic lockout under parallel attempts, change-password throttle, control-character rejection, RBAC matrix, branch isolation, validation, injection, timezone-aware reports math, products and line items, tags, tiers, targets, timeline, search, notifications, bulk actions, CSV import).

## What makes it different

- **Relationship health.** A rule anyone can read (docs/ARCHITECTURE.md) turns recency and frequency into five segments. The same rule exists once in JS and once in SQL, and a test proves they agree for every seeded customer. It drives a filter, a badge, a dashboard bar and the CSV export.
- **Act on it.** Select at-risk customers, press **Win-back call**: one follow-up each, due in two days, never duplicated, inactive customers skipped, branch scope enforced.
- **Cohort retention.** Sign-up month against months since joining, as a heatmap.
- **Isolation in two layers.** Branch scoping in every query and composite foreign keys in the schema, so a bug in one layer cannot leak another branch.

- **Chain pulse and win-back simulator.** The dashboard opens with plain-language facts computed from the data (30-day sales vs the 30 before, top branch share, top product, repeat-buyer rate) and a slider that estimates what winning back a share of at-risk customers is worth. The assumption is printed on the card.
- **Guided tour.** A five-step, non-modal tour (button in the top bar; offered once on the synthetic demo accounts) that walks through the pulse, health list, next best action, cohorts and search.

## Environment variables

`PORT` (4000), `DB_FILE` (./data/crm.db), `NODE_ENV=production` (turns on Secure cookies), `DEMO_LOGIN_HINTS` (demo hosting only, off by default), `SESSION_IDLE_MIN` (30), `SESSION_ABSOLUTE_HOURS` (8), `ALLOWED_ORIGINS` (extra browser origins), `TRUST_PROXY=true` (behind a reverse proxy, so rate limits see real IPs), `COOKIE_SECURE`, `SCRYPT_N`.

Behind HTTPS in production set `NODE_ENV=production` and `TRUST_PROXY=true`.

## Layout

```
server/src
  app.js            wiring: middleware order, the two route trees
  config.js db.js   settings, schema
  security.js       scrypt hashing, tokens, temp-password generator
  validation.js     every input rule (zod)
  middleware/       session auth, role gate, branch gate, CSRF, origin guard, errors
  routes/           auth.js, admin.js (branches, managers, products, targets, audit), shared.js (customers, follow-ups, reports, search, notifications for BOTH portals)
  services/         health (relationship health rules, JS and SQL twins), customers, followups, reports, products, tags, targets, search, notifications, loyalty, scope (the branch-isolation helper), tz (business timezone)
  seed.js create-admin.js
server/test         82 tests (node:test)
client/src          React app: pages/, components/, api.js, auth.jsx
docs                ARCHITECTURE.md, WALKTHROUGH.md, REQUIREMENTS.md, CRITIC_REPORT.md, screens/
```
