import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useDebounced } from './hooks.js';
import { money } from '../format.js';

// Global search (Ctrl/Cmd+K or /): customers, open follow-ups and products in one box.
export default function SearchPalette({ portal, onClose }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 220);
  const [res, setRes] = useState(null);
  const [active, setActive] = useState(0);
  const nav = useNavigate();
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    setActive(0);
    if (dq.trim().length < 2) { setRes(null); return; }
    let live = true;
    api(`/api/${portal}/search?q=${encodeURIComponent(dq.trim())}`).then((r) => { if (live) setRes(r); }).catch(() => {});
    return () => { live = false; };
  }, [dq, portal]);

  const items = useMemo(() => {
    if (!res) return [];
    const out = [];
    for (const c of res.customers) out.push({ key: `c${c.id}`, group: 'Customers', title: c.name, sub: [c.email, c.phone, c.branch_name].filter(Boolean).join(' · '), to: `/${portal}/customers/${c.id}` });
    for (const f of res.followups) out.push({ key: `f${f.id}`, group: 'Follow-ups', title: f.title, sub: f.customer_name, to: `/${portal}/customers/${f.customer_id}` });
    for (const p of res.products) out.push({ key: `p${p.id}`, group: 'Products', title: p.name, sub: `${p.sku} · ${money(p.price_cents)}`, to: portal === 'admin' ? '/admin/products' : null });
    return out;
  }, [res, portal]);

  const go = (item) => { if (item.to) { onClose(); nav(item.to); } };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && items[active]) go(items[active]);
    else if (e.key === 'Escape') onClose();
  };

  let lastGroup = null;
  return (
    <div className="palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
          placeholder="Search customers, follow-ups, products…" aria-label="Search" />
        <div className="palette-results">
          {q.trim().length < 2 && <div className="empty">Type at least 2 characters.</div>}
          {q.trim().length >= 2 && res && items.length === 0 && <div className="empty">Nothing matches “{q}”.</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div key={`g${it.group}`} className="palette-group caps">{it.group}</div> : null;
            lastGroup = it.group;
            return (
              <div key={it.key}>
                {head}
                <button className={`palette-item ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => go(it)}>
                  <span>{it.title}</span><span className="pi-sub">{it.sub}</span>
                </button>
              </div>
            );
          })}
        </div>
        <div className="palette-foot"><span><span className="kbd">↑↓</span> move</span><span><span className="kbd">Enter</span> open</span><span><span className="kbd">Esc</span> close</span></div>
      </div>
    </div>
  );
}
