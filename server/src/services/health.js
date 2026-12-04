// Relationship health is COMPUTED from recency and frequency, never stored, like loyalty tiers.
// It answers "who needs a call this week?" and is the same rule in lists, filters, reports and bulk actions.
//
//   new      registered in the last 30 days
//   loyal    bought within 45 days AND has 4+ orders
//   active   last activity within 90 days
//   at_risk  last activity 91-180 days ago        <- the win-back queue
//   lost     nothing for more than 180 days
//
// "Last activity" is the latest purchase, or the registration date for someone who never bought.
export const HEALTHS = [
  { key: 'loyal', label: 'Loyal' },
  { key: 'active', label: 'Active' },
  { key: 'new', label: 'New' },
  { key: 'at_risk', label: 'At risk' },
  { key: 'lost', label: 'Lost' },
];
export const HEALTH_KEYS = HEALTHS.map((h) => h.key);
const DAY = 86_400_000;

// SQL expression over a last-purchase column, an order-count column and a registration column.
// The cut-offs are ISO strings built here from the clock (never from user input).
export function healthSql(lastCol, cntCol, regCol, nowMs = Date.now()) {
  const at = (days) => `'${new Date(nowMs - days * DAY).toISOString()}'`;
  const last = `COALESCE(${lastCol}, ${regCol})`;
  return `CASE WHEN ${regCol} >= ${at(30)} THEN 'new'
               WHEN ${last} >= ${at(45)} AND COALESCE(${cntCol},0) >= 4 THEN 'loyal'
               WHEN ${last} >= ${at(90)} THEN 'active'
               WHEN ${last} >= ${at(180)} THEN 'at_risk'
               ELSE 'lost' END`;
}

// JS twin, used by tests to check the SQL against the written rules.
export function healthOf({ lastAt, count, registeredAt }, nowMs = Date.now()) {
  const ageDays = (iso) => (nowMs - Date.parse(iso)) / DAY;
  if (ageDays(registeredAt) <= 30) return 'new';
  const sinceLast = ageDays(lastAt ?? registeredAt);
  if (sinceLast <= 45 && (count || 0) >= 4) return 'loyal';
  if (sinceLast <= 90) return 'active';
  if (sinceLast <= 180) return 'at_risk';
  return 'lost';
}
