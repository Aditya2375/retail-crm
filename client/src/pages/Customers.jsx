import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useDebounced, useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { date, money } from '../format.js';

export function CustomerForm({ portal, initial, branches, onSaved, onClose }) {
  const editing = !!initial;
  const base = `/api/${portal}/customers`;
  const [f, setF] = useState({
    name: initial?.name ?? '', email: initial?.email ?? '', phone: initial?.phone ?? '', address: initial?.address ?? '',
    city: initial?.city ?? '', notes: initial?.notes ?? '', status: initial?.status ?? 'active', branch_id: '', registered_at: initial?.registered_at?.slice(0, 10) ?? '',
  });
  const [errors, setErrors] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    const body = { name: f.name, email: f.email, phone: f.phone, address: f.address, city: f.city, notes: f.notes, status: f.status };
    if (f.registered_at && (!editing || f.registered_at !== initial.registered_at.slice(0, 10))) body.registered_at = f.registered_at;
    if (!editing && portal === 'admin') body.branch_id = Number(f.branch_id);
    try {
      const res = editing ? await api(`${base}/${initial.id}`, { method: 'PATCH', body }) : await api(base, { method: 'POST', body });
      toast(editing ? 'Customer updated' : 'Customer added'); onSaved(res);
    } catch (err) { setErrors(err.fields || {}); setMsg(err.message); setBusy(false); }
  };
  return (
    <Modal title={editing ? 'Edit customer' : 'Add customer'} onClose={onClose}>
      <form onSubmit={submit}>
        {msg && <div className="error-box" role="alert">{msg}</div>}
        {!editing && portal === 'admin' && (
          <Field label="Branch *" error={errors.branch_id}>{(id) => (
            <select id={id} value={f.branch_id} onChange={set('branch_id')} required>
              <option value="">Select a branch…</option>{branches?.filter((b) => b.status === 'active').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>)}</Field>
        )}
        <Field label="Full name *" error={errors.name}>{(id) => <input id={id} value={f.name} onChange={set('name')} maxLength={120} required />}</Field>
        <div className="row">
          <Field label="Email" error={errors.email}>{(id) => <input id={id} type="email" value={f.email} onChange={set('email')} maxLength={254} />}</Field>
          <Field label="Phone" error={errors.phone}>{(id) => <input id={id} type="tel" value={f.phone} onChange={set('phone')} />}</Field>
        </div>
        <p className="field-hint">An email or a phone number is required.</p>
        <div className="row">
          <Field label="City" error={errors.city}>{(id) => <input id={id} value={f.city} onChange={set('city')} maxLength={80} />}</Field>
          <Field label="Registered on" error={errors.registered_at}>{(id) => <input id={id} type="date" value={f.registered_at} max={new Date().toISOString().slice(0, 10)} onChange={set('registered_at')} />}</Field>
        </div>
        <Field label="Address" error={errors.address}>{(id) => <input id={id} value={f.address} onChange={set('address')} maxLength={300} />}</Field>
        <Field label="Notes" error={errors.notes}>{(id) => <textarea id={id} rows={3} value={f.notes} onChange={set('notes')} maxLength={2000} />}</Field>
        {editing && <Field label="Status" error={errors.status}>{(id) => <select id={id} value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></select>}</Field>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

const COLS = [['name', 'Name'], ['city', 'City'], ['registered_at', 'Registered'], ['purchase_count', 'Orders'], ['total_spent', 'Total spent'], ['last_purchase', 'Last purchase']];

export default function Customers({ portal }) {
  const admin = portal === 'admin';
  const [filters, setFilters] = useState({ q: '', status: '', branch_id: '', registered_from: '', registered_to: '', min_spent: '' });
  const [sort, setSort] = useState({ sort: 'registered_at', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const q = useDebounced(filters.q, 300);
  const params = { ...filters, q, ...sort, page, pageSize: 25 };
  const rangeBad = filters.registered_from && filters.registered_to && filters.registered_from > filters.registered_to;
  const { data, error, loading, reload } = useFetch(() => (rangeBad ? Promise.resolve(data) : api(`/api/${portal}/customers${qs(params)}`)), [JSON.stringify(params)]);
  const branches = useFetch(() => (admin ? api('/api/admin/branches') : Promise.resolve(null)), [admin]);
  const setF = (k) => (e) => { setFilters({ ...filters, [k]: e.target.value }); setPage(1); };
  const toggle = (key) => { setSort(sort.sort === key ? { sort: key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { sort: key, dir: key === 'name' || key === 'city' ? 'asc' : 'desc' }); setPage(1); };
  const hasFilter = Object.values(filters).some(Boolean);

  return (
    <div>
      <div className="page-head">
        <h1>Customers</h1>
        <div className="toolbar">
          {admin && <a className="btn" href={`/api/admin/customers/export.csv${qs({ ...filters, q, ...sort })}`}>Export CSV</a>}
          <button className="btn primary" onClick={() => setAdding(true)}>+ Add customer</button>
        </div>
      </div>
      <div className="filters">
        <label className="grow">Search <input type="search" placeholder="Name, email or phone" value={filters.q} onChange={setF('q')} maxLength={100} /></label>
        {admin && <label>Branch <select value={filters.branch_id} onChange={setF('branch_id')}><option value="">All</option>{branches.data?.data.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <label>Status <select value={filters.status} onChange={setF('status')}><option value="">Any</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <label>Registered from <input type="date" value={filters.registered_from} onChange={setF('registered_from')} /></label>
        <label>to <input type="date" value={filters.registered_to} onChange={setF('registered_to')} /></label>
        <label>Min spent (₹) <input type="number" min="0" step="100" value={filters.min_spent} onChange={setF('min_spent')} style={{ width: 110 }} /></label>
        {hasFilter && <button className="btn small" onClick={() => { setFilters({ q: '', status: '', branch_id: '', registered_from: '', registered_to: '', min_spent: '' }); setPage(1); }}>Clear</button>}
      </div>
      {rangeBad && <div className="error-box">"Registered from" must be on or before "to".</div>}
      <ErrorBox error={error} retry={reload} />
      <div className="card flush">
        <div className="table-wrap"><table className={loading ? 'dim' : ''}>
          <thead><tr>
            {COLS.map(([k, t]) => <th key={k} className={['purchase_count', 'total_spent'].includes(k) ? 'r' : ''}><button className="th-btn" onClick={() => toggle(k)} aria-label={`Sort by ${t}`}>{t}{sort.sort === k ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>)}
            {admin && <th>Branch</th>}<th>Status</th>
          </tr></thead>
          <tbody>{data?.data.map((c) => (
            <tr key={c.id}>
              <td><Link to={`/${portal}/customers/${c.id}`}><b>{c.name}</b></Link><div className="muted small">{c.email || c.phone}</div></td>
              <td>{c.city || '-'}</td><td>{date(c.registered_at)}</td><td className="r">{c.purchase_count}</td><td className="r">{money(c.total_spent_cents)}</td><td>{date(c.last_purchase_at)}</td>
              {admin && <td>{c.branch_name}</td>}<td><Badge value={c.status} /></td>
            </tr>))}</tbody>
        </table></div>
        {!data && loading && <Spinner />}
        {data && data.data.length === 0 && <Empty>{hasFilter ? 'No customers match these filters.' : 'No customers yet. Add the first one.'}</Empty>}
        <Pager data={data} onPage={setPage} />
      </div>
      {adding && <CustomerForm portal={portal} branches={branches.data?.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </div>
  );
}
