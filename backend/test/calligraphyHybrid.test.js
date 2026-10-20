'use strict';
// SmartAPI first, Gemini (OpenRouter) only for the names SmartAPI cannot do — owner 2026-10-20,
// docs/superpowers/specs/2026-10-20-calligraphy-drop-openrouter.md. This file proves the ROUTING:
// which provider draws a name when the spelling gate gives up, when the time budget runs out, and
// on a reroll — and that a budget abort really tears the request down and frees its slot.
//
// No network, no DB, no OpenRouter spend: global.fetch is faked for SmartAPI, openrouter's image
// functions are replaced, and lib/db.js is swapped for an in-memory stub BEFORE anything loads it.
process.env.SMARTAPI_RETRIES = '1';
// Long on purpose: the backoff test proves the budget interrupts the sleep, not that it is short.
process.env.SMARTAPI_BACKOFF_MS = '5000';
// ONE slot: a slot leaked by an aborted call would hang every later call in this file.
process.env.SMARTAPI_CONCURRENCY = '1';
process.env.SMARTAPI_KEY = process.env.SMARTAPI_KEY || 'test-key';
process.env.CALLIG_SPELL_CHECK = 'off';
process.env.CALLIG_AL_CHECK = 'off';
process.env.CALLIG_PROVIDER = 'smartapi';
delete process.env.CALLIG_FALLBACK;
delete process.env.CALLIG_SMARTAPI_BUDGET_SEC;
delete process.env.CALLIG_REROLL_PROVIDER;

const path = require('path');
const dbPath = path.join(__dirname, '..', 'lib', 'db.js');
const sqlLog = [];
let pendingRows = [];
let rerollRows = [];
const failedReasons = []; // the `error` written with every status='failed'
// Writes that matter to the timeout-strike loop are APPLIED to pendingRows, so running the engine
// twice over the «same» plate sees what the first run stored — the way the real table would.
const fakeQuery = async (sql, params = []) => {
  sqlLog.push(sql);
  if (/FROM calligraphy_plates WHERE job_id=\$1 AND status='pending'/.test(sql)) return { rows: pendingRows.slice(), rowCount: pendingRows.length };
  if (/^\s*SELECT \* FROM calligraphy_plates WHERE id=\$1/.test(sql)) return { rows: rerollRows, rowCount: rerollRows.length };
  if (/UPDATE calligraphy_plates SET error=\$2 WHERE id=\$1 AND status='pending'/.test(sql)) {
    for (const r of pendingRows) if (r.id === params[0]) r.error = params[1];
    return { rows: [], rowCount: 1 };
  }
  if (/UPDATE calligraphy_plates SET status='failed'/.test(sql)) {
    failedReasons.push(params[1]);
    pendingRows = pendingRows.filter((r) => r.id !== params[0]);
    return { rows: [], rowCount: 1 };
  }
  if (/calligraphy_spend_log/.test(sql)) return { rows: [{ spent: 0 }], rowCount: 0 };
  if (/COUNT\(\*\)::int total/.test(sql)) return { rows: [{ total: 1, done: 0, failed: 0, pending: 1 }], rowCount: 1 };
  if (/SUM\(cost_usd\)/.test(sql)) return { rows: [{ c: 0 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
};
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { query: fakeQuery, tx: async (fn) => fn({ query: fakeQuery }), pool: null } };

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const smartapi = require('../lib/smartapi');
const openrouter = require('../lib/openrouter');
const provider = require('../lib/calligraphyProvider');
const engine = require('../lib/calligraphyEngine');

// ─── fakes ──────────────────────────────────────────────────────────────────────────────────
const json = (status, obj) => ({ ok: status < 400, status, text: async () => JSON.stringify(obj), json: async () => obj });
const imageOk = (b64) => json(200, { output: [{ type: 'image_generation_call', result: b64 }], usage: { total_tokens: 30000 } });

async function blankB64() {
  const buf = await sharp({ create: { width: 200, height: 80, channels: 3, background: '#fff' } })
    .composite([{ input: Buffer.from('<svg width="200" height="80"><rect x="40" y="20" width="120" height="40" fill="#000"/></svg>') }])
    .png().toBuffer();
  return buf.toString('base64');
}

// SmartAPI over a fake fetch. Every call records the signal it was handed.
function stubFetch(handler) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    const call = { url: String(url), body: opts.body ? JSON.parse(opts.body) : null, signal: opts.signal };
    calls.push(call);
    if (!String(url).includes('smartapi.shop')) throw new Error(`unexpected network call: ${url}`);
    return handler(call);
  };
  return { calls, restore: () => { global.fetch = original; } };
}
// A request that never answers until it is aborted — what a 500-second SmartAPI draw looks like.
const hangUntilAborted = ({ signal }) => new Promise((_, reject) => {
  if (signal.aborted) { reject(new Error('aborted')); return; }
  signal.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })), { once: true });
});

