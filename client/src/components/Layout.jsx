import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';

const NAV = {
  admin: [
    ['/admin', 'Dashboard', true], ['/admin/branches', 'Branches'], ['/admin/managers', 'Managers'],
    ['/admin/customers', 'Customers'], ['/admin/followups', 'Follow-ups'], ['/admin/reports', 'Reports'], ['/admin/audit', 'Audit log'],
  ],
  manager: [
    ['/manager', 'Dashboard', true], ['/manager/customers', 'Customers'], ['/manager/followups', 'Follow-ups & inquiries'], ['/manager/reports', 'Sales & performance'],
  ],
};

export default function Layout({ portal }) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand">Retail CRM <span className="portal-tag">{portal === 'admin' ? 'Admin' : 'Manager'}</span></div>
        <nav>
          {NAV[portal].map(([to, text, end]) => <NavLink key={to} to={to} end={end}>{text}</NavLink>)}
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
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
