import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { AcquisitionChart, RevenueChart } from '../components/Charts.jsx';
import { useFetch } from '../components/hooks.js';
import { Empty, ErrorBox, Spinner, StatCard, Badge, Progress, TierBadge } from '../components/ui.jsx';
import { daysAgoStr, label, money, moneyWhole, num, todayStr } from '../format.js';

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
  const err = summary.error || sales.error || acq.error || top.error || mix.error || perf.error || tiers.error || topProds.error;
  const reloadAll = () => [summary, sales, acq, top, mix, perf, tiers, topProds].forEach((x) => x.reload());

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