// OpenRouter is never reached: its two image functions are replaced and counted.
function stubOpenRouter() {
  const saved = { generateImage: openrouter.generateImage, generateImageWithReference: openrouter.generateImageWithReference };
  const calls = [];
  const fake = async (opts) => {
    calls.push(opts);
    const buffer = await sharp({ create: { width: 300, height: 120, channels: 3, background: '#fff' } })
      .composite([{ input: Buffer.from('<svg width="300" height="120"><rect x="60" y="40" width="180" height="40" fill="#000"/></svg>') }])
      .png().toBuffer();
    return { buffer, cost: 0.067 };
  };
  openrouter.generateImage = fake;
  openrouter.generateImageWithReference = fake;
  return { calls, restore: () => Object.assign(openrouter, saved) };
}

// Env changes for one test; the FIRST value seen for each key is what is restored afterwards.
const envSnapshots = new WeakMap();
function setEnv(t, vars) {
  let before = envSnapshots.get(t);
  if (!before) {
    before = {};
    envSnapshots.set(t, before);
    t.after(() => {
      for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    });
  }
  for (const [k, v] of Object.entries(vars)) {
    if (!(k in before)) before[k] = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

const slotsIdle = () => {
  assert.equal(smartapi._internals.inFlight(), 0, 'no SmartAPI slot is still held');
  assert.equal(smartapi._internals.waiting(), 0, 'nobody is left in the slot queue');
};

// ─── a/b: the spelling gate gives up ──────────────────────────────────────────────────────────
async function droppedLetterDraws(t) {
  // Every draw misses the «ال» of الساعدي, so the pixel gate rejects all of them.
  const dropped = (await smartapi.textImage('حسين علي اساعدي')).toString('base64');
  setEnv(t, { CALLIG_SPELL_CHECK: undefined, CALLIG_SPELL_TRIES: '2' });
  return stubFetch(() => imageOk(dropped));
}

test('a) ERR_SPELLING + CALLIG_FALLBACK=openrouter → that name is drawn by Gemini', async (t) => {
  const f = await droppedLetterDraws(t);
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); });
  setEnv(t, { CALLIG_FALLBACK: 'openrouter' });
  const out = await provider.generatePlate({ text: 'حسين علي الساعدي', variant: 'front', ornament: 'none' });
  assert.equal(out.provider, 'openrouter');
  assert.equal(out.cost, 0.067);
  assert.equal(f.calls.length, 2, 'SmartAPI got its full spelling tries first');
  assert.equal(or.calls.length, 1, 'exactly one Gemini image for that one name');
  assert.ok(Buffer.isBuffer(out.buffer));
  slotsIdle();
});

test('b) ERR_SPELLING with the fallback off → the name fails with its Arabic reason (the workbench prints it)', async (t) => {
  const f = await droppedLetterDraws(t);
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); });
  await assert.rejects(
    provider.generatePlate({ text: 'حسين علي الساعدي', variant: 'front', ornament: 'none' }),
    (err) => err.code === 'ERR_SPELLING' && /حرف ناقص/.test(err.message) && err.provider === 'smartapi');
  assert.equal(or.calls.length, 0, 'OpenRouter is never paid without CALLIG_FALLBACK');
  assert.ok(!engine.INFRA_CODES.has('ERR_SPELLING'), 'a spelling failure retires the plate — it is about the name');
  slotsIdle();
});

