'use strict';
// lib/shopTime.localParts — midnight must read as minute 0, never 1440+.
//
// Prod runs Node 20, whose ICU renders midnight as «24» under `hour12: false`. 00:15 Baghdad came
// back as minute 1455, so «رسالة لولو» (staffEngagement.dayCloseDue) fired all through 00:xx as if
// it were the END of the new day and sent messages built from 15 minutes of data (2026-12-19).
// The laptop's Node 22 does not reproduce it, so the second test forces the «24» shape by hand.
const test = require('node:test');
const assert = require('node:assert/strict');
const { localParts } = require('../lib/shopTime');

test('00:15 Baghdad is minute 15 of the new date', () => {
  const p = localParts(new Date('2026-12-18T21:15:00Z'), 'Asia/Baghdad');
  assert.deepEqual(p, { date: '2026-12-19', minutes: 15 });
});

test('an ICU that still says «24» for midnight is folded back to 0', (t) => {
  const real = Intl.DateTimeFormat.prototype.formatToParts;
  t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts', function (d) {
    return real.call(this, d).map((p) => (p.type === 'hour' && p.value === '00' ? { ...p, value: '24' } : p));
  });
  const p = localParts(new Date('2026-12-18T21:15:00Z'), 'Asia/Baghdad');
  assert.equal(p.minutes, 15);
});

test('23:15 Baghdad is still minute 1395', () => {
  assert.equal(localParts(new Date('2026-12-18T20:15:00Z'), 'Asia/Baghdad').minutes, 1395);
});
