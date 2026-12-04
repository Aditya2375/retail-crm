import { useState } from 'react';
import { api, qs } from '../api.js';
import { useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Spinner } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { money } from '../format.js';

function ProductForm({ initial, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    sku: initial?.sku ?? '',
    name: initial?.name ?? '',
    category: initial?.category ?? '',
    price: initial ? (initial.price_cents / 100).toFixed(2) : '',
    status: initial?.status ?? 'active',
  });
  const [errors, setErrors] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    try {
      const body = initial
        ? Object.fromEntries(Object.entries({
            sku: f.sku, name: f.name, category: f.category || null,
            price: Number(f.price), status: f.status,
          }).filter(([k, v]) => {
            const orig = { sku: initial.sku, name: initial.name, category: initial.category, price: initial.price_cents / 100, status: initial.status }[k];
            return v !== orig && !(v === null && orig === null);
          }))
        : { sku: f.sku, name: f.name, category: f.category || null, price: Number(f.price) };
      await api(initial ? `/api/admin/products/${initial.id}` : '/api/admin/products', { method: initial ? 'PATCH' : 'POST', body });
      toast(initial ? 'Product updated' : 'Product created');
      onSaved();
    } catch (err) { setErrors(err.fields || {}); setMsg(err.message); setBusy(false); }
  };
  return (
    <Modal title={initial ? 'Edit product' : 'New product'} onClose={onClose}>
      <form onSubmit={submit}>
        {msg && <div className="error-box" role="alert">{msg}</div>}
        <div className="row">
          <Field label="SKU *" error={errors.sku} hint="letters, digits, dashes">{(id) => <input id={id} value={f.sku} onChange={set('sku')} maxLength={40} required />}</Field>
          <Field label="Category" error={errors.category}>{(id) => <input id={id} value={f.category} onChange={set('category')} maxLength={60} />}</Field>
        </div>
        <Field label="Product name *" error={errors.name}>{(id) => <input id={id} value={f.name} onChange={set('name')} maxLength={120} required />}</Field>
        <div className="row">
          <Field label="Price (₹) *" error={errors.price}>{(id) => <input id={id} type="number" inputMode="decimal" step="0.01" min="0" value={f.price} onChange={set('price')} required />}</Field>
          {initial && <Field label="Status" error={errors.status}>{(id) => <select id={id} value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></select>}</Field>}
        </div>
        {f.status === 'inactive' && initial && <p className="field-hint">Inactive products disappear from the managers' picker; past purchases keep their name and price.</p>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

export default function Products() {
  const [q, setQ] = useState(''); const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useFetch(() => api(`/api/admin/products${qs({ q, status })}`), [q, status]);
  const [dlg, setDlg] = useState(null);
  return (
    <div>
      <div className="page-head"><h1>Product catalogue</h1><button className="btn primary" onClick={() => setDlg('new')}>+ New product</button></div>
      <div className="filters">
        <label>Search <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, SKU, category…" /></label>
        <label>Status <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      </div>
      <ErrorBox error={error} retry={reload} />
      <div className="card flush">
        <div className="table-wrap" tabIndex={0}><table className={loading ? 'dim' : ''}>
          <thead><tr><th>SKU</th><th>Name</th><th>Category</th><th className="r">Price</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data?.data.map((p) => (
            <tr key={p.id}><td><b>{p.sku}</b></td><td>{p.name}</td><td>{p.category || '-'}</td><td className="r">{money(p.price_cents)}</td>
              <td><Badge value={p.status} /></td>
              <td className="actions"><button className="btn small" onClick={() => setDlg(p)}>Edit</button></td></tr>))}</tbody>
        </table></div>
        {!data && loading && <Spinner />}
        {data && data.data.length === 0 && <Empty>No products match. Create the first one.</Empty>}
      </div>
      <p className="muted small">The catalogue is chain-wide. Managers pick from active products when recording a purchase; prices are snapshotted onto each sale, so later price changes never rewrite history.</p>
      {dlg && <ProductForm initial={dlg === 'new' ? null : dlg} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); reload(); }} />}
    </div>
  );
}
