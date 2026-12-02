// ثيم رأس السنة 2027 — site_settings key 'season_theme' (المالك 2026-11-30).
// ✏️ بدأ «كريسماس أحمر»، ثم ميكسات نبيذية، والمالك اختار من الموكابات (نفس اليوم):
//    **شمباني وذهب** — ثيم واحد، فماكو اختيار ألوان.
//
// mode:
//   'auto' (default, also when the row is missing) — on inside the Baghdad window
//          15/12 → 7/1 inclusive, off outside it. It switches itself off; no deploy.
//   'on'   — forced on (preview before the 15th, or keep it past the 7th).
//   'off'  — forced off.
//
// It is DECORATION only: nothing here may gate an order, a price or a route. The
// storefront reads it from a public endpoint and paints `html[data-lolo-season="newyear"]`.
// ⚠️ The SAME window is duplicated in frontend/lib/season-boot.ts (the pre-paint head script
//    cannot wait for a fetch). Change one, change both — test/seasonTheme.test.js pins it.
const { query } = require('./db');

const KEY = 'season_theme';
const MODES = ['auto', 'on', 'off'];
const BAGHDAD_OFFSET_MS = 3 * 3600 * 1000; // Iraq has no DST

/** true when `at` falls inside 15 Dec → 7 Jan (Baghdad), both ends inclusive. */
function inWindow(at = new Date()) {
  const b = new Date(at.getTime() + BAGHDAD_OFFSET_MS);
  const md = (b.getUTCMonth() + 1) * 100 + b.getUTCDate();
  return md >= 1215 || md <= 107;
}

function resolve(mode, at = new Date()) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return inWindow(at);
}

async function getSeasonTheme(at = new Date()) {
  const { rows } = await query(`SELECT value FROM site_settings WHERE key = $1`, [KEY]);
  const v = rows[0]?.value || {};
  const mode = MODES.includes(v.mode) ? v.mode : 'auto';
  return { mode, active: resolve(mode, at), season: 'newyear' };
}

async function setSeasonTheme({ mode }) {
  if (!MODES.includes(mode)) {
    const err = new Error('قيمة غير صالحة');
    err.status = 400;
    throw err;
  }
  await query(
    `INSERT INTO site_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [KEY, JSON.stringify({ mode })]
  );
  return getSeasonTheme();
}

module.exports = { getSeasonTheme, setSeasonTheme, inWindow, resolve, MODES };
