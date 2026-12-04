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
Method: a fresh reviewer with no knowledge of the fixes above ran roughly 100 live attacks against the running server and read the code. Verdict: no critical or high issues; isolation, roles, CSRF and validation held. Everything it did find was fixed:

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

## Pass E: independent retest of v2 (round 2)
Method: the same independent reviewer retested the v2 build. Verdict: no security findings; 8 of 9 earlier fixes verified. Everything below was then fixed and re-verified with 4 new tests (58 total), a full browser e2e run, and fresh screenshots.

1. Kanban Done column stayed empty under the default "Open / in progress" filter, so a card dropped to Done vanished. The board now always loads all statuses and hides the status filter in board view; a drop to Done visibly lands. E2E covers it, including opening a card from the board (the touch path - drag and drop is mouse/pointer; on touch, the card's details modal changes status in one tap).
2. The acquisition chart bars were black (--accent-2 was never defined). Defined in both themes (copper). Also found and fixed the same class of bug for --warn.
3. Line-item purchases had no total ceiling (50 lines x 9999 qty x max price). The item total now has the same cap as a manual amount (10,000,000 rupees), with a boundary test at exactly the cap.
4. Managers could create unlimited chain-wide tags. A cap was added (later refined in pass F to a per-creator limit; idempotent upsert-by-name still works at the cap), with a test.
5. A Rs 0 product was allowed. Products now require a price of at least 0.01, with a test.
6. Date-only purchases displayed a fake 05:30 time (midnight UTC rendered in IST). A date-only sentinel now renders as a bare date everywhere (list, timeline, invoice), verified in the browser.
7. Duplicate phone numbers within a branch passed silently. Phones stay non-unique by design (families share numbers), but a duplicate inside one branch now returns 409 PHONE_SHARED naming the other customer, and the UI shows a warning with an explicit "Save anyway" that confirms the intent. Per branch only; the same phone in another branch is unaffected. Tests cover create, edit, and the cross-branch case.

Also re-verified: Password1234 is caught by the password deny-list (new regression test); the CSV export formula guard holds ('=HYPERLINK prefixed, plain +91 phones untouched, UTF-8 BOM); invoice print/save-as-PDF produces a clean standalone document (the invoice now renders through a portal so the app chrome is excluded from print - see docs/screens/invoice-print.pdf).

## Pass F: independent retest of v2 (round 3)
Method: the independent reviewer's second retest of the final build. Verdict: no security findings; all 7 pass-E fixes verified. Three LOW issues remained under the zero-bug standard and were fixed, with 3 new tests (59 total), a full browser e2e re-run, and a fresh screenshot.

1. CSV import bypassed the shared-phone check: the same duplicate phone returned 409 in the UI and API but was created silently through import. Import now applies the same per-branch phone check to every row and reports "Phone already used by <name> in this branch" as a row error that fails only that row. Tested.
2. The tag cap was chain-wide, so one manager could fill it and lock everyone else out. The cap is now per creator: each non-admin can create up to 50 tags, admins are exempt (they curate the vocabulary), and reusing an existing name always works. Tests cover the per-creator limit, the admin exemption, a second manager unaffected, and the name-reuse path.
3. The kanban board loaded at most 100 follow-ups silently (done and cancelled sort last, so completed work could hide past the cut). The board now shows a clear notice - "Showing the first 100 of N follow-ups. Narrow with the filters above, or switch to the table view to page through everything." Covered by e2e (106 follow-ups created through the API, notice asserted on screen, then cleaned up) - docs/screens/e2e-board-notice.png.

## Pass G: independent retest of v2 (round 4)
Method: the independent reviewer verified the pass-F fixes and probed further. Verdict: all 3 fixes good, no regressions, no security findings. Two LOW issues remained under the zero-bug standard and were fixed, with 1 new test (60 total), a migration check, and a full browser e2e re-run.

1. The shared-phone check compared the raw string, so 9333333333 and +919333333333 were treated as different numbers. Phones now get a comparison key (digits only, last 10 - dropping +91, 91 and 0 trunk prefixes) stored in a phone_key column, and the create, patch and import checks all compare keys. Reformatting your own number's spelling no longer warns. The schema migration backfills phone_key on existing databases (verified on a pre-migration file). One test covers all three paths plus the own-number case.
2. The board overflow notice said "narrow with the filters above", but the status filter is hidden in board view. It now reads "Switch to the table view to page through everything, including done and cancelled." Verified in the browser (docs/screens/e2e-board-notice.png).

## Pass H: pre-ship sweep (round 5)
Method: full re-read of every server module and the client stylesheet before release, plus a sweep of every CSS variable used against the variables defined, and new live probes. Found and fixed:
1. Four CSS variables used by the kanban board, segment toggles and the board notice (--surface, --surface-2, --ink-2, --ink-3) were never defined, so those backgrounds and text colors silently fell back to defaults. Defined in both themes; board verified visually.
2. The CSV import schema allowed a 500 KB body but the global JSON parser capped bodies at 100 KB, so a large but valid import could fail with 413. The import route now has its own 600 KB parser; covered by a test that imports 400 rows past the old cap.
3. The internal phone comparison key (phone_key) was included in customer API responses. It is stripped now, with a test.
4. Removed a dead expression in the error handler.

## Honest limits
Passes A and B were run as separate adversarial passes by the author; pass C was a fresh independent reviewer. Pass D covered the v2 feature set (attacker + completeness). Passes E, F and G are the independent reviewer's three retests of the final build, each fixed to zero remaining findings. None of this can prove there are no bugs. Not tested: very large datasets, real mobile phones, Safari/Firefox, multi-server deployment. See WALKTHROUGH section 9.
