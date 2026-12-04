// Theme: light/dark, persisted per device, default follows the OS.
const KEY = 'crm-theme';
export function getTheme() {
  const saved = localStorage.getItem(KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export function applyTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem(KEY, t); }
export function toggleTheme() { const next = getTheme() === 'dark' ? 'light' : 'dark'; applyTheme(next); return next; }
export function initTheme() { applyTheme(getTheme()); }
