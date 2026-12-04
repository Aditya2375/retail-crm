# Critic report

Two separate review passes were run after the build, each with a different job. Findings were fixed and the passes repeated.

## Pass A: attacker (tries to break it)
Method: automated attack tests (npm test) plus a manual read of every SQL statement for a missing branch filter.

Probed and held: RBAC bypass on every admin route as manager (20 routes, 403) and anonymous (401); admin session on manager API (403); cross-branch IDs on 10 customer-owned endpoints (read and write, all 404, rows unchanged); mass assignment (branch_id, role, id, created_by in bodies, all 400); follow-up assignee from another branch or an admin; SQL injection in search, sort, login, ids; wildcard escaping; parameter pollution and array/object params; non-object JSON bodies; oversized body; CSRF missing/wrong, bad Origin; session replay after logout, password change, deactivation, reassignment, idle and absolute expiry; lockout; wrong-portal login indistinguishable from bad password; temp-password gate; CSV formula injection; XSS payload stored as text and shown as text in the browser; composite FK refusing mismatched child rows at database level; hashes and tokens never in responses, audit log or database in clear.

Found and fixed by this pass:
1. CSV export silently stopped at 10,000 rows. Now exports every matching row.
2. Customer list aggregated purchases across the whole chain for a single manager (a speed problem, not a data leak). Aggregation now limited to the manager's branch.
3. Customer registration date could be moved after the customer's first purchase (corrupts acquisition reports). Now rejected.
4. Report endpoints accepted unknown branch ids and returned zeros. Now 404.
5. Daily charts over multi-year ranges produced thousands of bars. Daily limited to 366 days; UI switches to monthly automatically.
6. Dead code in follow-up update removed.

## Pass B: completeness (is everything asked actually built)
Method: line-by-line check of the brief against code and behaviour, see REQUIREMENTS.md. Each line has an implementation and a test or check.

Found and fixed by this pass:
1. No way for a signed-in user to change their own password later (only the forced first-login flow). Added "Change password" to the sidebar.
2. KPI revenue overflowed its card at laptop width. Fixed.
3. Export lacked Excel UTF-8 marker. Added.

## Browser end-to-end run (real Chrome, headless)
Created branch, duplicate-branch error, manager creation with one-time password, forced password change, manager bounced from /admin, admin bounced from /manager, add customer, record purchase, log interaction (HTML shown as text), follow-up, mark done, foreign customer URL shows not found, sign out, admin sees the new data and audit trail. Zero console or page errors. Screenshots at 1366px and 820px in docs/screens.

## Pass C: independent reviewer (second round)
Method: a fresh reviewer agent with no knowledge of the fixes above ran roughly 100 live attacks against the running server and read the code. Verdict: no critical or high issues; isolation, roles, CSRF and validation held. Everything it did find was fixed:

1. Purchase amount accepted `0` and negative-looking edge input at one boundary. Now minimum 0.01, with a test.
2. Lockout was per account, so an attacker who knew an email could lock the real user out. Moved to a `login_attempts` table keyed by email + IP: the attacker's network locks, the real user's network does not, and success clears the counter. Admin password resets also clear it.
3. CSV formula guard also rewrote plain phone numbers like `+9198765...`. Clean phones now pass through untouched.
4. Deactivating or moving a manager left follow-ups pointing at them. Assignments are now cleared on deactivate or branch move.
5. Managers had no way to see colleague names for the assign-to dropdown. Added `GET /api/manager/branch/managers` (caller's branch only, ids and names, no emails), with isolation tests.
6. Inactive customers could still receive new purchases, interactions and follow-ups. Now blocked at the service layer (existing open follow-ups stay editable) and the buttons are disabled in the UI with an explanation.
7. The password policy accepted weak-but-technically-valid choices. Added a deny-list of common words and patterns.
8. Reports grouped by UTC day, so Indian sales after midnight landed on the wrong day. Reports, overdue checks and date filters now use the business timezone (Asia/Kolkata by default, env-configurable), and the UI formats timestamps in the same zone.
9. A date-only registration compared against an exact purchase timestamp could reject a valid same-day purchase. Day-level values now compare at day level.

Also hardened: Content-Security-Policy no longer allows inline styles.

## Pass D: v2 feature round (attacker + completeness on every new feature)
Method: every new service and route re-read for scope enforcement (search, notifications, tags, timeline, invoice, bulk, import, products, targets, tiers, top-products); 11 new automated tests plus the extended RBAC matrix over the new admin routes; full browser run over the new flows (catalogue purchase, invoice, tags editor, timeline, kanban, dark mode).

Probed and held: cross-branch customer ids inside bulk-action id lists (404, nothing changed); branch field inside a manager's CSV import ignored (rows land in the manager's branch); tag usage counts leak no cross-branch information (counts scoped); client-sent prices ignored for line items (server prices from the catalogue); inactive or unknown products refused; unknown tag ids refused on assign and bulk; search wildcards escaped; notification and search queries branch-scoped; products list shows managers active products only; invoice endpoint 404 for foreign customers.

Found and fixed by this round:
1. Product PATCH ignored a price change (API field was not mapped to the cents column). Fixed, with a test.
2. Customer list validation silently stripped the new tier and tag filter params. Fixed, with a test.
3. Notification query bound parameters in the wrong order (SQLite binds ? positionally; SELECT-list placeholders precede WHERE placeholders). Wrong scope would have been a loud failure; caught and fixed, with a comment and a test.
4. Monthly target progress bar received the wrong props and rendered empty. Fixed.
5. Invoice total row had no spacing; print view did not hide the modal chrome. Fixed.
6. Customers table showed a bare spinner on first load; now skeleton rows.

## Honest limits
Passes A and B were run by the builder agent as separate adversarial passes; pass C was a fresh independent agent. Pass D covered the v2 feature set (attacker + completeness) and precedes the independent retest of the final build. None of this can prove there are no bugs. Not tested: very large datasets, real mobile phones, Safari/Firefox, multi-server deployment. See WALKTHROUGH section 9.
