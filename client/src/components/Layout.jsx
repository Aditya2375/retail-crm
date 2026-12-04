import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { applyTheme, getTheme } from '../theme.js';
import SearchPalette from './SearchPalette.jsx';
import Notifications from './Notifications.jsx';
import Tour, { tourSeen } from './Tour.jsx';
import { Modal } from './ui.jsx';

const NAV = {
  admin: [
    ['/admin', 'Dashboard', true, 'g d'], ['/admin/customers', 'Customers', false, 'g c'], ['/admin/followups', 'Follow-ups', false, 'g f'],
    ['/admin/products', 'Products', false, 'g p'], ['/admin/reports', 'Reports', false, 'g r'],
    ['/admin/branches', 'Branches', false, 'g b'], ['/admin/managers', 'Managers', false, 'g m'], ['/admin/audit', 'Audit log', false, 'g a'],
  ],
  manager: [
    ['/manager', 'Dashboard', true, 'g d'], ['/manager/customers', 'Customers', false, 'g c'],
    ['/manager/followups', 'Follow-ups & inquiries', false, 'g f'], ['/manager/reports', 'Sales & performance', false, 'g r'],
  ],
};

function ShortcutsHelp({ onClose }) {
  const rows = [
    ['Ctrl/⌘ K or /', 'Search anything'], ['?', 'This help'], ['t', 'Toggle dark mode'],
    ['g then d', 'Dashboard'], ['g then c', 'Customers'], ['g then f', 'Follow-ups'], ['g then r', 'Reports'],
  ];
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <div className="shortcuts-list">{rows.map(([k, d]) => [<span key={k} className="kbd">{k}</span>, <span key={d} className="muted">{d}</span>])}</div>
    </Modal>
  );
}

export default function Layout({ portal }) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  // First visit on the synthetic demo accounts: offer the tour once. Real accounts only get the Tour button.
  const [tour, setTour] = useState(() => !tourSeen(user.email) && user.email.endsWith('@retailchain.test') && window.location.pathname === `/${user.role}`);
  const [theme, setTheme] = useState(getTheme());
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => {
    const hit = [...NAV[portal]].sort((a, b) => b[0].length - a[0].length).find(([to]) => loc.pathname === to || loc.pathname.startsWith(to + '/'));
    document.title = `${hit ? hit[1] : 'Retail CRM'} · Retail CRM`;
  }, [loc.pathname, portal]);
  useEffect(() => setOpen(false), [loc.pathname]);

  useEffect(() => {
    let pendingG = false;
    let gTimer = null;
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); return; }
      if (typing) return;
      if (e.key === '/') { e.preventDefault(); setPalette(true); return; }
      if (e.key === '?') { setHelp(true); return; }
      if (e.key === 't') { const next = theme === 'dark' ? 'light' : 'dark'; applyTheme(next); setTheme(next); return; }
      if (e.key === 'g') { pendingG = true; clearTimeout(gTimer); gTimer = setTimeout(() => { pendingG = false; }, 700); return; }
      if (pendingG) {
        pendingG = false; clearTimeout(gTimer);
        const dest = { d: `/${portal}`, c: `/${portal}/customers`, f: `/${portal}/followups`, r: `/${portal}/reports`,
          b: '/admin/branches', m: '/admin/managers', a: '/admin/audit', p: '/admin/products' }[e.key];
        if (dest && (!dest.startsWith('/admin') || portal === 'admin')) nav(dest);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); clearTimeout(gTimer); };
  }, [nav, portal, theme]);

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand">Retail CRM <span className="portal-tag">{portal === 'admin' ? 'Admin' : 'Manager'}</span></div>
        <nav>
          {NAV[portal].map(([to, text, end, hint]) => <NavLink key={to} to={to} end={end}>{text}{hint && <span className="kbd-hint">{hint}</span>}</NavLink>)}
        </nav>
        <div className="sidebar-foot">
          <div className="who"><b>{user.name}</b><span>{user.email}</span>{portal === 'manager' && <span className="branch-chip">{user.branch_name || 'No branch'}</span>}</div>
          <NavLink className="btn" to="/change-password">Change password</NavLink>
          <button className="btn" onClick={async () => { await logout(); nav(`/${portal}/login`); }}>Sign out</button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu" onClick={() => setOpen(true)} aria-label="Open menu">☰</button>
          <span className="topbar-title">{portal === 'admin' ? 'Chain administration' : user.branch_name || 'Branch'}</span>
          <span className="spacer" />
          <button className="search-trigger" onClick={() => setPalette(true)} aria-label="Search anything, Ctrl K">
            <span aria-hidden>⌕</span><span className="search-text">Search anything…</span><kbd>Ctrl K</kbd>
          </button>
          <button className="btn small tour-btn" onClick={() => setTour(true)}>Tour</button>
          <Notifications portal={portal} />
          <button className="icon-btn" onClick={() => { const next = theme === 'dark' ? 'light' : 'dark'; applyTheme(next); setTheme(next); }}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>{theme === 'dark' ? '☀' : '☾'}</button>
        </header>
        <main className="content"><Outlet /></main>
      </div>
      {tour && <Tour portal={portal} email={user.email} onClose={() => setTour(false)} />}
      {palette && <SearchPalette portal={portal} onClose={() => setPalette(false)} />}
      {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
    </div>
  );
}
