import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useBranchManagers, useFetch } from '../components/hooks.js';
import { Badge, Empty, ErrorBox, Field, Modal, Pager, Spinner } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';
import { date, label } from '../format.js';

function Resolve({ item, portal, onClose, onSaved }) {
  const toast = useToast();
  const [status, setStatus] = useState(item.status); const [note, setNote] = useState(item.resolution_note || '');
  const [priority, setPriority] = useState(item.priority);
  const [assignedTo, setAssignedTo] = useState(item.assigned_to || '');
  const managers = useBranchManagers(portal, item.branch_id);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try { await api(`/api/${portal}/followups/${item.id}`, { method: 'PATCH', body: { status, priority, resolution_note: note, assigned_to: assignedTo || null } }); toast('Updated'); onSaved(); } catch (err) { setMsg(err.message); setBusy(false); }
  };
  return (
    <Modal title={item.title} onClose={onClose}>
      <form onSubmit={save}>
        {msg && <div className="error-box" role="alert">{msg}</div>}
        <p className="muted">{item.customer_name} · {label(item.kind)}{item.due_at && ` · due ${date(item.due_at)}`}</p>
        {item.details && <p className="pre">{item.details}</p>}
        <div className="row">
          <Field label="Status">{(id) => <select id={id} value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="done">Done</option><option value="cancelled">Cancelled</option></select>}</Field>
          <Field label="Priority">{(id) => <select id={id} value={priority} onChange={(e) => setPriority(e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>}</Field>
        </div>
        <Field label="Assign to">{(id) => <select id={id} value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}><option value="">Unassigned</option>{(managers.data?.data || []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</Field>
        <Field label="Resolution note">{(id) => <textarea id={id} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}

const COLUMNS = [['open', 'Open'], ['in_progress', 'In progress'], ['done', 'Done']];

function Board({ data, admin, onEdit, onMove, loading }) {
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null);
  const items = (data?.data || []).filter((x) => x.status !== 'cancelled');
  return (
    <div className={`kboard ${loading ? 'dim' : ''}`}>
      {COLUMNS.map(([st, name]) => {
        const col = items.filter((x) => x.status === st);
        return (
          <div key={st} className={`kcol ${over === st ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(st); }} onDragLeave={() => setOver((o) => (o === st ? null : o))}
            onDrop={(e) => { e.preventDefault(); setOver(null); if (dragId) onMove(dragId, st); setDragId(null); }}>
            <div className="kcol-head"><span>{name}</span><span className="muted">{col.length}</span></div>
            {col.map((x) => (
              <div key={x.id} className={`kcard ${x.overdue ? 'overdue' : ''}`} draggable
                onDragStart={(e) => { setDragId(x.id); e.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => { setDragId(null); setOver(null); }}
                onClick={() => onEdit(x)} role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') onEdit(x); }}>
                <div className="kcard-title">{x.title}</div>
                <div className="muted small">{x.customer_name}{admin ? ` · ${x.branch_name}` : ''}</div>
                <div className="kcard-meta">
                  <Badge value={x.priority} />
                  {x.due_at && <span className={x.overdue ? 'warn small' : 'muted small'}>{date(x.due_at)}{x.overdue ? ' · overdue' : ''}</span>}
                </div>
                {x.assigned_to_name && <div className="muted small">→ {x.assigned_to_name}</div>}
              </div>))}
            {col.length === 0 && <div className="kcol-empty">Nothing here</div>}
          </div>
        );
      })}
    </div>
  );
}

export default function Followups({ portal }) {
  const admin = portal === 'admin';
  const [f, setF] = useState({ status: 'active', kind: '', priority: '', overdue: false, mine: false, branch_id: '' });
  const [page, setPage] = useState(1);
  const [view, setView] = useState('board');
  const [edit, setEdit] = useState(null);
  const params = view === 'board' ? { ...f, status: '', page: 1, pageSize: 100 } : { ...f, page, pageSize: 25 };
  const { data, error, loading, reload } = useFetch(() => api(`/api/${portal}/followups${qs(params)}`), [JSON.stringify(params)]);
  const branches = useFetch(() => (admin ? api('/api/admin/branches') : Promise.resolve(null)), [admin]);
  const set = (k, v) => { setF({ ...f, [k]: v }); setPage(1); };
  const toast = useToast();
  const quick = async (item, status) => {
    try { await api(`/api/${portal}/followups/${item.id}`, { method: 'PATCH', body: { status } }); toast(status === 'done' ? 'Marked done' : 'Updated'); reload(); } catch (err) { toast(err.message, 'error'); }
  };
  const move = (id, status) => {
    const item = data?.data.find((x) => x.id === id);
    if (!item || item.status === status) return;
    quick(item, status);
  };
  return (
    <div>
      <div className="page-head"><h1>Follow-ups & inquiries</h1>
        <div className="seg-toggle" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'board'} className={view === 'board' ? 'active' : ''} onClick={() => setView('board')}>Board</button>
          <button type="button" role="tab" aria-selected={view === 'table'} className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>Table</button>
        </div>
      </div>
      <div className="filters">
        {view === 'table' && <label>Status <select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="active">Open / in progress</option><option value="">All</option><option value="done">Done</option><option value="cancelled">Cancelled</option></select></label>}
        <label>Kind <select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="">Both</option><option value="follow_up">Follow-ups</option><option value="inquiry">Inquiries</option></select></label>
        <label>Priority <select value={f.priority} onChange={(e) => set('priority', e.target.value)}><option value="">Any</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
        {admin && <label>Branch <select value={f.branch_id} onChange={(e) => set('branch_id', e.target.value)}><option value="">All</option>{branches.data?.data.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <label className="check"><input type="checkbox" checked={f.overdue} onChange={(e) => set('overdue', e.target.checked)} /> Overdue only</label>
        <label className="check"><input type="checkbox" checked={f.mine} onChange={(e) => set('mine', e.target.checked)} /> Assigned to me</label>
      </div>
      <ErrorBox error={error} retry={reload} />
      {view === 'board' && data && data.total > data.data.length && (
        <div className="notice" role="status">Showing the first {data.data.length} of {data.total} follow-ups. Switch to the table view to page through everything, including done and cancelled.</div>
      )}
      {view === 'board' && <Board data={data} admin={admin} onEdit={setEdit} onMove={move} loading={loading && !data} />}
      {view === 'table' && <div className="card flush">
        <div className="table-wrap" tabIndex={0}><table className={loading ? 'dim' : ''}>
          <thead><tr><th>Due</th><th>Title</th><th>Customer</th>{admin && <th>Branch</th>}<th>Priority</th><th>Status</th><th>Assigned</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data?.data.map((x) => (
            <tr key={x.id}>
              <td className={x.overdue ? 'warn' : ''}>{x.due_at ? date(x.due_at) : '-'}{x.overdue ? <div className="small">overdue</div> : null}</td>
              <td><b>{x.title}</b><div className="muted small">{label(x.kind)}</div></td>
              <td><Link to={`/${portal}/customers/${x.customer_id}`}>{x.customer_name}</Link></td>
              {admin && <td>{x.branch_name}</td>}
              <td><Badge value={x.priority} /></td><td><Badge value={x.status} /></td><td>{x.assigned_to_name || '-'}</td>
              <td className="actions">
                {['open', 'in_progress'].includes(x.status) ? <button className="btn small" onClick={() => quick(x, 'done')}>Done</button> : <button className="btn small" onClick={() => quick(x, 'open')}>Reopen</button>}
                <button className="btn small" onClick={() => setEdit(x)}>Details</button>
              </td>
            </tr>))}</tbody>
        </table></div>
        {!data && loading && <Spinner />}
        {data && data.data.length === 0 && <Empty>Nothing here. Nice and clear.</Empty>}
        <Pager data={data} onPage={setPage} />
      </div>}
      {edit && <Resolve item={edit} portal={portal} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
