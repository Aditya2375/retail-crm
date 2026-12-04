import { Router } from 'express';
import { z } from 'zod';
import * as v from '../validation.js';
import { notFound } from '../errors.js';
import { tz } from '../services/tz.js';
import { audit } from '../audit.js';
import * as customers from '../services/customers.js';
import * as followups from '../services/followups.js';
import * as reports from '../services/reports.js';

const customerBase = {
  name: v.requiredText(1, 120),
  email: v.optEmail,
  phone: v.optPhone,
  address: v.optText(300),
  city: v.optText(80),
  notes: v.optText(2000),
  status: z.enum(['active', 'inactive']),
  registered_at: v.pastDateTime,
};

const purchaseSchema = z.strictObject({
  amount: v.amount,
  description: v.optText(300),
  payment_method: z.enum(['cash', 'card', 'upi', 'other']),
  purchased_at: v.optPastDateTime,
});
const interactionSchema = z.strictObject({
  type: z.enum(['call', 'email', 'visit', 'message', 'complaint', 'note']),
  summary: v.requiredText(1, 2000),
  occurred_at: v.optPastDateTime,
});
const followupBase = {
  kind: z.enum(['follow_up', 'inquiry']),
  title: v.requiredText(1, 200),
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
    ...(isAdmin ? { branch_id: v.id } : {}),
  });
  const patchCustomer = v.nonEmptyPatch(z.strictObject(customerBase));

  const listQuery = z.object({
    ...v.pagination,
    q: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    city: z.string().trim().max(80).optional(),
    registered_from: v.dateOnly.optional().transform((d) => (d ? new Date(Date.parse(`${d}T00:00:00Z`) - tz.offsetMin * 60_000).toISOString() : undefined)),
    registered_to: v.dateOnly.optional().transform((d) => (d ? new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000 - tz.offsetMin * 60_000).toISOString() : undefined)),
    min_spent: z.coerce.number().min(0).max(1e9).optional(),
    max_spent: z.coerce.number().min(0).max(1e9).optional(),
    sort: z.enum(customers.SORT_KEYS).default('registered_at'),
    dir: z.enum(['asc', 'desc']).default('desc'),
    ...(isAdmin ? { branch_id: v.id.optional() } : {}),
  }).strip();
  // For managers an unexpected ?branch_id= is simply dropped by .strip(); scope.branchId wins anyway.

  r.get('/customers', (req, res) => res.json(customers.listCustomers(db, scopeOf(req), v.parse(listQuery, req.query))));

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
  if (isAdmin) {
    r.get('/reports/branches', (req, res) => {
      const q = v.parse(z.object(rangeQ).strip(), req.query);
      res.json({ data: reports.branchPerformance(db, reports.resolveRange(q)) });
    });
  }
  return r;
}
