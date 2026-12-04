import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Field } from '../components/ui.jsx';
import { useToast } from '../components/Toast.jsx';

export default function ChangePassword() {
  const { user, ready, refresh, logout } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [cur, setCur] = useState(''); const [next, setNext] = useState(''); const [again, setAgain] = useState('');
  const [error, setError] = useState(''); const [fields, setFields] = useState({}); const [busy, setBusy] = useState(false);
  if (!ready) return null;
  if (!user) return <Navigate to="/" replace />;
  const submit = async (e) => {
    e.preventDefault(); setError(''); setFields({});
    if (next !== again) { setFields({ again: 'Passwords do not match' }); return; }
    setBusy(true);
    try {
      await api('/api/auth/change-password', { method: 'POST', body: { current_password: cur, new_password: next } });
      await refresh(); toast('Password changed'); nav(`/${user.role}`, { replace: true });
    } catch (err) { setError(err.message); setFields(err.fields || {}); } finally { setBusy(false); }
  };
  return (
    <main className="center-screen">
      <form className="card login" onSubmit={submit}>
        <h1>{user.must_change_password ? 'Set a new password' : 'Change password'}</h1>
        {user.must_change_password && <p className="muted">You signed in with a temporary password. Choose your own before continuing.</p>}
        {error && !Object.keys(fields).length && <div className="error-box" role="alert">{error}</div>}
        <Field label="Current password" error={fields.current_password}>{(id) => <input id={id} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />}</Field>
        <Field label="New password" error={fields.new_password} hint="At least 10 characters with upper case, lower case and a digit">{(id) => <input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />}</Field>
        <Field label="Repeat new password" error={fields.again}>{(id) => <input id={id} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required />}</Field>
        <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        <button type="button" className="btn block" onClick={async () => { await logout(); nav('/'); }}>Sign out</button>
      </form>
    </main>
  );
}
