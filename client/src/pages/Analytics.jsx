import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { AcquisitionChart, RevenueChart } from '../components/Charts.jsx';
import Pulse from '../components/Pulse.jsx';
import { useFetch } from '../components/hooks.js';
import { Empty, ErrorBox, Spinner, StatCard, Badge, Progress, TierBadge, HEALTH_LABELS, HEALTH_HINT } from '../components/ui.jsx';
import { date, daysAgoStr, label, money, moneyWhole, num, todayStr } from '../format.js';

const HEALTH_ORDER = ['loyal', 'active', 'new', 'at_risk', 'lost'];

// One segmented bar (SVG attributes only, so the strict CSP is never needed) plus a legend that
// links straight to the filtered customer list.
function HealthBar({ rows, portal }) {
  const total = rows.reduce((n, r) => n + r.customers, 0);
  if (!total) return <Empty>No active customers yet.</Empty>;
  const by = Object.fromEntries(rows.map((r) => [r.health, r.customers]));
  let x = 0;
  return (
    <div>
      <svg className="health-bar" viewBox="0 0 1000 22" preserveAspectRatio="none" role="img" aria-label={HEALTH_ORDER.map((k) => `${HEALTH_LABELS[k]} ${by[k] ?? 0}`).join(', ')}>
        {HEALTH_ORDER.map((k) => {
          const w = ((by[k] ?? 0) / total) * 1000;
          const r = w > 0 ? <rect key={k} className={`hb h-${k}`} x={x} y="0" width={w} height="22" /> : null;
          x += w;
          return r;
        })}
      </svg>
      <ul className="health-legend">
        {HEALTH_ORDER.map((k) => (
          <li key={k}>
            <Link to={`/${portal}/customers?health=${k}&status=active`} title={HEALTH_HINT[k]}>
              <span className={`dot h-${k}`} aria-hidden /> <b>{(by[k] ?? 0).toLocaleString('en-IN')}</b> {HEALTH_LABELS[k]}
              <span className="muted small"> {Math.round(((by[k] ?? 0) / total) * 100)}%</span>
            </Link>
          </li>
        ))}
      </ul>
      {(by.at_risk ?? 0) > 0 && <p className="muted small">{by.at_risk} customer(s) are at risk. Open the list, select them and use <b>Win-back call</b> to queue a follow-up for each.</p>}
    </div>
  );
}

