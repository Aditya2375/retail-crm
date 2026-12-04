# Walkthrough: how I built the Retail CRM and why

Read this top to bottom once and you can present and defend the project.

## 1. The idea in one minute

A retail chain has many stores. Head office (Admin) needs to see everything. Each store's Manager should see and edit only their own store's customers. So the whole design comes down to one question: **how do I make sure a manager can never see another branch's data, even if they try to cheat?** I answered that with several independent layers, so if one fails the others still hold.

## 2. Stack and why

| Choice | Why |
|---|---|
| **Node + Express** | Simple, everyone knows it, one language for client and server. Express 5 forwards async errors to my error handler. |
| **SQLite (better-sqlite3)** | Real SQL with foreign keys and constraints, zero setup (one file), fast. For a big deployment I would move to PostgreSQL; the SQL is plain so the change is small. |
| **React + Vite** | Component pages, fast build. React escapes text by default, which blocks XSS. |
| **zod** | One place that describes what valid input is, and it also strips or rejects unexpected fields. |
| **scrypt (Node built-in crypto)** | Slow, memory-hard password hashing with no extra dependency. |
| Hand-written SVG charts | No chart library to maintain. |

## 3. Architecture (request flow)

```
Browser (React) -- fetch /api/... + cookie + X-CSRF-Token -->
  Express app:
    helmet (security headers) -> JSON parser (100kb limit; CSV import has its own 600kb parser) -> Origin check -> rate limit
    /api/auth/*      login, logout, me, change-password
    /api/admin/*     authenticate -> require role admin -> password gate -> CSRF -> admin routes
    /api/manager/*   authenticate -> require role manager -> password gate -> branch gate -> CSRF -> manager routes
        routes (HTTP only) -> validation (zod) -> services (rules + SQL) -> SQLite
```

Folders: `routes` talk HTTP, `services` hold business rules and SQL, `validation.js` holds input rules, `middleware` holds security checks. Customer, follow-up and report routes are written **once** (`routes/shared.js`) and mounted twice. The only difference is the *scope* passed in: manager scope is "branch 7 only", admin scope is "everything". That is why the two portals cannot drift apart and leak.

## 4. Database design

Tables: `branches`, `users` (role admin or manager, manager has one `branch_id`), `sessions`, `login_attempts`, `customers`, `purchases`, `purchase_items`, `products`, `tags`, `customer_tags`, `interactions`, `followups` (follow-up or inquiry), `branch_targets`, `audit_log`.

Decisions worth knowing:
- Money is stored as **integer cents** (no floating point errors: 0.1 + 0.2 problems).
- Customers have a unique `(branch_id, email)`: same email can exist in two branches, not twice in one. Phone numbers are deliberately **not** unique, because family members share numbers.
- Dates are stored as ISO UTC strings, and reports bucket them into **local business days** (Asia/Kolkata by default, `REPORT_TZ_NAME` / `REPORT_TZ_OFFSET_MIN` for another region). A purchase at 1 AM IST counts toward that IST day, not the previous UTC day. Date-only values like a follow-up due date are stored as a plain day, never shifted.
- `purchases`, `interactions`, `followups` each store `branch_id` **and** use a composite foreign key `(customer_id, branch_id) -> customers(id, branch_id)`. So the database itself refuses a purchase that claims branch 2 for a branch 1 customer. A CHECK also ensures only managers can have a branch.
- No hard deletes. Customers become inactive, branches become inactive, managers are deactivated, products are deactivated. History (purchases, reports) stays correct, and there is an audit trail.
- `purchase_items` snapshots the product **name and unit price onto each sale**. A later price change or a deactivated product never rewrites history, and the invoice stays reproducible forever. The client never sends prices for line items; the server reads them from the catalogue and computes the total itself, so the total cannot be tampered with.
- `tags` are a chain-wide vocabulary; `customer_tags` links them to customers and carries `branch_id`, so a manager's tag usage counts only ever cover their own branch.
- `branch_targets` is one row per branch per month (`YYYY-MM`), upserted, so setting March's target never disturbs February's.
- Indexes on `(branch_id, registered_at)`, `(branch_id, purchased_at)`, follow-up `(branch_id, status, due_at)` so branch-scoped lists and reports stay fast.

## 5. Security, layer by layer

