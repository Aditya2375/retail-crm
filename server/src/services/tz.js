// Reports and "overdue" use the business's local day, not UTC. A fixed UTC offset is used
// (India has no daylight saving). Set REPORT_TZ_NAME / REPORT_TZ_OFFSET_MIN for another region.
export const tz = { name: 'Asia/Kolkata', offsetMin: 330 };
export function setTz(name, offsetMin) { tz.name = name; tz.offsetMin = Number(offsetMin); }
export const localDate = (ms = Date.now()) => new Date(ms + tz.offsetMin * 60_000).toISOString().slice(0, 10);
// SQLite modifier that shifts a stored UTC timestamp to local time, e.g. '+330 minutes'
export const shiftSql = () => `${tz.offsetMin >= 0 ? '+' : ''}${Number(tz.offsetMin)} minutes`;