// Rows are sign-up months, columns are months since joining. Cell colour is a class (heat-0..heat-9).
function CohortHeatmap({ data }) {
  const cols = data.months;
  return (
    <div className="table-wrap" tabIndex={0}>
      <table className="heatmap">
        <caption className="sr-only">Percentage of each sign-up month's customers who bought in each following month</caption>
        <thead><tr><th scope="col">Joined</th><th scope="col" className="r">Customers</th>{Array.from({ length: cols }, (_, k) => <th scope="col" key={k} className="r">{k === 0 ? 'Month 0' : `+${k}`}</th>)}</tr></thead>
        <tbody>{data.cohorts.map((c) => (
          <tr key={c.month}>
            <th scope="row">{c.month}</th><td className="r">{c.size}</td>
            {Array.from({ length: cols }, (_, k) => {
              const cell = c.cells[k];
              if (!cell) return <td key={k} className="heat-none" aria-label="not reached yet" />;
              if (cell.pct == null) return <td key={k} className="r muted">-</td>;
              return <td key={k} className={`r heat heat-${Math.min(9, Math.floor(cell.pct / 10))}`} title={`${cell.bought} of ${c.size} bought`}>{cell.pct}%</td>;
            })}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const PRESETS = [['7 days', 6], ['30 days', 29], ['90 days', 89], ['12 months', 364]];

export default function Analytics({ portal, mode }) {
  const detailed = mode === 'reports';
  const admin = portal === 'admin';
  const base = `/api/${portal}`;
  const [from, setFrom] = useState(daysAgoStr(detailed ? 89 : 29));
  const [to, setTo] = useState(todayStr());
  const [granPick, setGran] = useState(detailed ? 'month' : 'day');
  const [branch, setBranch] = useState('');
  const rangeBad = from > to || !from || !to;
  const spanDays = rangeBad ? 0 : Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  const gran = spanDays > 366 ? 'month' : granPick;
  const p = { from, to, branch_id: admin ? branch : '' };

  const branches = useFetch(() => (admin ? api('/api/admin/branches') : Promise.resolve(null)), [admin]);
  const run = (path, extra = {}) => () => (rangeBad ? Promise.resolve(null) : api(`${base}/reports/${path}${qs({ ...p, ...extra })}`));
  const summary = useFetch(run('summary'), [from, to, branch]);
  const sales = useFetch(run('sales-trend', { granularity: gran }), [from, to, branch, gran]);
  const acq = useFetch(run('acquisition', { granularity: gran }), [from, to, branch, gran]);
  const top = useFetch(run('top-customers'), [from, to, branch]);
  const mix = useFetch(run('payment-mix'), [from, to, branch]);
  const tiers = useFetch(run('tiers'), [from, to, branch]);
  const health = useFetch(() => api(`${base}/reports/health${qs({ branch_id: admin ? branch : '' })}`), [base, admin, branch]);
  const cohorts = useFetch(() => (detailed ? api(`${base}/reports/cohorts${qs({ branch_id: admin ? branch : '' })}`) : Promise.resolve(null)), [base, admin, branch, detailed]);
  const queue = useFetch(() => (detailed ? Promise.resolve(null) : api(`${base}/customers${qs({ health: 'at_risk', status: 'active', sort: 'total_spent', dir: 'desc', pageSize: 5, branch_id: admin ? branch : '' })}`)), [base, detailed, admin, branch]);
  const pulse = useFetch(() => (detailed ? Promise.resolve(null) : api(`${base}/reports/insights${qs({ branch_id: admin ? branch : '' })}`)), [base, detailed, admin, branch]);
  const topProds = useFetch(run('top-products'), [from, to, branch]);
  const perf = useFetch(() => (admin && !rangeBad ? api(`/api/admin/reports/branches${qs({ from, to })}`) : Promise.resolve(null)), [admin, from, to]);

  const s = summary.data;
  const preset = (d) => { setFrom(daysAgoStr(d)); setTo(todayStr()); setGran(d > 100 ? 'month' : 'day'); };
  const drill = (period) => {
    if (period.length === 7) {
      const [y, m] = period.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      if (last > todayStr()) { setFrom(`${period}-01`); setTo(todayStr()); } else { setFrom(`${period}-01`); setTo(last); }
      setGran('day');
    } else { setFrom(period); setTo(period); setGran('day'); }
  };
  const err = summary.error || sales.error || acq.error || top.error || mix.error || perf.error || tiers.error || topProds.error || health.error || cohorts.error;
  const reloadAll = () => [summary, sales, acq, top, mix, perf, tiers, topProds, health, cohorts].forEach((x) => x.reload());

  return (
    <div>
      <div className="page-head">
        <h1>{detailed ? (admin ? 'Organisation reports' : 'Sales & performance') : 'Dashboard'}</h1>
        <div className="toolbar">
          {PRESETS.map(([t, d]) => <button key={t} className="btn small" onClick={() => preset(d)}>{t}</button>)}
        </div>
      </div>
      <div className="filters">
        <label>From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} min={from} max={todayStr()} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Group by <select value={gran} disabled={spanDays > 366} title={spanDays > 366 ? 'Ranges over a year are grouped by month' : ''} onChange={(e) => setGran(e.target.value)}><option value="day">Day</option><option value="month">Month</option></select></label>
        {admin && <label>Branch <select value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">All branches</option>{branches.data?.data.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
      </div>
      {rangeBad && <div className="error-box">Choose a valid date range ("from" must be on or before "to").</div>}
      <ErrorBox error={err} retry={reloadAll} />

      {!detailed && pulse.data && <Pulse data={pulse.data} portal={portal} />}

      <div className="stat-grid">
        <StatCard title="Revenue" value={s ? moneyWhole(s.current.revenue_cents) : '…'} delta={s?.change_pct.revenue} sub="vs previous period" />
        <StatCard title="Orders" value={s ? num(s.current.orders) : '…'} delta={s?.change_pct.orders} sub={s ? `avg ${money(s.current.avg_order_cents)}` : ''} />
        <StatCard title="New customers" value={s ? num(s.current.new_customers) : '…'} delta={s?.change_pct.new_customers} sub={s ? `${num(s.totals.total_customers)} total` : ''} />
        <StatCard title="Open follow-ups" value={s ? num(s.totals.open_followups) : '…'} sub={s ? `${num(s.totals.overdue_followups)} overdue · ${num(s.totals.open_inquiries)} inquiries` : ''} />
        {admin && !branch && <StatCard title="Active branches" value={s ? num(s.totals.active_branches) : '…'} sub={s ? `${num(s.totals.active_customers)} active customers` : ''} />}
      </div>

      {s?.target && s.target.target_cents != null && (
        <section className="card target-card">
          <div className="target-head"><h2>Monthly target · {s.target.month}</h2>
            <span className="muted">{moneyWhole(s.target.revenue_cents)} of {moneyWhole(s.target.target_cents)} · <b className={s.target.progress_pct >= 100 ? 'ok' : ''}>{s.target.progress_pct}%</b></span></div>
          <Progress pct={s.target.progress_pct} />
        </section>
      )}

      <div className="grid-2">
        <section className="card"><h2>Sales</h2>{sales.data ? <RevenueChart points={sales.data.points} onPick={drill} /> : <Spinner />}<p className="chart-hint muted small">Click a bar to zoom into that {gran === 'month' ? 'month' : 'day'}.</p></section>
        <section className="card"><h2>Customer acquisition</h2>{acq.data ? <AcquisitionChart points={acq.data.points} onPick={drill} /> : <Spinner />}</section>
      </div>

      <section className="card health-card">
        <div className="card-head"><h2>Relationship health</h2><span className="muted small">Active customers, by recency and frequency</span></div>
        {health.data ? <HealthBar rows={health.data.data} portal={portal} /> : <Spinner />}
      </section>

      {!detailed && queue.data && queue.data.data.length > 0 && (
        <section className="card">
          <div className="card-head"><h2>Win-back queue</h2><span className="muted small">At-risk customers with the most spend to win back</span></div>
          <div className="table-wrap" tabIndex={0}><table>
            <thead><tr><th>Customer</th><th className="r">Lifetime spend</th><th>Last purchase</th></tr></thead>
            <tbody>{queue.data.data.map((c) => (
              <tr key={c.id}><td><Link to={`/${portal}/customers/${c.id}`}>{c.name}</Link></td><td className="r">{money(c.total_spent_cents)}</td><td>{c.last_purchase_at ? date(c.last_purchase_at) : 'Never'}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="muted small"><Link to={`/${portal}/customers?health=at_risk&status=active`}>See all {queue.data.total} at-risk customers</Link>, then select them and use Win-back call.</p>
        </section>
      )}

      {detailed && (
        <section className="card">
          <div className="card-head"><h2>Cohort retention</h2><span className="muted small">Share of each sign-up month that bought again, by months since joining</span></div>
          {cohorts.data ? <CohortHeatmap data={cohorts.data} /> : <Spinner />}
        </section>
      )}

      {admin && (
        <section className="card">
          <h2>Branch performance</h2>
          {perf.data ? (
            <div className="table-wrap" tabIndex={0}><table>
              <thead><tr><th>#</th><th>Branch</th><th className="r">Revenue</th><th className="r">vs prev.</th><th className="r">Share</th><th className="r">Orders</th><th className="r">Avg order</th><th className="r">New cust.</th><th className="r">Customers</th><th className="r">Open f/u</th><th className="r">Overdue</th></tr></thead>
              <tbody>{perf.data.data.map((b) => (
                <tr key={b.id}><td>{b.rank}</td><td><b>{b.name}</b><div className="muted small">{b.code} · {b.city}{b.status === 'inactive' && ' · inactive'}</div></td>
                  <td className="r">{money(b.revenue_cents)}</td>
                  <td className="r">{b.revenue_change_pct === null ? 'new' : <span className={b.revenue_change_pct >= 0 ? 'delta up' : 'delta down'}>{b.revenue_change_pct >= 0 ? '▲' : '▼'} {Math.abs(b.revenue_change_pct)}%</span>}</td>
                  <td className="r">{b.revenue_share_pct}%</td><td className="r">{num(b.orders)}</td><td className="r">{money(b.avg_order_cents)}</td>
                  <td className="r">{num(b.new_customers)}</td><td className="r">{num(b.total_customers)}</td><td className="r">{num(b.open_followups)}</td><td className={`r ${b.overdue_followups ? 'warn' : ''}`}>{num(b.overdue_followups)}</td></tr>
              ))}</tbody>
            </table></div>
          ) : <Spinner />}
        </section>
      )}

      <div className="grid-2">
        <section className="card"><h2>Loyalty tiers</h2>
          {tiers.data ? (tiers.data.data.length ? (
            <div className="table-wrap" tabIndex={0}><table>
              <thead><tr><th>Tier</th><th className="r">Customers</th><th className="r">Lifetime value</th><th className="r">Avg LTV</th></tr></thead>
              <tbody>{tiers.data.data.map((t) => (
                <tr key={t.tier}><td><TierBadge tier={t.tier} /></td><td className="r">{num(t.customers)}</td>
                  <td className="r">{money(t.lifetime_value_cents)}</td>
                  <td className="r">{t.customers ? money(Math.round(t.lifetime_value_cents / t.customers)) : '-'}</td></tr>))}</tbody>
            </table></div>
          ) : <Empty>No customers yet.</Empty>) : <Spinner />}
          <p className="muted small">Platinum ₹2L+ · Gold ₹50k+ · Silver ₹10k+ · Bronze below, on lifetime spend.</p>
        </section>
        <section className="card"><h2>Top products</h2>
          {topProds.data ? (topProds.data.data.length ? (
            <div className="table-wrap" tabIndex={0}><table>
              <thead><tr><th>Product</th><th className="r">Units</th><th className="r">Orders</th><th className="r">Revenue</th></tr></thead>
              <tbody>{topProds.data.data.map((p, i) => (
                <tr key={p.product_id ?? p.name}><td>{i + 1}. {p.name}</td><td className="r">{num(p.units)}</td><td className="r">{num(p.orders)}</td><td className="r">{money(p.revenue_cents)}</td></tr>))}</tbody>
            </table></div>
          ) : <Empty>No catalogue sales in this period.</Empty>) : <Spinner />}
        </section>
      </div>

      <div className="grid-2">
        <section className="card"><h2>Top customers</h2>
          {top.data ? (top.data.data.length ? (
            <div className="table-wrap" tabIndex={0}><table><thead><tr><th>Customer</th>{admin && <th>Branch</th>}<th className="r">Orders</th><th className="r">Revenue</th></tr></thead>
              <tbody>{top.data.data.map((c) => <tr key={c.id}><td><Link to={`/${portal}/customers/${c.id}`}>{c.name}</Link></td>{admin && <td>{c.branch_name}</td>}<td className="r">{num(c.orders)}</td><td className="r">{money(c.revenue_cents)}</td></tr>)}</tbody></table></div>
          ) : <Empty>No purchases in this period.</Empty>) : <Spinner />}
        </section>
        <section className="card"><h2>Payment methods</h2>
          {mix.data ? (mix.data.data.length ? (
            <div className="table-wrap" tabIndex={0}><table><thead><tr><th>Method</th><th className="r">Orders</th><th className="r">Revenue</th></tr></thead>
              <tbody>{mix.data.data.map((m) => <tr key={m.payment_method}><td>{m.payment_method === 'upi' ? 'UPI' : label(m.payment_method)}</td><td className="r">{num(m.orders)}</td><td className="r">{money(m.revenue_cents)}</td></tr>)}</tbody></table></div>
          ) : <Empty>No purchases in this period.</Empty>) : <Spinner />}
        </section>
      </div>
    </div>
  );
}
