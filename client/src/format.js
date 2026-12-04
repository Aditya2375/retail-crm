const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const inrCompact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 });
export const money = (cents) => inr.format((cents || 0) / 100);
export const moneyCompact = (cents) => inrCompact.format((cents || 0) / 100);
export const moneyWhole = (cents) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format((cents || 0) / 100);
export const num = (n) => new Intl.NumberFormat('en-IN').format(n || 0);
export const date = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-');
export const dateTime = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
export const label = (s) => (s ? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');
export const todayStr = () => new Date().toISOString().slice(0, 10);
export const daysAgoStr = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
// <input type="date"> value from an ISO timestamp
export const toDateInput = (iso) => (iso ? iso.slice(0, 10) : '');
