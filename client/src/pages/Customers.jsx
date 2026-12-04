import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useDebounced, useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner, TagPills, TierBadge, HealthBadge, HEALTH_LABELS } from '../components/ui.jsx';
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
  const [phoneWarn, setPhoneWarn] = useState('');
  const toast = useToast();
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); if (k === 'phone') setPhoneWarn(''); };
  const submit = async (e, allowShared = false) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    const body = { name: f.name, email: f.email, phone: f.phone, address: f.address, city: f.city, notes: f.notes, status: f.status };
    if (allowShared) body.allow_shared_phone = true;
    if (f.registered_at && (!editing || f.registered_at !== initial.registered_at.slice(0, 10))) body.registered_at = f.registered_at;
    if (!editing && portal === 'admin') body.branch_id = Number(f.branch_id);
    try {
      const res = editing ? await api(`${base}/${initial.id}`, { method: 'PATCH', body }) : await api(base, { method: 'POST', body });
      toast(editing ? 'Customer updated' : 'Customer added'); onSaved(res);
    } catch (err) {
      if (err.code === 'PHONE_SHARED') { setPhoneWarn(err.fields?.phone || err.message); setBusy(false); return; }
      setErrors(err.fields || {}); setMsg(err.message); setBusy(false);
    }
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
        {phoneWarn && (
          <div className="warn-box" role="alert">
            <b>Shared phone number.</b> {phoneWarn}
            <div className="warn-actions"><button type="button" className="btn small" onClick={(e) => submit(e, true)} disabled={busy}>{busy ? 'Saving…' : 'Save anyway'}</button></div>
          </div>)}
        {editing && <Field label="Status" error={errors.status}>{(id) => <select id={id} value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></select>}</Field>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

const COLS = [['name', 'Name'], ['city', 'City'], ['registered_at', 'Registered'], ['purchase_count', 'Orders'], ['total_spent', 'Total spent'], ['last_purchase', 'Last purchase']];

function ImportModal({ portal, branches, onClose, onDone }) {
  const toast = useToast();
  const [text, setText] = useState(''); const [branchId, setBranchId] = useState('');
  const [busy, setBusy] = useState(false); const [result, setResult] = useState(null); const [msg, setMsg] = useState('');
  const admin = portal === 'admin';
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const body = { csv_text: text };
      if (admin) body.branch_id = Number(branchId);
      const r = await api(`/api/${portal}/customers/import`, { method: 'POST', body });
      setResult(r); if (r.created > 0) onDone();
    } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  };
  const downloadTemplate = () => {
    const blob = new Blob(['name,email,phone,city,address,notes\nAsha Rao,asha@example.com,+919876543210,Pune\n'], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'customers-template.csv'; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <Modal title="Import customers from CSV" onClose={onClose} wide>
      {msg && <div className="error-box" role="alert">{msg}</div>}
      {result ? (
        <div>
          <div className="info-box"><b>{result.created}</b> of {result.total} rows imported.{result.errors.length > 0 && ` ${result.errors.length} row(s) skipped.`}</div>
          {result.errors.length > 0 && (
            <div className="table-wrap" tabIndex={0}><table><thead><tr><th>Row</th><th>Name</th><th>Problem</th></tr></thead>
              <tbody>{result.errors.map((e, i) => <tr key={i}><td>{e.row}</td><td>{e.name || '-'}</td><td>{e.message}</td></tr>)}</tbody></table></div>
          )}
          <div className="modal-actions"><button className="btn primary" onClick={onClose}>Done</button></div>
        </div>
      ) : (
        <form onSubmit={submit}>
          <p className="field-hint">Columns: name (required), email, phone, city, address, notes. Up to 500 rows. Duplicates by email are skipped and reported. <button type="button" className="btn small" onClick={downloadTemplate}>Download template</button></p>
          {admin && (
            <Field label="Import into branch *">{(id) => (
              <select id={id} value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
                <option value="">Select a branch…</option>{branches?.filter((b) => b.status === 'active').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>)}</Field>
          )}
          <Field label="CSV content *">{(id) => <textarea id={id} rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder={'name,email,phone,city\nAsha Rao,asha@example.com,+919876543210,Pune'} required />}</Field>
          <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !text.trim() || (admin && !branchId)}>{busy ? 'Importing…' : 'Import'}</button></div>
        </form>
      )}
    </Modal>
  );
}

