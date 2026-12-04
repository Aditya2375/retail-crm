# Requirements traceability

Each line of the brief, where it lives, and the test or check that proves it.

## 1. Admin panel
| Requirement | Implementation | Proof |
|---|---|---|
| Secure admin login | `POST /api/auth/admin/login` (scrypt, lockout, generic errors); `/admin/login` page | auth.test: portals, lockout, cookie flags |
| Create, update, manage branches | `/api/admin/branches` (GET, POST, PATCH; deactivate instead of delete); Branches page | customers.test: branch validation, 409 on duplicates |
| Create and manage manager accounts | `/api/admin/managers` (create with one-time temp password, edit, deactivate, reset password); Managers page | auth.test temp-password flow; customers.test |
| Assign managers to branches | `branch_id` on create/PATCH; inactive branch refused; reassigning logs the manager out | auth.test reassign test |
| Access customer data across all branches | `/api/admin/customers` (+ branch filter, CSV export), detail, edit, purchases, interactions, follow-ups | customers.test admin test; rbac.test totals |
| Monitor sales, acquisition, branch performance | Dashboard + Reports: KPIs with previous-period change, sales trend, acquisition trend, branch table with rank/share/overdue | rbac.test: branch totals add up exactly to raw SQL totals |
| Organisation-wide reports | Reports page, date range, day or month grouping, top customers, payment mix, CSV export | customers.test reports |

## 2. Manager panel
| Requirement | Implementation | Proof |
|---|---|---|
| Secure manager login | `POST /api/auth/manager/login`, forced password change on first login | auth.test |
| Restricted to assigned branch | `managerScope(user)` built from the DB row, never from the request | rbac.test: list scope, cross-branch 404 on 10 endpoints |
| Add, update, view, manage customers | `/api/manager/customers` CRUD (deactivate instead of delete) | customers.test |
| Purchase history and interactions | `/customers/:id/purchases`, `/interactions` | customers.test |
| Branch sales and performance | Dashboard + "Sales & performance" (same engine, branch fixed) | rbac.test manager reports |
| Follow-ups and inquiries | `/api/manager/followups` + per customer; kinds follow_up/inquiry, priority, due date, status workflow, overdue, assignee | customers.test lifecycle |

## 3. Authentication and authorization
| Requirement | Implementation | Proof |
|---|---|---|
| Separate Admin and Manager routes | Backend `/api/admin/*` vs `/api/manager/*`; frontend `/admin/*` vs `/manager/*` | rbac.test: every admin route 403 for manager, 401 anonymous; admin session 403 on manager API |
| RBAC | `requireRole` on each route tree; role is stored in DB, never taken from client | rbac.test, mass-assignment test |
| Protected routes on frontend and backend | React `Protected` wrapper + backend middleware chain (auth, role, password gate, branch gate, CSRF) | e2e browser run |
| Secure password storage and session management | scrypt with per-user salt; random 256-bit session token, only its SHA-256 stored; HttpOnly + SameSite=Strict (+Secure in prod); idle 30 min + absolute 8 h expiry; CSRF token; lockout; session revoked on password change, deactivate, reassign | auth.test |
| Managers cannot reach other branches or admin functions | See isolation layers in WALKTHROUGH.md | rbac.test, composite FK test |

## 4. Customer management
| Requirement | Implementation | Proof |
|---|---|---|
| Centralized database | One `customers` table, `branch_id` on every row | schema |
| Details, contact, purchases, registration date, interactions | columns + `purchases`, `interactions` tables | customers.test |
| Search, filter, sort | q (name/email/phone), status, branch, registered range, min/max spend; sort by 7 columns; pagination | customers.test search/sort/hostile input |

## 5. Technical
| Requirement | Implementation |
|---|---|
| Scalable, modular | Routes (HTTP) / services (SQL + rules) / validation / middleware layers. One shared router serves both portals so rules cannot drift. Indexed queries, bounded pagination, aggregations scoped to branch. |
| REST APIs | JSON over HTTP, proper verbs and status codes (400, 401, 403, 404, 409, 413, 429) |
| Database design and validation | Foreign keys, CHECK constraints, unique keys, composite FKs; zod validation on all input; money in integer cents |
| Secure data access, branch isolation | scope helper + composite FKs + 404-not-403 on foreign ids |
| Responsive desktop and tablet | Sidebar becomes a drawer under 960px; tables scroll; 40px touch targets; checked at 1366px and 820px (docs/screens) |

## 6. Beyond the brief (v2)
| Feature | Implementation | Proof |
|---|---|---|
| Loyalty tiers and lifetime value | `loyalty.js` tier SQL on lifetime spend; badges on list and customer page; tier filter; tier distribution report | features.test tiers |
| Customer segments (tags) | `tags`, `customer_tags` tables; tag vocabulary, per-customer editor, tag filter, per-branch usage counts | features.test tags; scope test |
| Bulk actions | `POST /api/*/customers/bulk` (activate, deactivate, add_tag), checkbox selection bar | features.test bulk; cross-branch id rejected |
| CSV import | `POST /api/*/customers/import`, per-row zod validation with line-number errors, duplicate email and shared phone rejected as row errors, branch forced for managers | features.test import |
| CSV export | Existing export, formula-injection guard, UTF-8 BOM | customers.test export |
| Product catalogue | `products` table; admin CRUD; managers see active only; search by name/SKU/category | features.test products; rbac.test admin routes |
| Line-item purchases | `purchase_items` with name/price snapshots; server prices items and computes totals; either items or manual amount, never both | features.test purchases |
| Printable invoices | `GET /customers/:id/purchases/:pid` invoice data; print stylesheet (screen chrome hidden) | features.test invoice; e2e screenshot |
| Customer timeline | `GET /customers/:id/timeline` merged dated feed of purchases, interactions, follow-ups | features.test timeline |
| Global search | `GET /api/*/search` across customers, open follow-ups, products; Ctrl+K palette | features.test search scoping |
| Notification centre | `GET /api/*/notifications` overdue/due-today counts and list; bell with badge, 60s polling | features.test notifications |
| Follow-up kanban | Board view, 3 status columns, HTML5 drag and drop PATCHing status | e2e browser run |
| Branch targets | `branch_targets` upsert per branch+month; admin sets; progress on dashboards and branch table | features.test targets |
| Drill-down charts | Click a bar to zoom into that day or month (SVG bar click narrows the range) | e2e browser run |
| Dark mode | `[data-theme]` CSS variables, toggle, localStorage, OS default | docs/screens dark shots |
| Keyboard shortcuts | mod+K, `/`, `?`, `t`, `g+*` navigation | e2e browser run |
| Loading and empty states | Skeleton rows on first load, empty states with next-step hints throughout | e2e screenshots |
- Relationship health segments, health filter, badge, dashboard bar and CSV column; bulk Win-back call; cohort retention heatmap (see ARCHITECTURE.md).
