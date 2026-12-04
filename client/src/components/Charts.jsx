import { useState } from 'react';
import { moneyCompact, num } from '../format.js';

const W = 640, H = 220, P = { l: 52, r: 12, t: 12, b: 28 };

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// Hand-drawn SVG charts: no chart library, so there is nothing to patch and it stays tiny.
export function BarChart({ points, valueKey, format = num, color = 'var(--accent)', label, onPick }) {
  const [hover, setHover] = useState(null);
  const max = niceMax(Math.max(0, ...points.map((p) => p[valueKey])));
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const bw = iw / Math.max(points.length, 1);
  const every = Math.ceil(points.length / 8);
  const empty = points.every((p) => !p[valueKey]);
  return (
    <div className="chart" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height="220">
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = P.t + ih * (1 - t);
          return <g key={t}><line x1={P.l} x2={W - P.r} y1={y} y2={y} className="grid" /><text x={P.l - 6} y={y + 4} textAnchor="end" className="axis">{format(max * t)}</text></g>;
        })}
        {points.map((p, i) => {
          const h = (p[valueKey] / max) * ih;
          const x = P.l + i * bw;
          return (
            <g key={p.period} className={onPick ? 'pickable' : ''} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onClick={onPick ? () => onPick(p.period) : undefined}>
              <rect x={x} y={P.t} width={bw} height={ih} fill="transparent" />
              <rect x={x + bw * 0.12} y={P.t + ih - h} width={Math.max(bw * 0.76, 1)} height={h} rx={Math.min(3, bw / 4)} fill={color} opacity={hover === null || hover === i ? 1 : 0.55} />
              {i % every === 0 && <text x={x + bw / 2} y={H - 8} textAnchor="middle" className="axis">{p.period.slice(points.length > 12 && p.period.length === 10 ? 5 : 0)}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && <div className="chart-tip">{points[hover].period}: <b>{format(points[hover][valueKey])}</b></div>}
      {empty && <div className="chart-empty">No data in this period</div>}
    </div>
  );
}

export const RevenueChart = ({ points, onPick }) => <BarChart points={points} valueKey="revenue_cents" format={moneyCompact} label="Revenue over time" onPick={onPick} />;
export const AcquisitionChart = ({ points, onPick }) => <BarChart points={points} valueKey="new_customers" color="var(--accent-2)" label="New customers over time" onPick={onPick} />;
