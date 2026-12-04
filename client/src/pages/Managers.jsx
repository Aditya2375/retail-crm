import { useState } from 'react';
import { api } from '../api.js';
import { useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Spinner } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { dateTime } from '../format.js';

function Secret({ title, password, email, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <p>Share this temporary password with <b>{email}</b> securely. <b>It is shown only once</b> and they must change it at first sign-in.</p>
      <div className="secret"><code>{password}</code>
        <button className="btn small" onClick={async () => { try { await navigator.clipboard.writeText(password); setCopied(true); } catch { /* clipboard blocked */ } }}>{copied ? 'Copied' : 'Copy'}</button></div>
      <div className="modal-actions"><button className="btn primary" onClick={onClose}>I have saved it</button></div>
    </Modal>
  );
}

function ManagerForm({ initial, branches, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ name: initial?.name ?? '', email: initial?.email ?? '', branch_id: initial?.branch_id ?? '' });
  const [errors, setErrors] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErrors({}); setMsg('');
    const body = { name: f.name, email: f.email, branch_id: f.branch_id === '' ? null : Number(f.branch_id) };
    try {
      const res = await api(initial ? `/api/admin/managers/${initial.id}` : '/api/admin/managers', { method: initial ? 'PATCH' : 'POST', body });
      toast(initial ? 'Manager updated' : 'Manager created'); onSaved(res);
    } catch (err) { setErrors(err.fields || {}); setMsg(err.message); setBusy(false); }
  };
  return (
    <Modal title={initial ? 'Edit manager' : 'New manager'} onClose={onClose}>
      <form onSubmit={submit}>
        {msg && <div className="error-box" role="alert">{msg}</div>}
        <Field label="Full name *" error={errors.name}>{(id) => <input id={id} value={f.name} onChange={set('name')} maxLength={100} required />}</Field>
        <Field label="Email *" error={errors.email}>{(id) => <input id={id} type="email" value={f.email} onChange={set('email')} required />}</Field>
        <Field label="Assigned branch" error={errors.branch_id} hint="Without a branch the manager can sign in but sees no data.">{(id) => (
          <select id={id} value={f.branch_id} onChange={set('branch_id')}><option value="">Unassigned</option>
            {branches.filter((b) => b.status === 'active' || b.id === initial?.branch_id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>)}</Field>
        {initial && initial.branch_id !== (f.branch_id === '' ? null : Number(f.branch_id)) && <p className="field-hint">Changing the branch signs this manager out immediately.</p>}
        {!initial && <p className="field-hint">A secure temporary password is generated and shown once.</p>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

export default function Managers() {
  const { data, error, loading, reload } = useFetch(() => api('/api/admin/managers'), []);
  const branches = useFetch(() => api('/api/admin/branches'), []);
  const [dlg, setDlg] = useState(null);
  const [secret, setSecret] = useState(null);
  const toast = useToast();
  const toggle = async (m) => {
    if (m.active && !window.confirm(`Deactivate ${m.name}? They will be signed out immediately.`)) return;
    try { await api(`/api/admin/managers/${m.id}`, { method: 'PATCH', body: { active: !m.active } }); toast(m.active ? 'Manager deactivated' : 'Manager reactivated'); reload(); } catch (e) { toast(e.message, 'error'); }
  };
  const reset = async (m) => {
    if (!window.confirm(`Reset the password for ${m.name}? Their current sessions end.`)) return;
    try { const r = await api(`/api/admin/managers/${m.id}/reset-password`, { method: 'POST', body: {} }); setSecret({ title: 'Password reset', password: r.temporary_password, email: m.email }); reload(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div>
      <div className="page-head"><h1>Managers</h1><button className="btn primary" onClick={() => setDlg('new')}>+ New manager</button></div>
      <ErrorBox error={error} retry={reload} />
      <div className="card flush">
        <div className="table-wrap" tabIndex={0}><table>
          <thead><tr><th>Name</th><th>Branch</th><th>Last sign-in</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data?.data.map((m) => (
            <tr key={m.id}><td><b>{m.name}</b><div className="muted small">{m.email}</div></td>
              <td>{m.branch_name || <span className="warn">Unassigned</span>}</td><td>{m.last_login_at ? dateTime(m.last_login_at) : 'Never'}{m.must_change_password ? <div className="muted small">temporary password</div> : null}</td>
              <td><Badge value={m.active ? 'active' : 'inactive'} /></td>
              <td className="actions"><button className="btn small" onClick={() => setDlg(m)}>Edit / assign</button><button className="btn small" onClick={() => reset(m)}>Reset password</button><button className="btn small" onClick={() => toggle(m)}>{m.active ? 'Deactivate' : 'Reactivate'}</button></td></tr>))}</tbody>
        </table></div>
        {!data && loading && <Spinner />}
        {data && data.data.length === 0 && <Empty>No managers yet.</Empty>}
      </div>
      {dlg && branches.data && <ManagerForm initial={dlg === 'new' ? null : dlg} branches={branches.data.data} onClose={() => setDlg(null)}
        onSaved={(res) => { setDlg(null); reload(); if (res.temporary_password) setSecret({ title: 'Manager created', password: res.temporary_password, email: res.email }); }} />}
      {secret && <Secret {...secret} onClose={() => setSecret(null)} />}
    </div>
  );
}
