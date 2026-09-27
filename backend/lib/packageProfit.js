// backend/lib/packageProfit.js — «الربح لكل بكج»: THE profit figure since 2026-09-27.
//
// OWNER DECISION 2026-09-27: profit is no longer shop income minus the estimated cost model
// (lib/trueProfit.js). It is
//
//     profit = Σ packages sold × a fixed net per package the admin sets on /admin/costs
//
//   retail «المفرد»          12,000 IQD  (the owner's AVERAGE retail profit)
//   rep «عادي» full set       5,000
//   rep «ملكي» full set       7,000
//   rep order NOT a full set      0  — but COUNTED and shown («طلبات ممثل ناقصة»), so they
//                                      never silently vanish from the report.
//
// The nets live in ONE site_settings row, key `package_profit` (migration 115). Seeded with
// ON CONFLICT DO NOTHING, so a deploy — which re-applies db/schema.sql — never overwrites what
// the admin typed.
//
// ── THE UNITS, and why every one anchors on the SASH row ─────────────────────────────────────
// A set's price lives on its sash row in both writers (lib/fullSetOrder.js and
// orderController.configurePackage); the robe and cap rows carry ~0. Counting sash rows therefore
// counts sets, and it also sidesteps the retail `checkout_group_id` defect that is being fixed
// separately (retail packages whose pieces do not share a group).
//
//   retail       a billable sash row with wholesaler_approval IS NULL (billableOrderSql already
//                guarantees the student has no rep). A retail purchase with no sash row is 0.
//   rep_normal   a billable REP sash row carrying a set label AND «نوع الوشاح» = عادي
//   rep_royal    the same with «نوع الوشاح» = ملكي
//   rep_partial  a billable rep BUNDLE (counts.bundleKey) holding no rep_normal/rep_royal sash
//                row — including bundles with no sash at all. Decided per bundle over ALL its
//                billable rows, never per month: on the prod restore 3 sets have the sash in
//                July and the robe/cap in August, and a per-month bundle count read each as a
//                July set AND an August partial.
//
// The set label is «طقم كامل» (fullSetOrder.js). The first rep sets, 2026-06-25..28, were written
// by the old package path as «طقم: <package name>» («طقم: طقم التخرج») — same robe + cap + sash
// shape, set price on the sash — so that prefix counts as a set too. A piece sold on its own is
// labelled «قطعة: …» and never matches.
//
// ── DATES ────────────────────────────────────────────────────────────────────────────────────
// Exactly lib/trueProfit.js's months: `orders.created_at` in the SHOP month (Asia/Baghdad), the
// same resolveRange clamp, the current month flagged as still running. A set is dated by its
// sash row; a partial bundle by its first billable row.
//
// ⚠️ The billable predicate is counts.billableOrderSql — never a second definition.

const { query } = require('./db');
const { billableOrderSql, bundleKey, repRowSql, retailRowSql } = require('./counts');
const { resolveRange, currentMonth, monthList, monthOf } = require('./trueProfit');

const SETTING_KEY = 'package_profit';
const RATE_KEYS = ['retail', 'rep_normal', 'rep_royal'];
const UNIT_KEYS = [...RATE_KEYS, 'rep_partial'];
const DEFAULT_RATES = Object.freeze({ retail: 12000, rep_normal: 5000, rep_royal: 7000 });
// A net per package above a billion dinars is a typo, and the cap keeps count × net far inside
// Number.MAX_SAFE_INTEGER whatever the volume.
const MAX_RATE = 1_000_000_000;

const defaultDb = { query };

const isRate = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= MAX_RATE;

/** The admin's nets, key by key: a missing or broken key falls back to the owner's default. */
async function loadRates(db = defaultDb) {
  const r = await db.query(`SELECT value FROM site_settings WHERE key = $1`, [SETTING_KEY]);
  const v = r.rows[0]?.value || {};
  const out = {};
  for (const k of RATE_KEYS) out[k] = isRate(v[k]) ? v[k] : DEFAULT_RATES[k];
  return out;
}

/**
 * Validate a save. Every key is required; each must be a non-negative whole number of dinars.
 * A digit-only string is accepted (form fields send them); `null`, `true`, `''`, decimals,
 * negatives and anything past MAX_RATE are refused — never coerced to 0.
 * @returns {{ rates: object } | { error: string }}
 */
