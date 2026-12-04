# Architecture notes

## Shape
One Node process serves the JSON API and the built React app. SQLite (single file) is the database. Two route trees (`/api/admin`, `/api/manager`) share handlers in `routes/shared.js`; the manager tree forces the branch scope from the session, never from the request.

## Request path
helmet and CSP, then origin guard, then session cookie auth, then CSRF token on writes, then role gate, then branch gate, then zod validation, then a service function, then an audit row for writes. Services never see raw request objects; they receive a `scope` (all branches, or exactly one) and build every WHERE clause through `scope.js`.

## Branch isolation, two layers
1. Every query adds `branch_id = ?` via the scope helper.
2. Child tables (purchases, follow-ups, tags) carry `branch_id` and a composite foreign key to the customer's `(id, branch_id)`, so a row pointing at another branch's customer cannot exist.
A foreign id from another branch answers 404, never 403, so ids do not leak.

## Relationship health (services/health.js)
Computed on read, never stored, so it cannot go stale.

| Segment | Rule (first match wins) |
|---|---|
| New | registered in the last 30 days |
| Loyal | 4 or more purchases and the last one within 45 days |
| Active | last activity within 90 days |
| At risk | last activity 91 to 180 days ago |
| Lost | older than 180 days |

"Last activity" is the last purchase, or the registration date if the customer never bought. `healthOf` (JS) and `healthSql` (SQL) implement the same rule; tests check boundaries and compare both for every seeded customer. Inactive customers are excluded from the distribution.

## Win-back (bulk action)
`POST /customers/bulk {action:'winback'}` runs in one transaction: all ids are verified inside the caller's scope first (any foreign id fails the whole call with 404), then one open "Win-back call" follow-up is created per active customer who is at risk or lost and has none open. Everyone else is skipped and counted in the response (`skipped`). The audit entry records `{matched, created}`. Safe to run twice.

## Cohort retention (services/reports.js)
Customers are grouped by registration month (business timezone, last 6 months). For each later month the cell is the share of the cohort with at least one purchase in that month. Months not yet reached are blank, not zero.

## Why this stack (viva answers)
- SQLite: one file, transactional, zero ops; fine for a branch-scale CRM, and the access layer is plain SQL so a move to Postgres is a driver change.
- Express 5: async errors reach the error middleware without wrappers.
- zod: one schema is the validation, the error messages and the strip of unknown fields.
- scrypt: memory-hard password hashing from Node's standard library, no native dependency.
- React + Vite, plain CSS with variables: small bundle, a strict CSP (`style-src 'self'`, so no inline styles anywhere) and a hand-made look.

## Demo login hints (intentional, demo-only)
`GET /api/auth/demo-accounts` is public by design so a reviewer can sign in with one click on the hosted demo. It returns an empty list unless `DEMO_LOGIN_HINTS=true`. When on, it lists only the synthetic `@retailchain.test` accounts that are active and still have their seeded password (checked against the stored hash, cached per hash), so changing a password removes the account from the list. The data is synthetic. Never set it on a real installation. Test: `server/test/health.test.js`.

## Chain pulse (services/reports.js, `insights`)
`GET /reports/insights` returns: 30-day revenue and the 30 days before, top product by units, top branch share (admin, all branches only; managers always get null), repeat-buyer rate, and for at-risk customers their count, lifetime spend and an estimated quarterly value. The quarterly value is each customer's lifetime spend divided by their tenure in 90-day quarters (minimum one). The simulator on the client multiplies it by the chosen percentage. It is an estimate, labelled as one. Test: `server/test/health.test.js`.

## Guided tour (client/src/components/Tour.jsx)
A docked card, not a modal: it navigates between real pages and leaves them usable. Escape closes it; "seen" is remembered per account in localStorage. No inline styles, so the strict CSP still holds.
