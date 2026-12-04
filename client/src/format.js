const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const inrCompact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 });
export const money = (cents) => inr.format((cents || 0) / 100);
export const moneyCompact = (cents) => inrCompact.format((cents || 0) / 100);
export const moneyWhole = (cents) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format((cents || 0) / 100);
export const num = (n) => new Intl.NumberFormat('en-IN').format(n || 0);
export const label = (s) => (s ? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');

// ---- timezone ----
// The server reports in a fixed reporting timezone (Asia/Kolkata) and sends its name
// with login / /api/auth/me. All timestamps are shown in that zone so what the user
// sees matches the reports, no matter where their device clock is set.
let tzName = 'Asia/Kolkata';
export const setTz = (name) => { tzName = name || 'Asia/Kolkata'; };
export const getTz = () => tzName;

// Date-only values (follow-up due dates, report range inputs) are stored as midnight
// UTC ("…T00:00:00.000Z"). They are shown in UTC so the stored day never shifts.
const DATE_ONLY = /T00:00:00\.000Z$/;

export const date = (iso) => {
  if (!iso) return '-';
  return new Intl.DateTimeFormat('en-IN', { timeZone: DATE_ONLY.test(iso) ? 'UTC' : tzName, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso));
};

export const dateTime = (iso) => {
  if (!iso) return '-';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tzName, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
};

// "YYYY-MM-DD" of a moment in the reporting timezone.
const ymdIn = (d, timeZone) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
};

export const todayStr = () => ymdIn(new Date(), tzName);
export const daysAgoStr = (n) => {
  const d = new Date(`${todayStr()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
// <input type="date"> value from a stored value: date-only values keep their day;
// real timestamps convert to the reporting zone's calendar day.
export const toDateInput = (iso) => {
  if (!iso) return '';
  return DATE_ONLY.test(iso) ? iso.slice(0, 10) : ymdIn(new Date(iso), tzName);
};

// Purchases recorded with just a date are stored as midnight UTC. Rendering that in IST
// shows a fake 05:30 time-of-day, so the midnight-UTC sentinel renders as a date only.
export const when = (iso) => (iso && iso.endsWith('T00:00:00.000Z') ? date(iso) : dateTime(iso));
