import { useState } from 'react';
import { api } from '../api.js';
import { useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Spinner } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { num } from '../format.js';

function BranchForm({ initial, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ code: initial?.code ?? '', name: initial?.name ?? '', city: initial?.city ?? '', address: initial?.address ?? '', phone: initial?.phone ?? '', status: initial?.status ?? 'active' });
  const [errors, setErrors] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    try {
      await api(initial ? `/api/admin/branches/${initial.id}` : '/api/admin/branches', { method: initial ? 'PATCH' : 'POST', body: f });
      toast(initial ? 'Branch updated' : 'Branch created'); onSaved();
    } catch (err) { setErrors(err.fields || {}); setMsg(err.message); setBusy(false); }
  };
  return (
    <Modal title={initial ? 'Edit branch' : 'New branch'} onClose={onClose}>
      <form onSubmit={submit}>
        {msg && <div className="error-box" role="alert">{msg}</div>}
        <div className="row">
          <Field label="Code *" error={errors.code} hint="e.g. BLR-01">{(id) => <input id={id} value={f.code} onChange={set('code')} maxLength={12} required />}</Field>
          <Field label="City *" error={errors.city}>{(id) => <input id={id} value={f.city} onChange={set('city')} maxLength={80} required />}</Field>
        </div>
        <Field label="Branch name *" error={errors.name}>{(id) => <input id={id} value={f.name} onChange={set('name')} maxLength={120} required />}</Field>
        <Field label="Address" error={errors.address}>{(id) => <input id={id} value={f.address} onChange={set('address')} maxLength={300} />}</Field>
        <div className="row">
          <Field label="Phone" error={errors.phone}>{(id) => <input id={id} type="tel" value={f.phone} onChange={set('phone')} />}</Field>
          <Field label="Status" error={errors.status}>{(id) => <select id={id} value={f.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></select>}</Field>
        </div>
        {f.status === 'inactive' && <p className="field-hint">Managers of an inactive branch cannot use the system until it is active again.</p>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

export default function Branches() {
  const { data, error, loading, reload } = useFetch(() => api('/api/admin/branches'), []);
  const [dlg, setDlg] = useState(null);
  return (
    <div>
      <div className="page-head"><h1>Branches</h1><button className="btn primary" onClick={() => setDlg('new')}>+ New branch</button></div>
      <ErrorBox error={error} retry={reload} />
      <div className="card flush">
        <div className="table-wrap"><table>
          <thead><tr><th>Code</th><th>Name</th><th>City</th><th>Phone</th><th className="r">Managers</th><th className="r">Customers</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.data.map((b) => (
            <tr key={b.id}><td><b>{b.code}</b></td><td>{b.name}<div className="muted small">{b.address}</div></td><td>{b.city}</td><td>{b.phone || '-'}</td>
              <td className="r">{num(b.manager_count)}</td><td className="r">{num(b.customer_count)}</td><td><Badge value={b.status} /></td>
              <td className="actions"><button className="btn small" onClick={() => setDlg(b)}>Edit</button></td></tr>))}</tbody>
        </table></div>
        {!data && loading && <Spinner />}
        {data && data.data.length === 0 && <Empty>No branches yet.</Empty>}
      </div>
      {dlg && <BranchForm initial={dlg === 'new' ? null : dlg} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); reload(); }} />}
    </div>
  );
}