**Login.** Separate endpoints for admin and manager. The wrong portal or wrong password gives the *same* generic error, so an attacker cannot learn which emails exist. The password check always runs, even for unknown emails, so timing does not leak either. Failed attempts are counted per **email + IP pair** (`login_attempts` table): 5 wrong passwords from the same network lock that pair for 15 minutes, but the real user signing in from a different network is unaffected, and a successful login clears the counter. Login is also rate-limited per IP.

**Passwords.** scrypt with a random salt per user. Policy: 10+ characters with upper, lower and a digit, and a deny-list of common words and patterns (`password`, `qwerty`, repeated characters, sequences like `1234`) so "Passw0rd!Long"-style choices are refused. New managers get a generated temporary password shown **once**; they must change it on first login, and until then the API refuses everything except "change password".

**Sessions.** Server-side sessions. The cookie holds a random 256-bit token; the database stores only its SHA-256 hash, so a database leak does not give working cookies. Cookie flags: HttpOnly (JavaScript cannot read it), SameSite=Strict, Secure in production. Idle timeout 30 minutes, absolute limit 8 hours. Changing a password, deactivating a manager, or moving them to another branch deletes their sessions immediately. Also, **every request re-reads the user row**, so changes apply instantly.

**CSRF.** Every write needs an `X-CSRF-Token` header that matches the session's token (a cross-site page cannot read it), plus an Origin check, plus SameSite=Strict cookies.

**Authorization and branch isolation (the core).**
1. Role gate: `/api/admin/*` is admin only, `/api/manager/*` is manager only. Wrong role gets 403.
2. A manager's branch comes from their own database row, never from the request. There is no place in the URL, query or body that can change it. If someone sends `branch_id` in a manager request, validation rejects it (400); in a query string it is ignored.
3. Every query for branch data goes through the `scope` helper that adds `AND branch_id = ?`.
4. Looking up a customer from another branch returns **404, not 403**, so IDs cannot be probed.
5. Child records (purchases, interactions, follow-ups) copy `branch_id` from the customer that was just looked up inside the scope, and the composite foreign key double-checks it.
6. Managers with no branch, or whose branch is inactive, get 403 on all data.
7. Tests loop over every admin route as a manager, and every customer-owned endpoint with a foreign customer ID.

**Injection.** All SQL uses `?` placeholders. Sort columns come from a whitelist, never from user text. Search `%` and `_` are escaped. React escapes output (XSS), and a strict Content-Security-Policy blocks injected scripts. CSV export prefixes cells starting with `= + - @` so Excel cannot run them as formulas (plain phone numbers are left untouched so `+91...` stays a number).

**Other:** helmet headers, 100kb body limit (600kb on CSV import only), clean JSON errors that never leak stack traces, an audit log (sign-ins, lockouts, branch/manager changes, exports, never passwords).

## 6. Features tour (what to click)

**Both portals.** Global search (Ctrl+K or `/`, grouped results: customers, open follow-ups, products), notification bell (overdue and due-today follow-ups with counts, polls every minute), dark mode (moon icon or `t`, remembered per browser, defaults to the OS setting), keyboard shortcuts (`?` shows the list, `g d/c/f/r/b/m/a/p` navigate), skeleton loading rows, empty states with next-step hints.

**Customers.** Loyalty tiers (bronze, silver, gold, platinum on lifetime spend, computed in SQL), lifetime value and last purchase on every row, segments (colored tags: filter by them, edit them on the customer page, usage counts per branch), bulk actions (select rows, then deactivate, reactivate or add a tag), CSV import (paste or template, per-row error report with line numbers; a duplicate email or a phone already used in that branch fails just that row) and CSV export, min-spend and tier filters, sort by 7 columns.

**Customer page.** Stats (total spent, orders, last purchase, customer since), tier badge, segment editor, and four tabs: Purchases, Interactions, Follow-ups and inquiries, and a Timeline that merges everything into one dated feed with who recorded it. Record a purchase two ways: pick products from the catalogue with quantities (live total) or enter a manual amount. Every purchase has a printable invoice (print or save as PDF from the browser).

**Follow-ups.** Kanban board (Open, In progress, Done) with drag and drop, or a table view; priority, due dates with overdue highlighting, assign-to-manager dropdown, kind (follow-up or inquiry).