// ─── c/d/e: the time budget ──────────────────────────────────────────────────────────────────
test('c) budget exceeded + fallback → the SmartAPI request is ABORTED and Gemini draws the name', async (t) => {
  const f = stubFetch(hangUntilAborted);
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); });
  setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: '0.05', CALLIG_FALLBACK: 'openrouter' });
  const t0 = Date.now();
  const out = await provider.generatePlate({ text: 'رتاج', ornament: 'none' });
  assert.ok(Date.now() - t0 < 2000, 'the budget, not the 180 s request timeout, ended it');
  assert.equal(out.provider, 'openrouter');
  assert.equal(f.calls.length, 1, 'an abort is never retried inside SmartAPI');
  assert.equal(f.calls[0].signal.aborted, true, 'fetch itself saw the abort — the request was torn down, not raced');
  assert.equal(or.calls.length, 1);
  slotsIdle();
});

test('d) budget exceeded, no fallback → ERR_SMARTAPI_TIMEOUT, and the engine leaves the plate PENDING', async (t) => {
  const f = stubFetch(hangUntilAborted);
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); });
  setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: '0.05' });

  await assert.rejects(provider.generatePlate({ text: 'رتاج', ornament: 'none' }),
    (err) => err.code === 'ERR_SMARTAPI_TIMEOUT' && err.provider === 'smartapi' && /طوّل/.test(err.message));
  assert.ok(engine.INFRA_CODES.has('ERR_SMARTAPI_TIMEOUT'));

  // The real engine path (processNextBatch → processSoloBatch) over the stubbed DB.
  pendingRows = [{ id: 'p1', job_id: 'j1', render_text: 'رتاج', variant: 'front', status: 'pending', ornament: 'none' }];
  sqlLog.length = 0;
  const res = await engine.processNextBatch('j1');
  assert.equal(res.error && res.error.code, 'ERR_SMARTAPI_TIMEOUT', 'surfaced like an outage');
  assert.equal(res.data.processed, 0);
  assert.equal(res.data.remaining, 1);
  assert.ok(!sqlLog.some((s) => /SET status='failed'/.test(s)), 'the plate was NOT retired as failed');
  assert.ok(!sqlLog.some((s) => /SET status='done'/.test(s)));
  assert.equal(or.calls.length, 0);
  slotsIdle();
});

test('e) the slot is released on abort — a QUEUED call leaves the queue, a RUNNING one frees its slot', async (t) => {
  const b64 = await blankB64();
  let mode = 'held';
  let releaseHeld = null;
  const f = stubFetch((call) => {
    if (mode === 'held') return new Promise((resolve) => { releaseHeld = () => resolve(imageOk(b64)); });
    if (mode === 'hang') return hangUntilAborted(call);
    return imageOk(b64);
  });
  t.after(f.restore);
  const holdTheSlot = async () => {
    mode = 'held'; releaseHeld = null;
    const p = provider.generatePlate({ text: 'رتاج', ornament: 'none' });
    while (!releaseHeld) await new Promise((r) => setImmediate(r));
    assert.equal(smartapi._internals.inFlight(), 1);
    return { p }; // boxed: an async function returning a bare promise would wait for it to settle
  };

  // A: no budget, holds the ONE slot until we let it go.
  let a = (await holdTheSlot()).p;

  // B: budgeted, queued behind A for 3× its budget — and NOT timed out, because the plate budget
  // only counts time a slot is held (the review finding: names died for the queue, not the draw).
  setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: '0.05' });
  let bSettled = false;
  const b = provider.generatePlate({ text: 'زينب', ornament: 'none' });
  b.then(() => { bSettled = true; }, () => { bSettled = true; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(bSettled, false, 'queue time is not budget time');
  assert.equal(smartapi._internals.waiting(), 1);
  assert.equal(f.calls.length, 1, 'B has not reached the wire yet');
  mode = 'ok';
  releaseHeld();
  assert.equal((await a).provider, 'smartapi');
  assert.equal((await b).provider, 'smartapi', 'B got the slot and drew inside its budget');
  slotsIdle();

  // A plain AbortSignal (no budget meter) is still an absolute deadline: a QUEUED call aborted by
  // it leaves the queue and never takes a slot.
  a = (await holdTheSlot()).p;
  await assert.rejects(
    smartapi.generatePlate({ text: 'زينب', prompt: 'p', signal: AbortSignal.timeout(50) }),
    (e) => e.code === 'ERR_SMARTAPI_TIMEOUT');
  assert.equal(smartapi._internals.waiting(), 0, 'the aborted waiter left the queue');
  assert.equal(smartapi._internals.inFlight(), 1, 'it took no slot');
  mode = 'ok';
  releaseHeld();
  assert.equal((await a).provider, 'smartapi', 'A was unaffected by the waiter timing out');
  slotsIdle();

  // C: budgeted, RUNNING on the wire when the budget ends.
  mode = 'hang';
  await assert.rejects(provider.generatePlate({ text: 'رتاج', ornament: 'none' }), (e) => e.code === 'ERR_SMARTAPI_TIMEOUT');
  assert.equal(f.calls.at(-1).signal.aborted, true);
  slotsIdle();

  // D: with ONE slot, a leaked slot would hang here forever.
  mode = 'ok';
  assert.equal((await provider.generatePlate({ text: 'رتاج', ornament: 'none' })).provider, 'smartapi',
    'a later call gets the freed slot and completes');
  slotsIdle();
});

