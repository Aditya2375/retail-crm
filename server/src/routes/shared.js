import { Router } from 'express';
import { z } from 'zod';
import * as v from '../validation.js';
import { badRequest, notFound } from '../errors.js';
import { tz } from '../services/tz.js';
import { audit } from '../audit.js';
import * as customers from '../services/customers.js';
import * as followups from '../services/followups.js';
import * as reports from '../services/reports.js';
import { HEALTH_KEYS } from '../services/health.js';
import * as products from '../services/products.js';
import * as tags from '../services/tags.js';
import * as search from '../services/search.js';
import * as notifications from '../services/notifications.js';

const customerBase = {
  name: v.singleText(1, 120),
  email: v.optEmail,
  phone: v.optPhone,
  address: v.optText(300),
  city: v.optSingle(80),
  notes: v.optText(2000),
  status: z.enum(['active', 'inactive']),
  registered_at: v.pastDateTime,
};

const purchaseItem = z.strictObject({ product_id: v.id, qty: z.coerce.number().int().min(1).max(9999) });
// A purchase is EITHER a manual amount OR catalogue line items (the server prices the items
// and computes the total) - never both, so the two can never disagree.
const purchaseSchema = z.strictObject({
  amount: v.amount.optional(),
  description: v.optText(300),
  payment_method: z.enum(['cash', 'card', 'upi', 'other']),
  purchased_at: v.optPastDateTime,
  items: z.array(purchaseItem).min(1).max(50).optional(),
})
  .refine((o) => o.amount != null || o.items?.length, { message: 'Provide an amount or line items', path: ['amount'] })
  .refine((o) => !(o.amount != null && o.items?.length), { message: 'Amount is computed from items; send one or the other', path: ['amount'] });
const interactionSchema = z.strictObject({
  type: z.enum(['call', 'email', 'visit', 'message', 'complaint', 'note']),
  summary: v.requiredText(1, 2000),
  occurred_at: v.optPastDateTime,
});
const followupBase = {
  kind: z.enum(['follow_up', 'inquiry']),
  title: v.singleText(1, 200),
  details: v.optText(2000),
  priority: z.enum(['low', 'medium', 'high']),
  due_at: v.optDateTime,
  assigned_to: z.preprocess((x) => (x === '' ? null : x), v.id.nullable().optional()),
};
const followupPatch = v.nonEmptyPatch(z.strictObject({
  ...followupBase,
  status: z.enum(['open', 'in_progress', 'done', 'cancelled']),
  resolution_note: v.optText(2000),
}));

const bool = z.enum(['true', 'false', '1', '0']).transform((x) => x === 'true' || x === '1');
const rangeQ = { from: v.dateOnly.optional(), to: v.dateOnly.optional() };
const gran = z.enum(['day', 'month']).default('day');

