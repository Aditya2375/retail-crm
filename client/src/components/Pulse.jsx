import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { moneyWhole } from '../format.js';

// Eases a number toward its target. With reduced motion it just jumps.
function useCountUp(target, ms = 600) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setV(target); from.current = target; return undefined; }
    const start = performance.now(); const a = from.current; let raf;
    const tick = (t) => {
      const k = Math.min(1, (t - start) / ms); const e = 1 - (1 - k) ** 3;
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

const pct = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);

// Plain-language read of the numbers, plus a what-if slider. The assumption is stated on the card:
// a won-back customer is worth what they used to spend per quarter of being a customer.
export default function Pulse({ data, portal }) {
  const [rate, setRate] = useState(30);
  const risk = data.at_risk;
  const recovered = Math.round((risk.count * rate) / 100);
  const quarter = risk.count ? (risk.quarter_cents * rate) / 100 : 0;
  const shown = useCountUp(quarter);
  const change = pct(data.revenue_30_cents, data.revenue_prev_30_cents);
  const lines = [];
  if (data.orders_30 > 0) lines.push(<>Sales of <b>{moneyWhole(data.revenue_30_cents)}</b> in the last 30 days{change != null && <>, <b className={change >= 0 ? 'up' : 'down'}>{change >= 0 ? 'up' : 'down'} {Math.abs(change)}%</b> on the 30 days before</>}.</>);
  if (data.top_branch) lines.push(<><b>{data.top_branch.name}</b> brought in {data.top_branch.share_pct}% of it.</>);
  if (data.top_product) lines.push(<><b>{data.top_product.name}</b> sold the most, {data.top_product.units} units.</>);
  lines.push(<><b>{data.repeat_rate_pct}%</b> of customers who ever bought have bought more than once.</>);
  return (
    <section className="card pulse">
      <div className="card-head"><h2>Chain pulse</h2><span className="muted small">Worked out from your data, nothing typed in by hand</span></div>
      <div className="pulse-grid">
        <ul className="pulse-lines">{lines.map((l, k) => <li key={k}>{l}</li>)}</ul>
        <div className="sim">
          <span className="nba-label">Win-back simulator</span>
          {risk.count > 0 ? (
            <>
              <p className="sim-big">{moneyWhole(Math.round(shown))}<span className="muted small"> per quarter</span></p>
              <label className="sim-slider"><span>If we win back <b>{rate}%</b> of the {risk.count} at-risk customers ({recovered})</span>
                <input type="range" min="0" max="100" step="5" value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Share of at-risk customers won back" />
              </label>
              <p className="muted small">Estimate: each won-back customer spends what they used to per quarter. The {risk.count} at-risk customers have spent {moneyWhole(risk.lifetime_cents)} with us so far. <Link to={`/${portal}/customers?health=at_risk&status=active`}>Open the list</Link>.</p>
            </>
          ) : <p className="muted">Nobody is at risk right now.</p>}
        </div>
      </div>
    </section>
  );
}