test('h) a batch wider than the slots: 6 plates on 1 slot, budget a bit above ONE draw → none times out', async (t) => {
  // processSoloBatch starts SOLO_BATCH=6 against ≤3 slots. Under a wall-clock budget plates 2–6
  // died here waiting their turn (and went to Gemini at $0.067 each). The meter must not see it.
  const b64 = await blankB64();
  const f = stubFetch(async () => { await new Promise((r) => setTimeout(r, 60)); return imageOk(b64); });
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); });
  setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: '0.1', CALLIG_FALLBACK: 'openrouter' });
  const t0 = Date.now();
  const outs = await Promise.all(Array.from({ length: 6 }, () => provider.generatePlate({ text: 'رتاج', ornament: 'none' })));
  assert.ok(Date.now() - t0 >= 300, 'they really did queue (6 × 60 ms on one slot)');
  assert.deepEqual(outs.map((o) => o.provider), Array(6).fill('smartapi'));
  assert.equal(or.calls.length, 0, 'not one name was sent to Gemini for waiting');
  slotsIdle();
});

test('h2) the meter ACCUMULATES across one plate\'s calls — three 40 ms redraws blow a 100 ms budget', async (t) => {
  // The other half of h: slot time from the draw, the redraws and the «ال» questions adds up, so a
  // name that genuinely needs too long still times out even though no single call does.
  const dropped = (await smartapi.textImage('حسين علي اساعدي')).toString('base64');
  const f = stubFetch(async () => { await new Promise((r) => setTimeout(r, 40)); return imageOk(dropped); });
  t.after(f.restore);
  setEnv(t, { CALLIG_SPELL_CHECK: undefined, CALLIG_SPELL_TRIES: '3', CALLIG_SMARTAPI_BUDGET_SEC: '0.1' });
  await assert.rejects(provider.generatePlate({ text: 'حسين علي الساعدي', ornament: 'none' }),
    (e) => e.code === 'ERR_SMARTAPI_TIMEOUT');
  assert.equal(f.calls.length, 3, 'the third draw is the one the budget cut');
  assert.equal(f.calls[2].signal.aborted, true);
  slotsIdle();
});

test('i) a name that times out every pass is RETIRED on its second strike, never redrawn forever', async (t) => {
  const f = stubFetch(hangUntilAborted);
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); pendingRows = []; });
  setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: '0.05' });
  assert.equal(engine.TIMEOUT_STRIKES, 2);
  pendingRows = [{ id: 'slow', job_id: 'j1', render_text: 'رتاج', variant: 'front', status: 'pending', ornament: 'none', error: null }];

  // Strike 1: an outage as far as the worker is concerned — pending, retried later.
  sqlLog.length = 0;
  let res = await engine.processNextBatch('j1');
  assert.equal(res.error && res.error.code, 'ERR_SMARTAPI_TIMEOUT');
  assert.equal(pendingRows.length, 1, 'still pending after one timeout');
  assert.equal(pendingRows[0].error, 'ERR_SMARTAPI_TIMEOUT:1', 'the strike is recorded on the plate');
  assert.ok(!sqlLog.some((s) => /SET status='failed'/.test(s)));

  // Strike 2: about the name now — failed, with the Arabic reason the workbench prints.
  sqlLog.length = 0;
  res = await engine.processNextBatch('j1');
  assert.equal(res.error, undefined, 'no infra error: the worker does not throw, pg-boss does not retry');
  assert.equal(pendingRows.length, 0, 'retired');
  assert.match(failedReasons.at(-1), /طوّل/, 'with the Arabic timeout reason, which the workbench prints as-is');

  // Pass 3: nothing left to draw — the loop is over.
  const before = f.calls.length;
  res = await engine.processNextBatch('j1');
  assert.equal(res.data.processed, 0);
  assert.equal(f.calls.length, before, 'the name is not redrawn again');
  assert.equal(or.calls.length, 0);
  slotsIdle();
});

