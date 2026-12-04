import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, qs } from '../api.js';

// "Seen" is remembered per account, so a second demo login still gets the offer once.
const key = (email) => `crm-tour-v1:${String(email).toLowerCase()}`;
export const tourSeen = (email) => { try { return localStorage.getItem(key(email)) === '1'; } catch { return true; } };
const markSeen = (email) => { try { localStorage.setItem(key(email), '1'); } catch { /* private mode */ } };

// A short guided tour: a small card docked at the bottom that walks through the five things worth seeing.
// It is not a modal, so the page behind stays visible and usable. Escape closes it.
export default function Tour({ portal, email, onClose }) {
  const nav = useNavigate();
  const [i, setI] = useState(0);
  const [sample, setSample] = useState(null);
  const ref = useRef(null);

  useEffect(() => { api(`/api/${portal}/customers${qs({ health: 'at_risk', status: 'active', sort: 'total_spent', dir: 'desc', pageSize: 1 })}`).then((r) => setSample(r.data[0] ?? null)).catch(() => {}); }, [portal]);

  const steps = [
    { title: 'Your chain at a glance', to: `/${portal}`, body: 'Chain pulse reads the numbers for you. Drag the simulator to see what winning back customers who drifted away is worth.' },
    { title: 'Who needs a call this week?', to: `/${portal}/customers?health=at_risk&status=active`, body: 'Every customer carries a health badge worked out from how recently and how often they buy. Tick the box in the header to select everyone shown, then press Win-back call. It queues one follow-up each.' },
    { title: 'Know the next move', to: sample ? `/${portal}/customers/${sample.id}` : `/${portal}/customers`, body: 'Each customer page ends the guesswork with a plain next best action, the rule behind it, their full timeline and a printable invoice for every purchase.' },
    { title: 'Do customers come back?', to: `/${portal}/reports`, body: 'The cohort heatmap shows, for each sign-up month, how many bought again in the months after. Click a bar in the sales chart to drill into that month.' },
    { title: 'Find anything in a second', to: `/${portal}`, body: 'Press Ctrl K (or /) to search customers, follow-ups and products. Press ? for every keyboard shortcut, and t to flip dark mode.' },
  ];
  const s = steps[i];
  const last = i === steps.length - 1;

  // The tour starts on whatever page the user is on; it only navigates once they move to another step.
  const moved = useRef(false);
  useEffect(() => { if (!moved.current) { moved.current = true; return; } nav(s.to); }, [i, s.to]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ref.current?.focus(); }, [i]);
  const close = () => { markSeen(email); onClose(); };
  useEffect(() => {
    const k = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Leave Escape to whatever else is open (search, a form dialog) or being typed into.
      if (e.target?.closest?.('input, textarea, select, [contenteditable], .modal, .modal-backdrop, .palette, [role="dialog"]:not(.tour)')) return;
      if (document.querySelector('.modal-backdrop, .palette-backdrop, .palette')) return;
      close();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  });

  return (
    <div className="tour" role="dialog" aria-label="Guided tour" aria-describedby="tour-body">
      <div className="tour-dots" aria-hidden>{steps.map((_, k) => <span key={k} className={k === i ? 'on' : k < i ? 'done' : ''} />)}</div>
      <h2 ref={ref} tabIndex={-1}>{s.title}</h2>
      <p id="tour-body">{s.body}</p>
      <div className="tour-actions">
        <button className="btn small" onClick={close}>Skip tour</button>
        <span className="spacer" />
        {i > 0 && <button className="btn small" onClick={() => setI(i - 1)}>Back</button>}
        <button className="btn small primary" onClick={() => (last ? close() : setI(i + 1))}>{last ? 'Done' : `Next (${i + 1}/${steps.length})`}</button>
      </div>
    </div>
  );
}
