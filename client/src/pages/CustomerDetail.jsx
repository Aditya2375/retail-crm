import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useBranchManagers, useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner, StatCard, TagPills, TierBadge, HealthBadge, HEALTH_ACTION, HEALTH_HINT, HEALTH_LABELS } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { CustomerForm } from './Customers.jsx';
import { date, dateTime, label, money, toDateInput, when } from '../format.js';

function useSubmit(onDone) {
  const [errors, setErrors] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const submit = (fn) => async (e) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    try { await fn(); onDone(); } catch (err) { setErrors(err.fields || {}); setMsg(err.message); setBusy(false); }
  };
  return { errors, msg, busy, submit };
}

function PurchaseForm({ base, portal, onClose, onSaved }) {
  const toast = useToast();
  const [mode, setMode] = useState('items');
  const [f, setF] = useState({ amount: '', payment_method: 'upi', description: '', purchased_at: '' });
  const [lines, setLines] = useState([{ product_id: '', qty: 1 }]);
  const prods = useFetch(() => api(`/api/${portal}/products`), [portal]);
  const s = useSubmit(() => { toast('Purchase recorded'); onSaved(); });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const list = prods.data?.data ?? [];
  const total = lines.reduce((a, l) => { const p = list.find((x) => String(x.id) === String(l.product_id)); return a + (p ? p.price_cents * (Number(l.qty) || 0) : 0); }, 0);
  const setLine = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const submit = () => {
    const body = { payment_method: f.payment_method, purchased_at: f.purchased_at || undefined };
    if (mode === 'items') body.items = lines.filter((l) => l.product_id).map((l) => ({ product_id: Number(l.product_id), qty: Number(l.qty) || 1 }));
    else { body.amount = Number(f.amount); body.description = f.description; }
    return api(`${base}/purchases`, { method: 'POST', body });
  };
  const itemsOk = lines.some((l) => l.product_id);
  return (
    <Modal title="Record purchase" onClose={onClose} wide>
      <form onSubmit={s.submit(submit)}>
        {s.msg && <div className="error-box" role="alert">{s.msg}</div>}
        <div className="seg-toggle" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'items'} className={mode === 'items' ? 'active' : ''} onClick={() => setMode('items')}>From catalogue</button>
          <button type="button" role="tab" aria-selected={mode === 'manual'} className={mode === 'manual' ? 'active' : ''} onClick={() => setMode('manual')}>Manual amount</button>
        </div>
        {mode === 'items' ? (
          <div>
            {lines.map((l, i) => (
              <div className="line-item" key={i}>
                <select value={l.product_id} onChange={(e) => setLine(i, 'product_id', e.target.value)} aria-label={`Product ${i + 1}`}>
                  <option value="">Select product…</option>
                  {list.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price_cents)}</option>)}
                </select>
                <input type="number" min="1" max="9999" value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} aria-label="Quantity" className="qty" />
                <button type="button" className="icon-btn" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1}>×</button>
              </div>
            ))}
            <div className="line-item-foot">
              <button type="button" className="btn small" onClick={() => setLines([...lines, { product_id: '', qty: 1 }])}>+ Add line</button>
              <b>Total: {money(total)}</b>
            </div>
          </div>
        ) : (
          <div>
            <div className="row">
              <Field label="Amount (₹) *" error={s.errors.amount}>{(id) => <input id={id} type="number" inputMode="decimal" step="0.01" min="0.01" value={f.amount} onChange={set('amount')} required />}</Field>
            </div>
            <Field label="Items / description" error={s.errors.description}>{(id) => <input id={id} value={f.description} onChange={set('description')} maxLength={300} />}</Field>
          </div>
        )}
        <div className="row">
          <Field label="Payment method" error={s.errors.payment_method}>{(id) => <select id={id} value={f.payment_method} onChange={set('payment_method')}><option value="upi">UPI</option><option value="card">Card</option><option value="cash">Cash</option><option value="other">Other</option></select>}</Field>
          <Field label="Date (leave blank for now)" error={s.errors.purchased_at}>{(id) => <input id={id} type="date" max={toDateInput(new Date().toISOString())} value={f.purchased_at} onChange={set('purchased_at')} />}</Field>
        </div>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={s.busy || (mode === 'items' ? !itemsOk : !f.amount)}>{s.busy ? 'Saving…' : 'Save purchase'}</button></div>
      </form>
    </Modal>
  );
}

