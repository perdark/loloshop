// pg-boss 10 on cron-parser 5 (see the note at the top of lib/queue.js). If the bridge is ever
// lost, every boss.schedule() throws and the nightly jobs stop — silently, because worker.js
// catches a failed registration on purpose.
const test = require('node:test');
const assert = require('node:assert');
require('../lib/queue');
// The copy pg-boss itself loads, not just the one this file would get.
const cronParser = require(require.resolve('cron-parser', { paths: [require.resolve('pg-boss')] }));

const fires = (cron, tz, now) =>
  cronParser.parseExpression(cron, { tz, currentDate: new Date(now) }).prev().getTime();

test('a Baghdad evening job fires at Baghdad time', () => {
  assert.strictEqual(
    new Date(fires('30 23 * * *', 'Asia/Baghdad', '2026-12-26T21:00:00Z')).toISOString(),
    '2026-12-26T20:30:00.000Z'
  );
});

test('no timezone means UTC-stable minutes, as the calligraphy sweep uses it', () => {
  assert.strictEqual(
    new Date(fires('*/5 * * * *', undefined, '2026-12-26T21:03:00Z')).toISOString(),
    '2026-12-26T21:00:00.000Z'
  );
});

test('a bad expression still throws', () => {
  assert.throws(() => cronParser.parseExpression('not a cron', {}));
});
