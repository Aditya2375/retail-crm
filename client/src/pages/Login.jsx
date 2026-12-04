import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { takeSessionExpired, useAuth } from '../auth.jsx';
import { useToast } from '../components/Toast.jsx';
import { Field } from '../components/ui.jsx';
import { api } from '../api.js';

export default function Login({ portal }) {
  const { login, user, ready } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState([]);
  useEffect(() => { api('/api/auth/demo-accounts').then((r) => setDemo(r.accounts.filter((a) => a.role === portal))).catch(() => {}); }, [portal]);
  useEffect(() => { if (takeSessionExpired()) toast('Your session has expired. Please sign in again.', 'error'); }, [toast]);
  if (ready && user) return <Navigate to={user.must_change_password ? '/change-password' : `/${user.role}`} replace />;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const u = await login(portal, email.trim(), password);
      nav(u.must_change_password ? '/change-password' : `/${u.role}`, { replace: true });
    } catch (err) {
      setError(err.status === 400 ? 'Enter a valid email and your password.' : err.message);
    } finally { setBusy(false); }
  };
  return (
    <main className="center-screen">
      <form className="card login" onSubmit={submit} noValidate>
        <h1>{portal === 'admin' ? 'Admin sign in' : 'Manager sign in'}</h1>
        {error && <div className="error-box" role="alert">{error}</div>}
        <Field label="Email">{(id) => <input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}</Field>
        <Field label="Password">{(id) => <input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
        <button className="btn primary block" disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {demo.length > 0 && (
          <div className="demo-box">
            <span className="nba-label">Demo accounts (synthetic data)</span>
            <div className="demo-chips">{demo.map((a) => <button type="button" key={a.email} className="chip-btn" onClick={() => { setEmail(a.email); setPassword(a.password); }} title={a.email}>{a.role === 'admin' ? 'Admin' : `Manager`}{a.branch ? `, ${a.branch}` : ''}</button>)}</div>
            <span className="muted small">Choosing one only fills the email and password above. Press Sign in to continue.</span>
          </div>
        )}
        <p className="muted small"><Link to={portal === 'admin' ? '/manager/login' : '/admin/login'}>{portal === 'admin' ? 'Branch manager? Sign in here' : 'Administrator? Sign in here'}</Link></p>
      </form>
    </main>
  );
}