// The SAME handlers serve both portals. The only difference is the scope that is passed in:
// a manager's scope is built from the logged-in user's database row; an admin's is unrestricted.
export function sharedRouter(db, { isAdmin, scopeOf }) {
  const r = Router();
  const branchOrThrow = (id) => {
    if (id != null && !db.prepare('SELECT 1 FROM branches WHERE id = ?').get(id)) throw notFound('Branch not found');
    return id ?? null;
  };

  const createCustomer = z.strictObject({
    ...customerBase,
    status: customerBase.status.optional(),
    registered_at: v.optPastDateTime,
    allow_shared_phone: z.literal(true).optional(),
    ...(isAdmin ? { branch_id: v.id } : {}),
  });
  const patchCustomer = v.nonEmptyPatch(z.strictObject({ ...customerBase, allow_shared_phone: z.literal(true).optional() }));

  const listQuery = z.object({
    ...v.pagination,
    q: z.string().max(100).transform((x) => v.stripJoiners(x).trim() || undefined).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    city: z.string().trim().max(80).optional(),
    registered_from: v.dateOnly.optional().transform((d) => (d ? new Date(Date.parse(`${d}T00:00:00Z`) - tz.offsetMin * 60_000).toISOString() : undefined)),
    registered_to: v.dateOnly.optional().transform((d) => (d ? new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000 - tz.offsetMin * 60_000).toISOString() : undefined)),
    min_spent: z.coerce.number().min(0).max(1e9).optional(),
    max_spent: z.coerce.number().min(0).max(1e9).optional(),
    tier: z.enum(['bronze', 'silver', 'gold', 'platinum']).optional(),
    health: z.enum(HEALTH_KEYS).optional(),
    tag_id: v.id.optional(),
    sort: z.enum(customers.SORT_KEYS).default('registered_at'),
    dir: z.enum(['asc', 'desc']).default('desc'),
    ...(isAdmin ? { branch_id: v.id.optional() } : {}),
  }).strip();
  // For managers an unexpected ?branch_id= is simply dropped by .strip(); scope.branchId wins anyway.

  r.get('/customers', (req, res) => res.json(customers.listCustomers(db, scopeOf(req), v.parse(listQuery, req.query))));

  // Bulk actions and CSV import are registered BEFORE /customers/:id so their path
  // segments are never swallowed by the id parameter.
  const bulkSchema = z.strictObject({
    ids: z.array(v.id).min(1).max(200),
    action: z.enum(['activate', 'deactivate', 'add_tag', 'remove_tag', 'winback']),
    tag_id: v.id.optional(),
  }).refine((o) => !['add_tag', 'remove_tag'].includes(o.action) || o.tag_id != null, { message: 'tag_id is required for tag actions', path: ['tag_id'] });
  r.post('/customers/bulk', (req, res) => {
    const b = v.parse(bulkSchema, req.body);
    const result = customers.bulkCustomers(db, scopeOf(req), req.user, b);
    audit(db, req, `customers.bulk.${b.action}`, 'customer', null, { matched: result.matched, [b.action === 'winback' ? 'created' : 'updated']: result.updated });
    res.json(result);
  });

  const importRow = z.strictObject({
    name: v.singleText(1, 120),
    email: v.optEmail,
    phone: v.optPhone,
    city: v.optSingle(80),
    address: v.optText(300),
    notes: v.optText(2000),
    registered_at: v.optPastDateTime,
  }).refine((o) => o.email || o.phone, { message: 'Email or phone is required', path: ['email'] });
  r.post('/customers/import', (req, res) => {
    const scope = scopeOf(req);
    const b = v.parse(z.strictObject({
      csv_text: z.string().min(1).max(500_000).refine(v.noControl, 'The file contains control characters. Re-export it as plain CSV'),
      ...(isAdmin ? { branch_id: v.id } : {}),
    }), req.body);
    const branchId = isAdmin ? b.branch_id : scope.branchId;
    const grid = customers.parseCsv(b.csv_text);
    if (grid.length < 2) throw badRequest('The CSV needs a header row and at least one data row', { csv_text: 'Nothing to import' });
    const header = grid[0].map((h) => h.trim().toLowerCase());
    if (!header.includes('name')) throw badRequest('The CSV must have a "name" column', { csv_text: 'Missing the name column' });
    const dataRows = grid.slice(1).filter((row) => row.some((cell) => cell.trim() !== ''));
    if (dataRows.length > 500) throw badRequest('At most 500 rows per import', { csv_text: `This file has ${dataRows.length} rows` });
    const valid = [];
    const errors = [];
    dataRows.forEach((row, i) => {
      const obj = {};
      header.forEach((h, j) => { if (['name', 'email', 'phone', 'city', 'address', 'notes', 'registered_at'].includes(h)) obj[h] = row[j]; });
      const parsed = importRow.safeParse(obj);
      if (parsed.success) valid.push(parsed.data);
      else errors.push({ row: i + 1, name: obj.name || '', message: parsed.error.issues[0]?.message ?? 'Invalid row' });
    });
    const result = customers.importCustomers(db, scope, req.user, branchId, valid);
    audit(db, req, 'customers.imported', 'customer', null, { created: result.created, failed: errors.length + result.errors.length });
    res.json({ total: dataRows.length, created: result.created, errors: [...errors, ...result.errors] });
  });

  if (isAdmin) {
    r.get('/customers/export.csv', (req, res) => {
      const q = v.parse(listQuery, { ...req.query, page: 1, pageSize: 100 });
      const all = [];
      // Page through EVERYTHING that matches the filters (no silent row cap).
      for (let page = 1; ; page++) {
        const chunk = customers.listCustomers(db, scopeOf(req), { ...q, page, pageSize: 100 });
        all.push(...chunk.data);
        if (page >= chunk.totalPages) break;
      }
      audit(db, req, 'customers.exported', 'customer', null, { rows: all.length });
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', 'attachment; filename="customers.csv"');
      res.send('\uFEFF' + customers.customersToCsv(all)); // BOM so Excel reads UTF-8 names correctly
    });
  }

  r.post('/customers', (req, res) => {
    const scope = scopeOf(req);
    const body = v.parse(createCustomer, req.body);
    const id = customers.createCustomer(db, scope, req.user, body);
    audit(db, req, 'customer.created', 'customer', id);
    res.status(201).json(customers.getCustomer(db, scope, id));
  });

  r.get('/customers/:id', (req, res) => res.json(customers.getCustomer(db, scopeOf(req), v.idParam(req.params.id))));

  r.put('/customers/:id/tags', (req, res) => {
    const scope = scopeOf(req);
    const c = customers.getCustomer(db, scope, v.idParam(req.params.id));
    const b = v.parse(z.strictObject({ tag_ids: z.array(v.id).max(25) }), req.body);
    const assigned = tags.setCustomerTags(db, c, b.tag_ids);
    audit(db, req, 'customer.tags_updated', 'customer', c.id, { tags: b.tag_ids.length });
    res.json({ tags: assigned });
  });

  r.get('/customers/:id/timeline', (req, res) => res.json({ data: customers.timeline(db, scopeOf(req), v.idParam(req.params.id)) }));

  r.get('/customers/:id/purchases/:pid', (req, res) =>
    res.json(customers.getPurchase(db, scopeOf(req), v.idParam(req.params.id), v.idParam(req.params.pid))));

  r.patch('/customers/:id', (req, res) => {
    const scope = scopeOf(req);
    const id = v.idParam(req.params.id);
    const patch = v.parse(patchCustomer, req.body);
    customers.updateCustomer(db, scope, id, patch);
    audit(db, req, 'customer.updated', 'customer', id, { fields: Object.keys(patch) });
    res.json(customers.getCustomer(db, scope, id));
  });

  const pageQ = z.object(v.pagination).strip();
  r.get('/customers/:id/purchases', (req, res) => res.json(customers.listPurchases(db, scopeOf(req), v.idParam(req.params.id), v.parse(pageQ, req.query))));
  r.post('/customers/:id/purchases', (req, res) => {
    const id = v.idParam(req.params.id);
    const pid = customers.addPurchase(db, scopeOf(req), req.user, id, v.parse(purchaseSchema, req.body));
    audit(db, req, 'purchase.created', 'purchase', pid, { customer_id: id });
    res.status(201).json({ id: pid });
  });
  r.get('/customers/:id/interactions', (req, res) => res.json(customers.listInteractions(db, scopeOf(req), v.idParam(req.params.id), v.parse(pageQ, req.query))));
  r.post('/customers/:id/interactions', (req, res) => {
    const id = v.idParam(req.params.id);
    const iid = customers.addInteraction(db, scopeOf(req), req.user, id, v.parse(interactionSchema, req.body));
    audit(db, req, 'interaction.created', 'interaction', iid, { customer_id: id });
    res.status(201).json({ id: iid });
  });

  // ---- follow-ups & inquiries ----
  const fuQuery = z.object({
    ...v.pagination,
    status: z.enum(['active', 'open', 'in_progress', 'done', 'cancelled']).optional(),
    kind: z.enum(['follow_up', 'inquiry']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    overdue: bool.optional(),
    mine: bool.optional().transform((x) => x),
    customer_id: v.id.optional(),
    ...(isAdmin ? { branch_id: v.id.optional() } : {}),
  }).strip();
  r.get('/followups', (req, res) => {
    const q = v.parse(fuQuery, req.query);
    q.mine = q.mine ? req.user.id : undefined;
    res.json(followups.listFollowups(db, scopeOf(req), q));
  });
  r.get('/customers/:id/followups', (req, res) => {
    const q = v.parse(fuQuery, req.query);
    q.mine = q.mine ? req.user.id : undefined;
    const scope = scopeOf(req);
    const cid = v.idParam(req.params.id);
    customers.getCustomer(db, scope, cid); // 404 if outside scope
    res.json(followups.listFollowups(db, scope, { ...q, customer_id: cid }));
  });
  r.post('/customers/:id/followups', (req, res) => {
    const id = v.idParam(req.params.id);
    const fid = followups.createFollowup(db, scopeOf(req), req.user, id, v.parse(z.strictObject({
      ...followupBase, kind: followupBase.kind.optional(), title: followupBase.title, priority: followupBase.priority.optional(),
    }), req.body));
    audit(db, req, 'followup.created', 'followup', fid, { customer_id: id });
    res.status(201).json(followups.getFollowup(db, scopeOf(req), fid));
  });
  r.get('/followups/:id', (req, res) => res.json(followups.getFollowup(db, scopeOf(req), v.idParam(req.params.id))));
  r.patch('/followups/:id', (req, res) => {
    const id = v.idParam(req.params.id);
    const patch = v.parse(followupPatch, req.body);
    followups.updateFollowup(db, scopeOf(req), id, patch);
    audit(db, req, 'followup.updated', 'followup', id, { fields: Object.keys(patch) });
    res.json(followups.getFollowup(db, scopeOf(req), id));
  });

  // ---- products (catalogue read; admin writes live in admin.js) ----
  r.get('/products', (req, res) => {
    const q = v.parse(z.object({
      q: z.string().max(100).transform((x) => v.stripJoiners(x).trim() || undefined).optional(),
      status: z.enum(['active', 'inactive']).optional(),
    }).strip(), req.query);
    res.json({ data: products.listProducts(db, { q: q.q, status: q.status, includeInactive: isAdmin }) });
  });

  // ---- tags (both roles read and create; admin renames/deletes in admin.js) ----
  r.get('/tags', (req, res) => res.json({ data: tags.listTags(db, scopeOf(req)) }));
  r.post('/tags', (req, res) => {
    const b = v.parse(z.strictObject({ name: v.singleText(1, 40), color: v.tagColor.optional() }), req.body);
    const { tag, created } = tags.createTag(db, b, req.user);
    if (created) audit(db, req, 'tag.created', 'tag', tag.id, { name: tag.name });
    res.status(created ? 201 : 200).json(tag);
  });

  // ---- global search + notification centre ----
  r.get('/search', (req, res) => {
    const q = v.parse(z.object({ q: z.string().max(100).transform(v.stripJoiners).pipe(z.string().trim().min(2)) }).strip(), req.query);
    res.json(search.searchAll(db, scopeOf(req), q.q));
  });
  r.get('/notifications', (req, res) => res.json(notifications.notifications(db, scopeOf(req))));

  // ---- analytics ----
  const bq = isAdmin ? { branch_id: v.id.optional() } : {};
  const sumQ = z.object({ ...rangeQ, ...bq }).strip();
  const trendQ = z.object({ ...rangeQ, ...bq, granularity: gran }).strip();
  r.get('/reports/summary', (req, res) => {
    const q = v.parse(sumQ, req.query);
    res.json(reports.summary(db, scopeOf(req), reports.resolveRange(q), branchOrThrow(q.branch_id)));
  });
  r.get('/reports/sales-trend', (req, res) => {
    const q = v.parse(trendQ, req.query);
    res.json(reports.salesTrend(db, scopeOf(req), reports.resolveRange(q), q.granularity, branchOrThrow(q.branch_id)));
  });
  r.get('/reports/acquisition', (req, res) => {
    const q = v.parse(trendQ, req.query);
    res.json(reports.acquisitionTrend(db, scopeOf(req), reports.resolveRange(q), q.granularity, branchOrThrow(q.branch_id)));
  });
  r.get('/reports/top-customers', (req, res) => {
    const q = v.parse(sumQ, req.query);
    res.json({ data: reports.topCustomers(db, scopeOf(req), reports.resolveRange(q), branchOrThrow(q.branch_id)) });
  });
  r.get('/reports/payment-mix', (req, res) => {
    const q = v.parse(sumQ, req.query);
    res.json({ data: reports.paymentMix(db, scopeOf(req), reports.resolveRange(q), branchOrThrow(q.branch_id)) });
  });
  r.get('/reports/tiers', (req, res) => {
    const q = v.parse(z.object(bq).strip(), req.query);
    res.json({ data: reports.tierDistribution(db, scopeOf(req), branchOrThrow(q.branch_id)) });
  });
  r.get('/reports/health', (req, res) => {
    const q = v.parse(z.object(bq).strip(), req.query);
    res.json({ data: reports.healthDistribution(db, scopeOf(req), branchOrThrow(q.branch_id)) });
  });
  r.get('/reports/insights', (req, res) => {
    const q = v.parse(z.object(bq).strip(), req.query);
    res.json(reports.insights(db, scopeOf(req), branchOrThrow(q.branch_id)));
  });
  r.get('/reports/cohorts', (req, res) => {
    const q = v.parse(z.object(bq).strip(), req.query);
    res.json(reports.cohortRetention(db, scopeOf(req), branchOrThrow(q.branch_id)));
  });
  r.get('/reports/top-products', (req, res) => {
    const q = v.parse(sumQ, req.query);
    res.json({ data: reports.topProducts(db, scopeOf(req), reports.resolveRange(q), branchOrThrow(q.branch_id)) });
  });
  if (isAdmin) {
    r.get('/reports/branches', (req, res) => {
      const q = v.parse(z.object(rangeQ).strip(), req.query);
      res.json({ data: reports.branchPerformance(db, reports.resolveRange(q)) });
    });
  }
  return r;
}