function parseRates(body) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  for (const k of RATE_KEYS) {
    let v = b[k];
    if (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) v = Number(v);
    if (!isRate(v)) return { error: 'صافي البكج لازم يكون رقم صحيح موجب بالدينار — للمفرد والعادي والملكي' };
    out[k] = v;
  }
  return { rates: out };
}

async function saveRates(rates, db = defaultDb) {
  await db.query(
    `INSERT INTO site_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTING_KEY, JSON.stringify(rates)]
  );
  return rates;
}

// A set label on this order row: «طقم كامل», or the June-2026 package path's «طقم: …».
const setLabelSql = (o) => `EXISTS (
  SELECT 1 FROM order_items i WHERE i.order_id = ${o}.id
     AND (i.label_snapshot = 'طقم كامل' OR i.label_snapshot LIKE 'طقم: %'))`;
const sashKindSql = (o, kind) => `EXISTS (
  SELECT 1 FROM order_items i WHERE i.order_id = ${o}.id
     AND i.label_snapshot = 'نوع الوشاح' AND btrim(i.customer_text) = '${kind}')`;

/** Raw unit counts per shop month in [from, to] (already-validated 'YYYY-MM' strings). */
async function countUnits({ from, to }, db = defaultDb) {
  const r = await db.query(
    `WITH billable AS (
       SELECT o.id, o.created_at, o.wholesaler_approval, p.type::text AS ptype, ${bundleKey('o')} AS bundle
         FROM orders o JOIN products p ON p.id = o.product_id
        WHERE ${billableOrderSql('o')}
     ),
     sash AS (
       SELECT b.bundle, b.created_at,
              CASE
                WHEN ${retailRowSql('b')} THEN 'retail'
                WHEN NOT ${setLabelSql('b')} THEN NULL
                WHEN ${sashKindSql('b', 'ملكي')} THEN 'rep_royal'
                WHEN ${sashKindSql('b', 'عادي')} THEN 'rep_normal'
              END AS unit
         FROM billable b
        WHERE b.ptype = 'sash'
     ),
     units AS (
       SELECT ${monthOf('created_at')} AS month, unit FROM sash WHERE unit IS NOT NULL
       UNION ALL
       SELECT ${monthOf('MIN(b.created_at)')}, 'rep_partial'
         FROM billable b
        WHERE ${repRowSql('b')}
          AND NOT EXISTS (SELECT 1 FROM sash s
                           WHERE s.bundle = b.bundle AND s.unit IN ('rep_normal', 'rep_royal'))
        GROUP BY b.bundle
     )
     SELECT month, unit, COUNT(*)::int AS n
       FROM units
      WHERE month BETWEEN $1 AND $2
      GROUP BY 1, 2`,
    [from, to]
  );
  const byMonth = new Map();
  for (const row of r.rows) {
    const m = byMonth.get(row.month) || Object.fromEntries(UNIT_KEYS.map((k) => [k, 0]));
    m[row.unit] = row.n;
    byMonth.set(row.month, m);
  }
  return byMonth;
}

function priced(month, inProgress, counts, rates) {
  const profit = Object.fromEntries(RATE_KEYS.map((k) => [k, counts[k] * rates[k]]));
  return {
    month,
    in_progress: inProgress,
    counts,
    profit,
    total: RATE_KEYS.reduce((a, k) => a + profit[k], 0),
  };
}

/**
 * The report /admin/costs, the dashboard card and «لولو الإدارة» all print.
 * `db` is anything with pg's `query(text, params)` — the pool by default, a transaction client
 * in tests (so fixtures never have to be committed).
 */
async function computePackageProfit({ from, to, now = new Date(), db = defaultDb } = {}) {
  const range = resolveRange(from, to, now);
  const { current } = currentMonth(now);
  const [rates, byMonth] = await Promise.all([loadRates(db), countUnits(range, db)]);
  const zero = () => Object.fromEntries(UNIT_KEYS.map((k) => [k, 0]));

  const months = monthList(range.from, range.to).map((m) =>
    priced(m, m === current, byMonth.get(m) || zero(), rates));

  const totalCounts = zero();
  for (const m of months) for (const k of UNIT_KEYS) totalCounts[k] += m.counts[k];
  const total = priced('total', months.some((m) => m.in_progress), totalCounts, rates);

  return { from: range.from, to: range.to, rates, months, total };
}

module.exports = {
  SETTING_KEY,
  RATE_KEYS,
  UNIT_KEYS,
  DEFAULT_RATES,
  loadRates,
  parseRates,
  saveRates,
  countUnits,
  computePackageProfit,
};
