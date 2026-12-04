import { useCallback, useEffect, useRef, useState } from 'react';
import { api, qs } from '../api.js';

// Fetches on mount and whenever `deps` change. Ignores stale responses (fast typing / quick clicks).
export function useFetch(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const tick = useRef(0);
  const run = useCallback(() => {
    const my = ++tick.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then((data) => { if (my === tick.current) setState({ data, error: null, loading: false }); })
      .catch((error) => { if (my === tick.current) setState((s) => ({ data: s.data, error, loading: false })); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); return () => { tick.current++; }; }, [run]);
  return { ...state, reload: run };
}

// Active managers of one branch, for assign-to dropdowns. Managers always see their
// own branch (server reads it from the session); admins must pass the branch id.
export function useBranchManagers(portal, branchId) {
  return useFetch(
    () => (portal === 'admin'
      ? (branchId ? api(`/api/admin/managers${qs({ branch_id: branchId, active: true })}`) : Promise.resolve({ data: [] }))
      : api('/api/manager/branch/managers')),
    [portal, branchId],
  );
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