export default function Customers({ portal }) {
  const admin = portal === 'admin';
  const [filters, setFilters] = useState(() => {
    const h = new URLSearchParams(window.location.search).get('health');
    const st = new URLSearchParams(window.location.search).get('status');
    return { q: '', status: st === 'active' || st === 'inactive' ? st : '', branch_id: '', registered_from: '', registered_to: '', min_spent: '', tier: '', health: Object.hasOwn(HEALTH_LABELS, h) ? h : '', tag_id: '' };
  });
  const [sort, setSort] = useState({ sort: 'registered_at', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const q = useDebounced(filters.q, 300);
  const params = { ...filters, q, ...sort, page, pageSize: 25 };
  const rangeBad = filters.registered_from && filters.registered_to && filters.registered_from > filters.registered_to;
  const { data, error, loading, reload } = useFetch(() => (rangeBad ? Promise.resolve(data) : api(`/api/${portal}/customers${qs(params)}`)), [JSON.stringify(params)]);
  const branches = useFetch(() => (admin ? api('/api/admin/branches') : Promise.resolve(null)), [admin]);
  const tags = useFetch(() => api(`/api/${portal}/tags`), [portal]);
  const toast = useToast();
  const setF = (k) => (e) => { setFilters({ ...filters, [k]: e.target.value }); setPage(1); };
  const toggle = (key) => { setSort(sort.sort === key ? { sort: key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { sort: key, dir: key === 'name' || key === 'city' ? 'asc' : 'desc' }); setPage(1); };
  const hasFilter = Object.values(filters).some(Boolean);
  const clearFilters = () => { setFilters({ q: '', status: '', branch_id: '', registered_from: '', registered_to: '', min_spent: '', tier: '', health: '', tag_id: '' }); setPage(1); };

  const pageIds = data?.data.map((c) => c.id) ?? [];
  const allSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allSelected) pageIds.forEach((id) => next.delete(id)); else pageIds.forEach((id) => next.add(id));
    setSelected(next);
  };
  const toggleOne = (id) => { const next = new Set(selected); next.has(id) ? next.delete(id) : next.add(id); setSelected(next); };
  const bulk = async (action, tagId) => {
    if (action === 'winback' && selected.size > 10 && !window.confirm(`Create win-back follow-ups for up to ${selected.size} selected customers? Only those who are at risk or lost, and have none queued, will get one.`)) return;
    try {
      const r = await api(`/api/${portal}/customers/bulk`, { method: 'POST', body: { ids: [...selected], action, tag_id: tagId } });
      toast(action === 'winback' ? (r.updated ? `${r.updated} win-back follow-up(s) created, due in 2 days${r.skipped ? `. ${r.skipped} skipped (not at risk or lost, inactive, or already queued)` : ''}` : 'Nothing created: none of the selected are at risk or lost, or they are inactive or already queued') : `${r.matched} customer(s) updated`); setSelected(new Set()); reload(); tags.reload();
    } catch (err) { toast(err.message, 'error'); }
  };

  return (
    <div>
      <div className="page-head">
        <div><h1>Customers</h1><p className="lede">Every customer across {admin ? 'the whole chain' : 'your branch'}, with lifetime value, tiers and segments.</p></div>
        <div className="toolbar">
          {admin && <a className="btn" href={`/api/admin/customers/export.csv${qs({ ...filters, q, ...sort })}`}>Export CSV</a>}
          <button className="btn" onClick={() => setImporting(true)}>Import CSV</button>
          <button className="btn primary" onClick={() => setAdding(true)}>+ Add customer</button>
        </div>
      </div>
      <div className="filters">
        <label className="grow">Search <input type="search" placeholder="Name, email or phone" value={filters.q} onChange={setF('q')} maxLength={100} /></label>
        {admin && <label>Branch <select value={filters.branch_id} onChange={setF('branch_id')}><option value="">All</option>{branches.data?.data.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <label>Status <select value={filters.status} onChange={setF('status')}><option value="">Any</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
        <label>Tier <select value={filters.tier} onChange={setF('tier')}><option value="">Any</option><option value="platinum">Platinum</option><option value="gold">Gold</option><option value="silver">Silver</option><option value="bronze">Bronze</option></select></label>
        <label>Health <select value={filters.health} onChange={setF('health')}><option value="">Any</option>{Object.entries(HEALTH_LABELS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label>Tag <select value={filters.tag_id} onChange={setF('tag_id')}><option value="">Any</option>{tags.data?.data.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Registered from <input type="date" value={filters.registered_from} onChange={setF('registered_from')} /></label>
        <label>to <input type="date" value={filters.registered_to} onChange={setF('registered_to')} /></label>
        <label>Min spent (₹) <input type="number" min="0" step="100" value={filters.min_spent} onChange={setF('min_spent')} className="narrow" /></label>
        {hasFilter && <button className="btn small" onClick={clearFilters}>Clear</button>}
      </div>
      {rangeBad && <div className="error-box">"Registered from" must be on or before "to".</div>}
      <ErrorBox error={error} retry={reload} />
      {selected.size > 0 && (
        <div className="card bulk-bar" role="toolbar" aria-label="Bulk actions">
          <b>{selected.size} selected</b>
          <span className="spacer" />
          <button className="btn small primary" onClick={() => bulk('winback')} title="Creates one open follow-up per active customer, due in 2 days">Win-back call</button>
          <button className="btn small" onClick={() => bulk('deactivate')}>Deactivate</button>
          <button className="btn small" onClick={() => bulk('activate')}>Reactivate</button>
          <select defaultValue="" aria-label="Add tag to selected" onChange={(e) => { if (e.target.value) bulk('add_tag', Number(e.target.value)); e.target.value = ''; }}>
            <option value="" disabled>Add tag…</option>{tags.data?.data.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <button className="btn small" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      <div className="card flush">
        <div className="table-wrap" tabIndex={0}><table className={loading ? 'dim' : ''}>
          <thead><tr>
            <th><input type="checkbox" aria-label="Select all on page" checked={allSelected} onChange={toggleAll} /></th>
            {COLS.map(([k, t]) => <th key={k} className={['purchase_count', 'total_spent'].includes(k) ? 'r' : ''}><button className="th-btn" onClick={() => toggle(k)} aria-label={`Sort by ${t}`}>{t}{sort.sort === k ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>)}
            {admin && <th>Branch</th>}<th>Segments</th><th>Status</th>
          </tr></thead>
          <tbody>{data?.data.map((c) => (
            <tr key={c.id} className={selected.has(c.id) ? 'selected' : ''}>
              <td><input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} onChange={() => toggleOne(c.id)} /></td>
              <td><Link to={`/${portal}/customers/${c.id}`}><b>{c.name}</b></Link> <TierBadge tier={c.tier} /> <HealthBadge health={c.health} /><div className="muted small">{c.email || c.phone}</div></td>
              <td>{c.city || '-'}</td><td>{date(c.registered_at)}</td><td className="r">{c.purchase_count}</td><td className="r">{money(c.total_spent_cents)}</td><td>{date(c.last_purchase_at)}</td>
              {admin && <td>{c.branch_name}</td>}<td><TagPills tags={c.tags} /></td><td><Badge value={c.status} /></td>
            </tr>))}</tbody>
        </table></div>
        {!data && loading && <div className="table-wrap" tabIndex={0}><table><tbody>{Array.from({ length: 8 }, (_, i) => (
          <tr key={i}><td colSpan={10}><div className="skel-row skel" /></td></tr>))}</tbody></table></div>}
        {data && data.data.length === 0 && <Empty>{hasFilter ? 'No customers match these filters.' : 'No customers yet. Add the first one or import a CSV.'}</Empty>}
        <Pager data={data} onPage={setPage} />
      </div>
      {adding && <CustomerForm portal={portal} branches={branches.data?.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {importing && <ImportModal portal={portal} branches={branches.data?.data} onClose={() => setImporting(false)} onDone={reload} />}
    </div>
  );
}