test('the budget also cuts the retry backoff short — a 429 does not sleep past it', async (t) => {
  const f = stubFetch(() => json(429, { error: { message: 'rate_limit_exceeded' } }));
  t.after(f.restore);
  setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: '0.05' });
  const t0 = Date.now();
  await assert.rejects(provider.generatePlate({ text: 'رتاج', ornament: 'none' }), (e) => e.code === 'ERR_SMARTAPI_TIMEOUT');
  assert.ok(Date.now() - t0 < 2000, `the 5 s backoff was interrupted (took ${Date.now() - t0} ms)`);
  assert.equal(f.calls.length, 1);
  slotsIdle();
});

test('the «ال» check swallows its own failures but NOT the budget — time running out never waves a plate through', async (t) => {
  const good = (await smartapi.textImage('حسين علي الساعدي')).toString('base64');
  const f = stubFetch((call) => (call.url.includes('/chat/completions') ? hangUntilAborted(call) : imageOk(good)));
  t.after(f.restore);
  setEnv(t, { CALLIG_SPELL_CHECK: undefined, CALLIG_AL_CHECK: undefined, CALLIG_SMARTAPI_BUDGET_SEC: '0.3' });
  await assert.rejects(provider.generatePlate({ text: 'حسين علي الساعدي', ornament: 'none' }),
    (e) => e.code === 'ERR_SMARTAPI_TIMEOUT');
  const ask = f.calls.find((c) => c.url.includes('/chat/completions'));
  assert.ok(ask && ask.signal.aborted, 'the «ال» question request was aborted too');
  slotsIdle();
});

// ─── f: budget off ─────────────────────────────────────────────────────────────────────────
test('f) budget 0 (the default) → no signal, no timer: the old call, unchanged', async (t) => {
  const b64 = await blankB64();
  const f = stubFetch(async () => { await new Promise((r) => setTimeout(r, 100)); return imageOk(b64); });
  const seen = [];
  const real = smartapi.generatePlate;
  smartapi.generatePlate = (args) => { seen.push(args); return real(args); };
  t.after(() => { f.restore(); smartapi.generatePlate = real; });
  for (const v of [undefined, '0', 'abc', '-5']) {
    setEnv(t, { CALLIG_SMARTAPI_BUDGET_SEC: v });
    const out = await provider.generatePlate({ text: 'رتاج', ornament: 'none' });
    assert.equal(out.provider, 'smartapi');
    assert.equal(provider.describeRouting().smartapi_budget_sec, 0, `«${v}» means off`);
  }
  assert.ok(seen.every((a) => !('signal' in a)), 'smartapi.generatePlate got no signal');
  assert.ok(f.calls.every((c) => !c.signal.aborted));
  slotsIdle();
});