**Product catalogue (admin).** Chain-wide products with SKU, category, price, active/inactive. Managers sell from active products only; prices snapshot onto each sale.

**Targets (admin).** Monthly revenue target per branch. The dashboard shows progress ("₹1.5L of ₹8L, 19%") for the manager's branch, and for the admin once a branch filter is chosen; the branch performance table carries target columns too.

**Reports.** KPIs with change vs previous period, sales and acquisition charts with click-to-zoom drill-down (click a bar to zoom into that day or month), loyalty tier distribution with average lifetime value, top products by revenue, top customers, payment mix, branch performance (admin), all for any date range, grouped by day or month.

**Admin only.** Branches, Managers (one-time temporary passwords, reset, deactivate, reassign), Products, Targets, Audit log (every sensitive action: sign-ins, lockouts, changes, exports, imports).

Three rules worth demoing: an **inactive customer** keeps all history but cannot receive new purchases, interactions or follow-ups until reactivated (the buttons are disabled with an explanation, and the API blocks it too); **deactivating or moving a manager** clears their follow-up assignments so nothing points at a stale owner; and a **deactivated product** disappears from the managers' picker but stays on every old invoice.

### Relationship health and win-back
Reports and Dashboard show a health bar (Loyal, Active, New, At risk, Lost); each legend item links to the filtered customer list. Select the At risk rows and press Win-back call. Reports also has the cohort retention heatmap. The customer page also shows a Next best action line for the segment. Rules and tests: docs/ARCHITECTURE.md.

## 7. Five-minute demo script

1. Sign in as **admin**: show dashboard, branch table, change the date range.
2. Branches: create "Pune FC Road". Managers: create a manager for it. Show the one-time temporary password.
3. Sign in (private window) as that manager: forced password change, then the empty branch.
4. Add a customer, record a purchase by picking two products (show the live total), open its invoice and print-preview it, log a call, add a follow-up. Open the Timeline tab: everything in one feed. Add a tag, watch it appear on the list. Drag the follow-up to Done on the board. Press Ctrl+K and find the customer by phone.
5. Back as admin: the customer appears under Pune, the dashboard numbers moved, the audit log shows every step.
6. **The security moment:** as manager 1, open another branch's customer ID in the URL (shows "not found"), try `/admin` (bounced to the manager home), and in DevTools try the admin API (403). Then run `npm test` and point at the RBAC tests.

## 8. Questions you may be asked

