import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { date, label } from '../format.js';

// The bell: overdue and due-today follow-ups. Refreshes on open and every 60 s.
export default function Notifications({ portal }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const ref = useRef(null);
  const load = () => api(`/api/${portal}/notifications`).then(setData).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, [portal]);
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const urgent = (data?.overdue ?? 0) + (data?.due_today ?? 0);
  return (
    <span ref={ref} className="rel">
      <button className="icon-btn" aria-label={`Notifications${urgent ? `, ${urgent} need attention` : ''}`} aria-expanded={open}
        onClick={() => { setOpen(!open); if (!open) load(); }}>
        <svg className="bell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9z"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>{urgent > 0 && <span className="bell-badge">{urgent > 99 ? '99+' : urgent}</span>}
      </button>
      {open && (
        <div className="notif-pop" role="menu">
          <div className="notif-head"><b>Needs attention</b><span className="muted small">{data ? `${data.overdue} overdue · ${data.due_today} due today · ${data.open_inquiries} open inquiries` : '…'}</span></div>
          {data && data.items.length === 0 && <div className="empty">All clear. Nothing overdue or due today.</div>}
          {data?.items.map((i) => (
            <Link key={i.id} className="notif-item" to={`/${portal}/customers/${i.customer_id}`} onClick={() => setOpen(false)}>
              <div>
                <div className="ni-title">{i.title}</div>
                <div className="ni-sub">{i.customer_name} · {label(i.kind)} · {i.overdue ? <span className="warn">overdue since {date(i.due_at)}</span> : `due ${date(i.due_at)}`}</div>
              </div>
            </Link>
          ))}
          {data && data.items.length > 0 && <div className="notif-foot"><Link className="btn small block" to={`/${portal}/followups`} onClick={() => setOpen(false)}>Open follow-ups</Link></div>}
        </div>
      )}
    </span>
  );
}