// ─── g: who draws a reroll ───────────────────────────────────────────────────────────────────
test('g) CALLIG_REROLL_PROVIDER unset → a reroll follows the primary; =openrouter → Gemini even when SmartAPI is primary', async (t) => {
  const b64 = await blankB64();
  const f = stubFetch(() => imageOk(b64));
  const or = stubOpenRouter();
  t.after(() => { f.restore(); or.restore(); });

  // unset + primary smartapi → SmartAPI
  let out = await provider.generatePlate({ text: 'رتاج', ornament: 'none', purpose: 'reroll' });
  assert.equal(out.provider, 'smartapi');
  assert.equal(or.calls.length, 0);
  assert.equal(provider.describeRouting().reroll, 'smartapi');

  // unset + primary openrouter → OpenRouter (today's behaviour, unchanged)
  setEnv(t, { CALLIG_PROVIDER: 'openrouter' });
  out = await provider.generatePlate({ text: 'رتاج', purpose: 'reroll' });
  assert.equal(out.provider, 'openrouter');
  setEnv(t, { CALLIG_PROVIDER: 'smartapi' });

  // =openrouter while SmartAPI is primary → the reroll goes to Gemini, batches do not
  setEnv(t, { CALLIG_REROLL_PROVIDER: 'openrouter' });
  const smartBefore = f.calls.length;
  const orBefore = or.calls.length;
  out = await provider.generatePlate({ text: 'رتاج', purpose: 'reroll' });
  assert.equal(out.provider, 'openrouter');
  assert.equal(f.calls.length, smartBefore, 'SmartAPI not touched by the reroll');
  assert.equal(or.calls.length, orBefore + 1);
  out = await provider.generatePlate({ text: 'رتاج', ornament: 'none' });
  assert.equal(out.provider, 'smartapi', 'a batch plate still goes to the primary');

  // =smartapi while OpenRouter is primary → SmartAPI
  setEnv(t, { CALLIG_PROVIDER: 'openrouter', CALLIG_REROLL_PROVIDER: 'smartapi' });
  out = await provider.generatePlate({ text: 'رتاج', ornament: 'none', purpose: 'reroll' });
  assert.equal(out.provider, 'smartapi');

  // anything else is ignored → the primary
  setEnv(t, { CALLIG_REROLL_PROVIDER: 'gemini' });
  assert.equal(provider.describeRouting().reroll, 'openrouter');
  slotsIdle();
});

test('g2) the REAL reroll endpoint passes purpose:\'reroll\' — CALLIG_REROLL_PROVIDER=openrouter reaches Gemini', async (t) => {
  // test g proves the router honours `purpose`; this proves the only reroll caller SENDS it.
  // Without it the boot log says `reroll=openrouter` while every «أعد التوليد» waits on SmartAPI.
  const controller = require('../controllers/calligraphyController');
  const f = stubFetch(() => { throw new Error('SmartAPI must not be called for this reroll'); });
  const or = stubOpenRouter();
  const real = provider.generatePlate;
  const seen = [];
  // Run the REAL router, then stop before the controller writes a file to /uploads.
  provider.generatePlate = async (args) => {
    const out = await real(args);
    seen.push({ args, provider: out.provider });
    throw Object.assign(new Error('test stop'), { status: 599, code: 'TEST_STOP' });
  };
  t.after(() => { f.restore(); or.restore(); provider.generatePlate = real; rerollRows = []; });
  setEnv(t, { CALLIG_PROVIDER: 'smartapi', CALLIG_REROLL_PROVIDER: 'openrouter' });
  rerollRows = [{ id: 'r1', job_id: 'j1', render_text: 'رتاج', variant: 'front', status: 'done', reroll_count: 0,
    ornament: null, style: null, element_text: null, ref_image_url: null, model: null, plate_path: null }];
  const res = { code: null, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await controller.reroll({ params: { id: 'r1' }, body: {} }, res);
  assert.equal(seen.length, 1, 'the endpoint reached the router');
  assert.equal(seen[0].args.purpose, 'reroll');
  assert.equal(seen[0].provider, 'openrouter', 'Gemini drew it, as the routing log claims');
  assert.equal(f.calls.length, 0);
  assert.equal(or.calls.length, 1);
  assert.equal(res.code, 599);
});

test('describeRouting() reports what is live', (t) => {
  setEnv(t, { CALLIG_PROVIDER: 'smartapi', CALLIG_FALLBACK: 'openrouter', CALLIG_SMARTAPI_BUDGET_SEC: '420', CALLIG_REROLL_PROVIDER: 'openrouter' });
  assert.deepEqual(provider.describeRouting(), { primary: 'smartapi', fallback: 'openrouter', smartapi_budget_sec: 420, reroll: 'openrouter' });
  setEnv(t, { CALLIG_PROVIDER: undefined, CALLIG_FALLBACK: undefined, CALLIG_SMARTAPI_BUDGET_SEC: undefined, CALLIG_REROLL_PROVIDER: undefined });
  assert.deepEqual(provider.describeRouting(), { primary: 'smartapi', fallback: 'none', smartapi_budget_sec: 0, reroll: 'smartapi' });
});
