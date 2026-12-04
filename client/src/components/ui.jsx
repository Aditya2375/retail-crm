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

// A page of shimmering placeholders shown instead of a spinner when the layout is known.
export function Skeleton({ rows = 6 }) {
  return (
    <div className="card" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skel skel-row" />)}
    </div>
  );
}

// Progress bar drawn as SVG: width is an SVG attribute, not CSS, so the strict
// Content-Security-Policy (style-src 'self') never blocks it.
export function Progress({ pct, label }) {
  const v = Math.max(0, Math.min(100, Math.round(pct ?? 0)));
  return (
    <div>
      <div className={`progress-svg ${pct > 100 ? 'over' : ''}`} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label || 'Progress'}>
        <svg viewBox="0 0 100 8" preserveAspectRatio="none" width="100%" height="8">
          <rect x="0" y="0" width="100" height="8" rx="4" className="track" />
          <rect x="0" y="0" width={v} height="8" rx="4" className="fill" />
        </svg>
      </div>
      {label && <div className="progress-text">{label}</div>}
    </div>
  );
}

// Customer segment chips.
export const TagPills = ({ tags }) => (
  <span>{(tags || []).map((t) => <span key={t.id} className={`tag ${t.color}`}>{t.name}</span>)}</span>
);

export const HEALTH_LABELS = { loyal: 'Loyal', active: 'Active', new: 'New', at_risk: 'At risk', lost: 'Lost' };
export const HEALTH_HINT = { loyal: '4+ orders and bought within 45 days', active: 'Activity within 90 days', new: 'Registered in the last 30 days', at_risk: 'Nothing for 91 to 180 days', lost: 'Nothing for over 180 days' };
export const HEALTH_ACTION = {
  loyal: 'Thank them in person and offer early access to the next launch.',
  active: 'Keep the rhythm: mention what is new since their last visit.',
  new: 'Welcome call within the week and explain the loyalty tiers.',
  at_risk: 'Call this week. Ask what they need and offer a reason to visit.',
  lost: 'One gentle win-back message. If there is no reply, leave them be.',
};
export const HealthBadge = ({ health }) => health ? <span className={`badge h-${health}`} title={HEALTH_HINT[health]}>{HEALTH_LABELS[health]}</span> : null;

export const TierBadge = ({ tier }) => tier ? <span className={`badge ${tier}`}>{tier}</span> : null;
