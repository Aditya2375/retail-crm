import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setCsrf, setUnauthorizedHandler } from './api.js';
import { setTz } from './format.js';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

// Set when a signed-in session dies under us (401 on a normal request); the login page shows
// a one-time notice for it. An explicit sign-out or a first visit never sets it.
let expired = false;
export const takeSessionExpired = () => { const e = expired; expired = false; return e; };

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const apply = useCallback((res) => { setCsrf(res?.csrfToken ?? null); setUser(res?.user ?? null); if (res?.timezone) setTz(res.timezone); }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { setCsrf(null); setUser((u) => { if (u) expired = true; return null; }); });
    api('/api/auth/me', { quiet401: true }).then(apply).catch(() => apply(null)).finally(() => setReady(true));
  }, [apply]);

  const value = useMemo(() => ({
    user, ready,
    login: async (portal, email, password) => { const r = await api(`/api/auth/${portal}/login`, { method: 'POST', body: { email, password }, quiet401: true }); apply(r); return r.user; },
    logout: async () => { try { await api('/api/auth/logout', { method: 'POST' }); } finally { apply(null); } },
    refresh: async () => apply(await api('/api/auth/me')),
  }), [user, ready, apply]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
