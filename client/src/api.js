// One place that talks to the backend. It attaches the CSRF token to every write and
// tells the app when the session has died (401) so the UI can bounce to the login page.
let csrf = null;
let onUnauthorized = () => {};
export const setCsrf = (t) => { csrf = t; };
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || (status === 403 ? 'That request was blocked. Please change what you typed and try again.' : status === 429 ? 'Too many requests. Wait a moment and try again.' : status >= 500 ? 'The server had a problem. Please try again.' : `Request failed (${status})`));
    this.status = status;
    this.code = body?.error?.code;
    this.fields = body?.error?.fields || {};
  }
}

export async function api(path, { method = 'GET', body, quiet401 = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, { error: { message: 'Cannot reach the server. Check your connection.' } });
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && !quiet401) onUnauthorized();
    throw new ApiError(res.status, data);
  }
  return data;
}

export const qs = (obj) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) if (v !== '' && v != null && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
