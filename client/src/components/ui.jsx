import { useEffect, useId, useRef } from 'react';
import { label } from '../format.js';

export function Modal({ title, onClose, children, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input,select,textarea,button')?.focus();
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close">×</button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label: text, error, hint, children }) {
  const id = useId();
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{text}</label>
      {typeof children === 'function' ? children(id) : children}
      {error ? <div className="field-error" role="alert">{error}</div> : hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}

export const Badge = ({ value, tone }) => <span className={`badge ${tone || value}`}>{label(value)}</span>;

export function Spinner() { return <div className="spinner" role="status" aria-label="Loading" />; }
export const Empty = ({ children }) => <div className="empty">{children}</div>;
export const ErrorBox = ({ error, retry }) => error ? (
  <div className="error-box" role="alert">{error.message || String(error)}{retry && <button className="btn small" onClick={retry}>Retry</button>}</div>
) : null;

export function Pager({ data, onPage }) {
  if (!data || data.totalPages <= 1) return data ? <div className="pager"><span>{data.total} result{data.total === 1 ? '' : 's'}</span></div> : null;
  return (
    <div className="pager">
      <span>{data.total} results · page {data.page} of {data.totalPages}</span>
      <div>
        <button className="btn small" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</button>
        <button className="btn small" disabled={data.page >= data.totalPages} onClick={() => onPage(data.page + 1)}>Next</button>
      </div>
    </div>
  );
}

export function StatCard({ title, value, sub, delta }) {
  return (
    <div className="stat">
      <div className="stat-title">{title}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-sub">
        {delta !== undefined && delta !== null && <span className={`delta ${delta >= 0 ? 'up' : 'down'}`}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%</span>}
        {delta === null && <span className="delta">new</span>}
        {sub && <span> {sub}</span>}
      </div>
    </div>
  );
}
