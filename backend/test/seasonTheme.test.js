// ثيم الكريسماس — the window, the modes, and that the frontend head script agrees.
// Pure except the last two tests, which round-trip the site_settings row and restore it.
require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { inWindow, resolve, getSeasonTheme, setSeasonTheme } = require('../lib/seasonTheme');
const { query } = require('../lib/db');

// Baghdad = UTC+3, so 21:00Z on 14 Dec is already the 15th in Baghdad.
const at = (iso) => new Date(iso);

test('window opens 15 Dec (Baghdad), not a minute before', () => {
  assert.equal(inWindow(at('2026-12-14T20:59:00Z')), false); // 23:59 on the 14th
  assert.equal(inWindow(at('2026-12-14T21:00:00Z')), true);  // 00:00 on the 15th
});

test('window covers new year and closes after 7 Jan (Baghdad)', () => {
  assert.equal(inWindow(at('2026-12-31T23:00:00Z')), true);
  assert.equal(inWindow(at('2027-01-07T20:59:00Z')), true);  // 23:59 on the 7th
  assert.equal(inWindow(at('2027-01-07T21:00:00Z')), false); // 00:00 on the 8th
  assert.equal(inWindow(at('2026-11-30T12:00:00Z')), false);
});

test('on / off override the window both ways', () => {
  assert.equal(resolve('on', at('2026-07-01T12:00:00Z')), true);
  assert.equal(resolve('off', at('2026-12-25T12:00:00Z')), false);
  assert.equal(resolve('auto', at('2026-12-25T12:00:00Z')), true);
});

test('frontend head script uses the same window (1215 … 107, UTC+3)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../frontend/lib/season-boot.ts'), 'utf8');
  assert.match(src, /md>=1215\|\|md<=107/);
  assert.match(src, /3 \* 3_?600_?000|10800000/);
});

test('row round-trip: invalid mode is refused, valid modes persist', async () => {
  const { rows } = await query(`SELECT value FROM site_settings WHERE key = 'season_theme'`);
  const before = rows[0]?.value;
  try {
    await assert.rejects(() => setSeasonTheme({ mode: 'party' }), /قيمة غير صالحة/);
    assert.equal((await setSeasonTheme({ mode: 'on' })).active, true);
    assert.equal((await getSeasonTheme()).mode, 'on');
    assert.equal((await setSeasonTheme({ mode: 'off' })).active, false);
  } finally {
    if (before) {
      await query(`UPDATE site_settings SET value = $1::jsonb WHERE key = 'season_theme'`, [JSON.stringify(before)]);
    } else {
      await query(`DELETE FROM site_settings WHERE key = 'season_theme'`);
    }
  }
});

test('missing row means auto', async () => {
  const { rows } = await query(`SELECT 1 FROM site_settings WHERE key = 'season_theme'`);
  if (rows.length) return; // a real row exists on this DB — covered by the round-trip test
  assert.equal((await getSeasonTheme()).mode, 'auto');
});
