import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useBranchManagers, useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner, StatCard } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { CustomerForm } from './Customers.jsx';
import { date, dateTime, label, money, toDateInput } from '../format.js';

function useSubmit(onDone) {
  const [errors, setErrors] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const submit = (fn) => async (e) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    try { await fn(); onDone(); } catch (err) { setErrors(err.fields || {}); setMsg(err.message); setBusy(false); }
  };
  return { errors, msg, busy, submit };
}

function PurchaseForm({ base, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ amount: '', payment_method: 'upi', description: '', purchased_at: '' });
  const s = useSubmit(() => { toast('Purchase recorded'); onSaved(); });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Record purchase" onClose={onClose}>
      <form onSubmit={s.submit(() => api(`${base}/purchases`, { method: 'POST', body: { amount: Number(f.amount), payment_method: f.payment_method, description: f.description, purchased_at: f.purchased_at || undefined } }))}>
        {s.msg && <div className="error-box" role="alert">{s.msg}</div>}
        <div className="row">
          <Field label="Amount (₹) *" error={s.errors.amount}>{(id) => <input id={id} type="number" inputMode="decimal" step="0.01" min="0.01" value={f.amount} onChange={set('amount')} required />}</Field>
          <Field label="Payment method" error={s.errors.payment_method}>{(id) => <select id={id} value={f.payment_method} onChange={set('payment_method')}><option value="upi">UPI</option><option value="card">Card</option><option value="cash">Cash</option><option value="other">Other</option></select>}</Field>
        </div>
        <Field label="Items / description" error={s.errors.description}>{(id) => <input id={id} value={f.description} onChange={set('description')} maxLength={300} />}</Field>
        <Field label="Date (leave blank for now)" error={s.errors.purchased_at}>{(id) => <input id={id} type="date" max={toDateInput(new Date().toISOString())} value={f.purchased_at} onChange={set('purchased_at')} />}</Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={s.busy || !f.amount}>{s.busy ? 'Saving…' : 'Save purchase'}</button></div>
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

function Tab({ base, kind, reloadKey, renderRow, head }) {
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useFetch(() => api(`${base}/${kind}${qs({ page, pageSize: 10 })}`), [base, kind, page, reloadKey]);
  return (
    <div>
      <ErrorBox error={error} retry={reload} />
      {!data && loading && <Spinner />}
      {data && (data.data.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
        <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h} className={h === 'Amount' ? 'r' : ''}>{h}</th>)}</tr></thead><tbody>{data.data.map(renderRow)}</tbody></table></div>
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
        <div><h1>{c.name} <Badge value={c.status} /></h1>
          <div className="muted">{[c.email, c.phone, c.city].filter(Boolean).join(' · ')}{portal === 'admin' && ` · ${c.branch_name}`}</div></div>
        <button className="btn" onClick={() => setDlg('edit')}>Edit</button>
      </div>
      <div className="stat-grid">
        <StatCard title="Total spent" value={money(c.total_spent_cents)} />
        <StatCard title="Orders" value={c.purchase_count} />
        <StatCard title="Last purchase" value={date(c.last_purchase_at)} />
        <StatCard title="Customer since" value={date(c.registered_at)} />
      </div>
      {(c.address || c.notes) && <div className="card"><div className="kv">{c.address && <><span>Address</span><p>{c.address}</p></>}{c.notes && <><span>Notes</span><p className="pre">{c.notes}</p></>}</div></div>}
      <div className="card flush">
        <div className="tabs" role="tablist">
          {[['purchases', 'Purchases'], ['interactions', 'Interactions'], ['followups', 'Follow-ups & inquiries']].map(([key, t]) => <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{t}</button>)}
          <span className="spacer" />
          {c.status !== 'active' && <span className="muted small">Inactive customer: new activity is blocked until reactivated.</span>}
          <button className="btn small primary" disabled={c.status !== 'active'} title={c.status !== 'active' ? 'Reactivate the customer to record new activity' : undefined} onClick={() => setDlg(tab)}>+ {tab === 'purchases' ? 'Purchase' : tab === 'interactions' ? 'Interaction' : 'Follow-up'}</button>
        </div>
        <div className="tab-body">
          {tab === 'purchases' && <Tab base={base} kind="purchases" reloadKey={k} head={['Date', 'Items', 'Method', 'Amount', 'Recorded by']} renderRow={(p) => <tr key={p.id}><td>{dateTime(p.purchased_at)}</td><td>{p.description || '-'}</td><td>{p.payment_method === 'upi' ? 'UPI' : label(p.payment_method)}</td><td className="r">{money(p.amount_cents)}</td><td>{p.created_by_name || '-'}</td></tr>} />}
          {tab === 'interactions' && <Tab base={base} kind="interactions" reloadKey={k} head={['Date', 'Type', 'Summary', 'By']} renderRow={(i) => <tr key={i.id}><td>{dateTime(i.occurred_at)}</td><td><Badge value={i.type} tone="neutral" /></td><td className="pre">{i.summary}</td><td>{i.created_by_name || '-'}</td></tr>} />}
          {tab === 'followups' && <Tab base={base} kind="followups" reloadKey={k} head={['Due', 'Title', 'Kind', 'Priority', 'Status']} renderRow={(f) => <tr key={f.id}><td className={f.overdue ? 'warn' : ''}>{f.due_at ? date(f.due_at) : '-'}{f.overdue ? ' (overdue)' : ''}</td><td><b>{f.title}</b>{f.details && <div className="muted small pre">{f.details}</div>}</td><td>{label(f.kind)}</td><td><Badge value={f.priority} /></td><td><Badge value={f.status} /></td></tr>} />}
        </div>
      </div>
      {dlg === 'edit' && <CustomerForm portal={portal} initial={c} branches={branches.data?.data} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'purchases' && <PurchaseForm base={base} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'interactions' && <InteractionForm base={base} onClose={() => setDlg(null)} onSaved={refresh} />}
      {dlg === 'followups' && <FollowupForm base={base} portal={portal} branchId={c.branch_id} onClose={() => setDlg(null)} onSaved={refresh} />}
    </div>
  );
}