- **Why 404 and not 403 for another branch's customer?** 403 confirms the record exists. 404 reveals nothing.
- **What if a manager edits the request in DevTools?** The branch is not in the request. The server uses the branch stored for the logged-in user.
- **Why sessions and not JWT?** I need instant revocation (deactivate a manager, change a password). JWTs live until they expire; sessions in the database can be deleted immediately.
- **Why scrypt?** Memory-hard, built into Node, no extra package. bcrypt or argon2 would also be fine.
- **Why not delete customers?** Sales history and reports must stay correct; deactivation keeps them and is reversible.
- **How does it scale?** Stateless API apart from the session table (move sessions to Redis for many servers), indexed branch-scoped queries, bounded pagination, aggregations limited to the manager's branch. Next steps: PostgreSQL, full-text search for the customer search box.
- **Why does the same router serve both portals?** One implementation of the rules, so a fix or a rule applies to both and they cannot disagree.
- **What would you add with more time?** Customer merge, email/SMS reminders for follow-ups, charts export, 2FA for admins, per-store timezones with DST.
- **How do reports handle timezones?** Timestamps are UTC in the database. Report queries shift them by the business offset inside SQL (`+330 minutes`) before grouping by day, and date-range filters are converted the same way, so "today" means the Indian business day on both server and client.
- **Why block edits on inactive customers instead of deleting them?** Deleting breaks sales history. Blocking new activity on inactive customers keeps the data clean (no accidental purchases against a closed account) while every report stays reproducible.
- **How do loyalty tiers work?** Lifetime spend per customer (sum of purchases), bucketed in SQL: platinum ₹2,00,000+, gold ₹50,000+, silver ₹10,000+, bronze below. It is always current because it is computed from the purchases table, not stored.
- **Why snapshot the product name and price onto each purchase?** Because prices change and products get retired. The sale must read exactly what was charged on that day, and the invoice must be reproducible forever.
- **Can a manager fake a cheaper price through DevTools?** No. With line items the client sends only product ids and quantities; the server reads the price from the catalogue and computes the total. A manual amount is still possible (that is a real workflow: custom orders), and it is validated, audited, and tied to the user who recorded it.
- **Why are tags chain-wide but their counts branch-scoped?** One vocabulary keeps reporting consistent across the chain ("VIP" means the same thing everywhere), while a manager's counts cover only their own customers, so no cross-branch information leaks through a count. Each non-admin can create up to 50 tags (admins are exempt, since they curate the vocabulary), so one account cannot spray it or lock others out; reusing an existing name always works.
- **Why does a duplicate phone warn instead of failing?** Shared numbers are real (families), so blocking would lose legitimate customers. But a duplicate inside one branch usually means a data-entry slip, so it asks for one explicit confirmation. Numbers are compared on their last 10 digits, so 9333333333 and +919333333333 count as the same number. Emails stay strictly unique per branch because they identity a person more strongly.
- **Why does a date-only purchase show no time?** It is stored as midnight UTC, which would render as 05:30 in IST - a time that was never real. The UI treats that midnight-UTC value as a date-only sentinel and shows just the date.
- **How does CSV import stay safe?** The same zod rules as the UI, per row. Bad rows are reported with line numbers and skipped, good rows import. Emails that already exist update the record instead of duplicating it, and a manager's imports always land in their own branch: a branch column in the CSV is ignored for managers.
- **Why server-side search instead of filtering in the browser?** The browser only holds one page of data. Search runs in SQL across the whole (scoped) dataset with the wildcard characters escaped, capped per group so it stays fast.
- **Is the notification centre a new table?** No. It is a live query over follow-ups: overdue and due-today, plus open inquiries. No extra state to go stale.
- **Why a kanban board for follow-ups?** A manager's day is "what do I do next". Status columns with drag and drop match that mental model; the same PATCH endpoint powers board and table, so they can never disagree.
- **How do targets avoid double counting?** One row per branch per month with a unique key; setting it again upserts. Progress compares the month's revenue (in the business timezone) against it.
- **What does drill-down do exactly?** Clicking a bar narrows the date range to that bar's period and regroups by day. It is just a new query over the same indexed table, not a new dataset.
- **Why dark mode as CSS variables?** One theme file, no duplicated rules: every color is a variable, and `[data-theme="dark"]` overrides them. The choice is stored in localStorage and applied before first paint so there is no flash.

## 9. Known limits (say these honestly)

- Reports use Asia/Kolkata local days with a fixed offset (India has no daylight saving). For a chain in another region you set `REPORT_TZ_NAME` / `REPORT_TZ_OFFSET_MIN`; a region with DST would want a real timezone library.
- Customer search uses `LIKE`; for hundreds of thousands of rows you would add SQLite FTS or PostgreSQL trigram indexes.
- Lockout is per email + IP. An attacker who shares the victim's network (same NAT) could still trigger a 15-minute lock for that pair; the real user on any other network is unaffected, and the per-IP login rate limit caps attempts anyway.
- Sessions live in the database of a single server.
- The catalogue is inventory-light by design: it knows price and availability, not stock counts.
- CSV import is paste-based (no file picker) and capped at a few thousand rows per paste; a real migration would stream a file.
- Dark mode is per browser (localStorage), not synced to the account.

## 10. Reviewer logins (synthetic data only)
| Role | Branch | Email | Password |
|---|---|---|---|
| Admin | whole chain | admin@retailchain.test | Admin#Demo2026 |
| Manager 1 | Indiranagar Flagship (Bengaluru) | manager1@retailchain.test | Manager#Demo2026 |
| Manager 2 | Koramangala Store (Bengaluru) | manager2@retailchain.test | Manager#Demo2026 |
| Manager 3 | Connaught Place Store (Delhi) | manager3@retailchain.test | Manager#Demo2026 |
| Manager 4 | Bandra Store (Mumbai) | manager4@retailchain.test | Manager#Demo2026 |
| Manager 5 | Banjara Hills Store (Hyderabad) | manager5@retailchain.test | Manager#Demo2026 |
