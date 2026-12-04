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

## Honest limits
These passes were run by the builder agent as separate adversarial passes, not by a different model or person. They cannot prove there are no bugs. Not tested: very large datasets, real mobile phones, Safari/Firefox, multi-server deployment. Reports use UTC day boundaries. See WALKTHROUGH section 9.