function InteractionForm({ base, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ type: 'call', summary: '' });
  const s = useSubmit(() => { toast('Interaction logged'); onSaved(); });
  return (
    <Modal title="Log interaction" onClose={onClose}>
      <form onSubmit={s.submit(() => api(`${base}/interactions`, { method: 'POST', body: f }))}>
        {s.msg && <div className="error-box" role="alert">{s.msg}</div>}
        <Field label="Type" error={s.errors.type}>{(id) => <select id={id} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['call', 'visit', 'email', 'message', 'complaint', 'note'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select>}</Field>
        <Field label="Summary *" error={s.errors.summary}>{(id) => <textarea id={id} rows={4} maxLength={2000} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} required />}</Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={s.busy || !f.summary.trim()}>{s.busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

export function FollowupForm({ base, portal, branchId, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ kind: 'follow_up', title: '', details: '', priority: 'medium', due_at: '', assigned_to: '' });
  const s = useSubmit(() => { toast('Saved'); onSaved(); });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const managers = useBranchManagers(portal, branchId);
  return (
    <Modal title="New follow-up or inquiry" onClose={onClose}>
      <form onSubmit={s.submit(() => api(`${base}/followups`, { method: 'POST', body: { ...f, due_at: f.due_at || null, assigned_to: f.assigned_to || null } }))}>
        {s.msg && <div className="error-box" role="alert">{s.msg}</div>}
        <div className="row">
          <Field label="Kind" error={s.errors.kind}>{(id) => <select id={id} value={f.kind} onChange={set('kind')}><option value="follow_up">Follow-up</option><option value="inquiry">Inquiry</option></select>}</Field>
          <Field label="Priority" error={s.errors.priority}>{(id) => <select id={id} value={f.priority} onChange={set('priority')}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>}</Field>
        </div>
        <Field label="Assign to" error={s.errors.assigned_to}>{(id) => <select id={id} value={f.assigned_to} onChange={set('assigned_to')}><option value="">Unassigned</option>{(managers.data?.data || []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</Field>
        <Field label="Title *" error={s.errors.title}>{(id) => <input id={id} value={f.title} onChange={set('title')} maxLength={200} required />}</Field>
        <Field label="Details" error={s.errors.details}>{(id) => <textarea id={id} rows={3} maxLength={2000} value={f.details} onChange={set('details')} />}</Field>
        <Field label="Due date" error={s.errors.due_at}>{(id) => <input id={id} type="date" value={f.due_at} onChange={set('due_at')} />}</Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={s.busy || !f.title.trim()}>{s.busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

function TagsEditor({ base, tags, onSaved }) {
  const toast = useToast();
  const all = useFetch(() => api(`${base.split('/customers')[0]}/tags`), [base]);
  const [sel, setSel] = useState(() => new Set((tags || []).map((t) => t.id)));
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const toggle = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };
  const save = async () => {
    setBusy(true); setMsg('');
    try { await api(`${base}/tags`, { method: 'PUT', body: { tag_ids: [...sel] } }); toast('Tags saved'); onSaved(); }
    catch (err) { setMsg(err.message); setBusy(false); }
  };
  const createTag = async () => {
    if (!newName.trim()) return;
    try {
      const t = await api(`${base.split('/customers')[0]}/tags`, { method: 'POST', body: { name: newName.trim() } });
      setNewName(''); all.reload(); setSel((prev) => new Set([...prev, t.id]));
    } catch (err) { toast(err.message, 'error'); }
  };
  return (
    <Modal title="Edit segments" onClose={onSaved}>
      {msg && <div className="error-box" role="alert">{msg}</div>}
      <div className="tag-picker">
        {all.data?.data.map((t) => (
          <button type="button" key={t.id} className={`tag ${t.color} pick ${sel.has(t.id) ? 'on' : ''}`} onClick={() => toggle(t.id)} aria-pressed={sel.has(t.id)}>
            {t.name}<span className="muted"> {t.customers}</span>
          </button>
        ))}
        {all.data && all.data.data.length === 0 && <p className="muted">No tags yet. Create the first one below.</p>}
      </div>
      <div className="row tag-new-row">
        <Field label="New tag">{(id) => <input id={id} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} placeholder="e.g. VIP" />}</Field>
        <button type="button" className="btn tag-add" onClick={createTag} disabled={!newName.trim()}>Create</button>
      </div>
      <div className="modal-actions"><button className="btn" onClick={onSaved}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save tags'}</button></div>
    </Modal>
  );
}

function Timeline({ base, reloadKey }) {
  const { data, error, loading } = useFetch(() => api(`${base}/timeline`), [base, reloadKey]);
  if (error) return <ErrorBox error={error} />;
  if (!data && loading) return <Spinner />;
  if (data && data.data.length === 0) return <Empty>No activity yet. Record a purchase or an interaction.</Empty>;
  return (
    <ul className="timeline">
      {data?.data.map((e) => (
        <li key={`${e.kind}${e.id}`}>
          <span className={`tl-dot ${e.kind}`} aria-hidden />
          <div className="tl-body">
            <div>{e.kind === 'purchase' && <b>{money(e.amount_cents)} · </b>}{e.title}</div>
            <div className="tl-meta">{label(e.kind)}{e.sub ? ` · ${label(e.sub)}` : ''} · {when(e.at)}{e.by ? ` · ${e.by}` : ''}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Invoice({ base, purchaseId, onClose }) {
  const { data: p, error } = useFetch(() => api(`${base}/purchases/${purchaseId}`), [base, purchaseId]);
  // Portal + .print-portal: the print stylesheet hides the whole app (#root) when this
  // marker is a sibling of it, so the PDF contains only the invoice.
  return createPortal(
    <div className="print-portal">
    <Modal title="Invoice" onClose={onClose} wide>
      {error && <ErrorBox error={error} />}
      {!p && !error && <Spinner />}
      {p && (
        <div>
          <div className="invoice">
            <div className="inv-head">
              <div><div className="inv-brand">Retail Chain</div><div className="muted small">{p.branch.name} · {p.branch.code}</div></div>
              <div className="r"><b>Invoice #{String(p.id).padStart(6, '0')}</b><div className="muted small">{when(p.purchased_at)}</div></div>
            </div>
            <div className="kv">
              <span>Billed to</span><p><b>{p.customer.name}</b>{p.customer.email ? ` · ${p.customer.email}` : ''}{p.customer.phone ? ` · ${p.customer.phone}` : ''}</p>
              <span>Payment</span><p>{p.payment_method === 'upi' ? 'UPI' : label(p.payment_method)}</p>
              <span>Recorded by</span><p>{p.created_by_name || '-'}</p>
            </div>
            {p.items.length > 0 ? (
              <table>
                <thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Unit price</th><th className="r">Amount</th></tr></thead>
                <tbody>{p.items.map((i) => <tr key={i.id}><td>{i.name}</td><td className="r">{i.qty}</td><td className="r">{money(i.unit_price_cents)}</td><td className="r">{money(i.qty * i.unit_price_cents)}</td></tr>)}</tbody>
              </table>
            ) : <p className="pre">{p.description || 'Purchase'}</p>}
            <div className="inv-total"><span>Total</span><b>{money(p.amount_cents)}</b></div>
            <p className="muted small">Thank you for shopping with us.</p>
          </div>
          <div className="modal-actions no-print"><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={() => window.print()}>Print / save as PDF</button></div>
        </div>
      )}
    </Modal>
    </div>,
    document.body,
  );
}

function Tab({ base, kind, reloadKey, renderRow, head }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useFetch(() => api(`${base}/${kind}${qs({ page, pageSize: 10 })}`), [base, kind, page, reloadKey]);
  return (
    <div>
      <ErrorBox error={error} retry={reload} />
      {!data && loading && <Spinner />}
      {data && (data.data.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
        <div className="table-wrap" tabIndex={0}><table><thead><tr>{head.map((h) => <th key={h} className={h === 'Amount' ? 'r' : ''}>{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>{data.data.map(renderRow)}</tbody></table></div>
      ))}
      <Pager data={data} onPage={setPage} />
    </div>
  );
}

export default function CustomerDetail({ portal }) {
  const { id } = useParams();
  const base = `/api/${portal}/customers/${id}`;
  const [tab, setTab] = useState('purchases');
  const [dlg, setDlg] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [k, setK] = useState(0);
  const { data: c, error, reload } = useFetch(() => api(base), [base]);
  const branches = useFetch(() => (portal === 'admin' ? api('/api/admin/branches') : Promise.resolve(null)), [portal]);
  const refresh = () => { setDlg(null); setK((x) => x + 1); reload(); };

  if (error?.status === 404) return <div className="card"><h1>Customer not found</h1><p className="muted">It may not exist, or it may belong to another branch.</p><Link to={`/${portal}/customers`}>Back to customers</Link></div>;
  if (error && !c) return <ErrorBox error={error} retry={reload} />;
  if (!c) return <Spinner />;
  return (
    <div>
      <div className="crumbs"><Link to={`/${portal}/customers`}>← Customers</Link></div>
      <div className="page-head">
        <div><h1>{c.name} <TierBadge tier={c.tier} /> <HealthBadge health={c.health} /> <Badge value={c.status} /></h1>
          <div className="muted">{[c.email, c.phone, c.city].filter(Boolean).join(' · ')}{portal === 'admin' && ` · ${c.branch_name}`}</div>
          <div className="tagline"><TagPills tags={c.tags} /><button className="btn small" onClick={() => setDlg('tags')}>Edit segments</button></div></div>
        <button className="btn" onClick={() => setDlg('edit')}>Edit</button>
      </div>
      {c.status === 'active' && c.health && (
        <div className={`card nba h-${c.health}`} role="note">
          <span className="nba-label">Next best action</span>
          <p><b>{HEALTH_LABELS[c.health]}</b>: {HEALTH_ACTION[c.health]}</p>
          <span className="muted small">Why: {HEALTH_HINT[c.health].toLowerCase()}.</span>
        </div>
      )}
      <div className="stat-grid">
        <StatCard title="Total spent" value={money(c.total_spent_cents)} />
        <StatCard title="Orders" value={c.purchase_count} />
        <StatCard title="Last purchase" value={date(c.last_purchase_at)} />
        <StatCard title="Customer since" value={date(c.registered_at)} />
      </div>
      {(c.address || c.notes) && <div className="card"><div className="kv">{c.address && <><span>Address</span><p>{c.address}</p></>}{c.notes && <><span>Notes</span><p className="pre">{c.notes}</p></>}</div></div>}
      <div className="card flush">
        <div className="tabs">
          <div className="tablist" role="tablist">{[['purchases', 'Purchases'], ['interactions', 'Interactions'], ['followups', 'Follow-ups & inquiries'], ['timeline', 'Timeline']].map(([key, t]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{t}</button>)}</div>
          <span className="spacer" />
          {c.status !== 'active' && <span className="muted small">Inactive customer: new activity is blocked until reactivated.</span>}
          {tab !== 'timeline' && <button className="btn small primary" disabled={c.status !== 'active'} title={c.status !== 'active' ? 'Reactivate the customer to record new activity' : undefined} onClick={() => setDlg(tab)}>+ {tab === 'purchases' ? 'Purchase' : tab === 'interactions' ? 'Interaction' : 'Follow-up'}</button>}
        </div>
        <div className="tab-body">
          {tab === 'purchases' && <Tab base={base} kind="purchases" reloadKey={k} head={['Date', 'Items', 'Method', 'Amount', 'Recorded by', '']} renderRow={(p) => <tr key={p.id}><td>{when(p.purchased_at)}</td><td>{p.description || '-'}</td><td>{p.payment_method === 'upi' ? 'UPI' : label(p.payment_method)}</td><td className="r">{money(p.amount_cents)}</td><td>{p.created_by_name || '-'}</td><td className="actions"><button className="btn small" onClick={() => setInvoice(p.id)}>Invoice</button></td></tr>} />}
          {tab === 'timeline' && <Timeline base={base} reloadKey={k} />}
          {tab === 'interactions' && <Tab base={base} kind="interactions" reloadKey={k} head={['Date', 'Type', 'Summary', 'By']} renderRow={(i) => <tr key={i.id}><td>{dateTime(i.occurred_at)}</td><td><Badge value={i.type} tone="neutral" /></td><td className="pre">{i.summary}</td><td>{i.created_by_name || '-'}</td></tr>} />}
          {tab === 'followups' && <Tab base={base} kind="followups" reloadKey={k} head={['Due', 'Title', 'Kind', 'Priority', 'Status']} renderRow={(f) => <tr key={f.id}><td className={f.overdue ? 'warn' : ''}>{f.due_at ? date(f.due_at) : '-'}{f.overdue ? ' (overdue)' : ''}</td><td><b>{f.title}</b>{f.details && <div className="muted small pre">{f.details}</div>}</td><td>{label(f.kind)}</td><td><Badge value={f.priority} /></td><td><Badge value={f.status} /></td></tr>} />}
        </div>
      </div>
      {dlg === 'edit' && <CustomerForm portal={portal} initial={c} branches={branches.data?.data} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'purchases' && <PurchaseForm base={base} portal={portal} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'tags' && <TagsEditor base={base} tags={c.tags} onSaved={refresh} />}
      {invoice && <Invoice base={base} purchaseId={invoice} onClose={() => setInvoice(null)} />}
      {dlg === 'interactions' && <InteractionForm base={base} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'followups' && <FollowupForm base={base} portal={portal} branchId={c.branch_id} onClose={() => setDlg(null)} onSaved={refresh} />}
    </div>
  );
}
