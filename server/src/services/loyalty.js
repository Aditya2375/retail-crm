// Loyalty tiers are COMPUTED from lifetime spend, never stored, so they are always correct
// after any purchase, import or correction. One definition used by lists, filters and reports.
export const TIERS = [
  { key: 'platinum', label: 'Platinum', min_cents: 20_000_000 }, // ₹2,00,000+
  { key: 'gold', label: 'Gold', min_cents: 5_000_000 }, //          ₹50,000+
  { key: 'silver', label: 'Silver', min_cents: 1_000_000 }, //       ₹10,000+
  { key: 'bronze', label: 'Bronze', min_cents: 0 }, //               everyone else
];

export const tierOf = (cents) => TIERS.find((t) => (cents || 0) >= t.min_cents).key;

// SQL twin of tierOf() over a spend expression (e.g. "p.total").
export const tierSql = (col) =>
  `CASE ${TIERS.filter((t) => t.min_cents > 0).map((t) => `WHEN COALESCE(${col},0) >= ${t.min_cents} THEN '${t.key}'`).join(' ')} ELSE 'bronze' END`;
