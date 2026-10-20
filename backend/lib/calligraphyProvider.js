// backend/lib/calligraphyProvider.js — which company draws the calligraphy and reads the orders.
//
// Owner, 2026-09-26: «I want it all on smartapi». So SmartAPI is the PRIMARY for all three
// calligraphy jobs — understanding the student's words, reading their photo, drawing the plate —
// and OpenRouter is the automatic FALLBACK, because SmartAPI was measured rate-limiting at ~5
// concurrent requests and going `upstream_unavailable` mid-session. A shop that stops drawing
// every time a reseller hiccups is worse than one that pays OpenRouter prices for that hour.
//
//   CALLIG_PROVIDER = smartapi (default) | openrouter   — who goes first
//   CALLIG_FALLBACK = none (default) | openrouter       — who catches a SmartAPI failure
//
// Owner, 2026-09-29: «smartapi وبس». The fallback is now OFF unless explicitly set, so a
// SmartAPI outage leaves plates PENDING (the outage codes in lib/smartapi.js) instead of quietly
// spending OpenRouter credit. `CALLIG_FALLBACK=openrouter` in .env brings the old safety net back.
//
// Owner, 2026-10-20 (docs/superpowers/specs/2026-10-20-calligraphy-drop-openrouter.md): the cost
// reason stands — SmartAPI first, Gemini (OpenRouter) ONLY for the names SmartAPI cannot do. With
// CALLIG_FALLBACK=openrouter, withFallback below already sends EVERY SmartAPI failure of a plate to
// OpenRouter, ERR_SPELLING included (the gate gave up on that name) — nothing to add for that half.
// Two knobs were missing, both OFF by default so prod behaviour does not move until the owner sets
// a number from the benchmark:
//
//   CALLIG_SMARTAPI_BUDGET_SEC = 0 (default, off) | N  — a SmartAPI PLATE whose requests have held
//       a slot for more than N s IN TOTAL is ABORTED (the request torn down, its ≤3 concurrency slot
//       freed — a Promise.race would leave it running and holding the slot) and throws
//       ERR_SMARTAPI_TIMEOUT. Time spent QUEUING for a slot does not count (see smartapiPlate). With
//       the fallback that name goes to Gemini; without it the engine leaves the plate PENDING once
//       and retires it as failed on the second timeout (calligraphyEngine.js, TIMEOUT_STRIKES).
//   CALLIG_REROLL_PROVIDER = smartapi | openrouter | unset (= the primary) — who draws the
//       designer's single «أعد التوليد» (controllers/calligraphyController.js passes
//       `purpose: 'reroll'`). Open owner question: Gemini for speed? Unset keeps today.
//
// ⚠️ WHAT IS LIVE MUST BE READABLE FROM THE LOG. For three weeks the docs said «SmartAPI only»
// while prod ran openrouter, and nobody could tell. The routing is printed once at load and
// describeRouting() returns the same object, so the answer is one grep away, never a memory.
//
// Every caller gets `{ …, provider }` back so the spend ledger and the logs say who was paid.
// The storefront assistant («لولو», lib/aiChat.js) is NOT routed here and stays on OpenRouter.
const smartapi = require('./smartapi');
const openrouter = require('./openrouter');
const { complete: openrouterComplete } = require('./aiChat');
const { buildSmartApiPrompt, buildSmartApiOrnamentPrompt, buildSinglePrompt, buildReferencePrompt, normalizeOrnament } = require('./calligraphyPrompt');
const { cropSheet } = require('./sheetCrop');

const promptVariant = (v) => (v === 'cap_side' ? 'cap' : v);

function primary() {
  return process.env.CALLIG_PROVIDER === 'openrouter' ? 'openrouter' : 'smartapi';
}
function fallbackAllowed() {
  return process.env.CALLIG_FALLBACK === 'openrouter';
}
function smartapiBudgetSec() {
  const n = Number(process.env.CALLIG_SMARTAPI_BUDGET_SEC);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function rerollProvider() {
  const v = process.env.CALLIG_REROLL_PROVIDER;
  return v === 'smartapi' || v === 'openrouter' ? v : primary();
}
/** What is actually routed right now — read live, so an .env edit + restart shows up. */
function describeRouting() {
  return {
    primary: primary(),
    fallback: fallbackAllowed() ? 'openrouter' : 'none',
    smartapi_budget_sec: smartapiBudgetSec(),
    reroll: rerollProvider(),
  };
}
/** One sheet of several names only exists on OpenRouter; SmartAPI draws every name alone. */
function drawsSolo() {
  return primary() === 'smartapi';
}

async function withFallback(label, first, second) {
  try {
    return await first();
  } catch (err) {
    if (!second || !fallbackAllowed()) throw err;
    console.warn(`calligraphy ${label}: SmartAPI failed (${err.code || err.message}) — falling back to OpenRouter`);
    return second();
  }
}

/** Text model for the understanding layer and the photo reader. Same contract as aiChat.complete. */
async function completeText(opts) {
  if (primary() === 'openrouter') return { ...(await openrouterComplete(opts)), provider: 'openrouter' };
  return withFallback('text',
    async () => ({ ...(await smartapi.chat(opts)), provider: 'smartapi' }),
    async () => ({ ...(await openrouterComplete(opts)), provider: 'openrouter' }));
}

async function openrouterPlate({ text, variant, ornament, element, style, reference, model }) {
  const v = promptVariant(variant);
  const gen = reference
    ? await openrouter.generateImageWithReference({ model, prompt: buildReferencePrompt(text, v, element, ornament), reference, resolution: '1K', aspectRatio: '1:1' })
    : await openrouter.generateImage({ model, prompt: buildSinglePrompt(text, v, element, style, ornament), resolution: '1K', aspectRatio: '1:1' });
  let buffer = gen.buffer;
  try { const { plates } = await cropSheet(gen.buffer, 1); if (plates[0]) buffer = plates[0]; } catch { /* keep full */ }
  return { buffer, cost: gen.cost, provider: 'openrouter' };
}

// One SmartAPI plate under the time budget. The budget aborts a REAL AbortSignal that lib/smartapi.js
// threads into fetch, the slot queue and the backoff sleeps, so the abandoned name stops costing a
// slot the instant the budget runs out. It is a METER, not a wall clock (smartapi.createBudget): it
// only runs while one of this plate's requests HOLDS a slot, so a name queued behind the rest of a
// 6-wide batch on ≤3 slots is never sent to Gemini for waiting its turn — and the bench, which runs
// with no queue, measures the same quantity the router enforces.
// Budget 0 = no budget object, no signal: byte-for-byte the old call.
async function smartapiPlate(args) {
  const sec = smartapiBudgetSec();
  if (!sec) return smartapi.generatePlate(args);
  const budget = smartapi.createBudget(sec);
  try {
    return await smartapi.generatePlate({ ...args, signal: budget.signal });
  } finally {
    budget.dispose();
  }
}

/**
 * ONE plate for ONE name. `reference` is the student's own photo (a Buffer) when they asked for
 * it, else null. Returns `{ buffer, cost, provider }`.
 * `purpose: 'reroll'` routes by CALLIG_REROLL_PROVIDER instead of the primary (see the header).
 */
async function generatePlate({ text, variant = 'front', ornament = null, element = null, style = null, reference = null, model = openrouter.MODELS.standard, purpose = 'batch' }) {
  const args = { text, variant, ornament, element, style, reference, model };
  const who = purpose === 'reroll' ? rerollProvider() : primary();
  if (who === 'openrouter') return openrouterPlate(args);
  return withFallback('plate',
    async () => {
      const gen = await smartapiPlate({
        text,
        prompt: buildSmartApiPrompt({ style, studentReference: !!reference }),
        ornamentPrompt: buildSmartApiOrnamentPrompt({ variant: promptVariant(variant), ornament, element, shopRefs: !reference }),
        styleReference: reference,
        ornamentLevel: normalizeOrnament(ornament) || 'medium',
        element,
      });
      return { ...gen, provider: 'smartapi' };
    },
    () => openrouterPlate(args));
}

/** A motif image from a prompt (the workbench's «element» tool). */
async function generateElement({ prompt, model = openrouter.MODELS.standard }) {
  const viaOpenRouter = async () => ({ ...(await openrouter.generateImage({ model, prompt, resolution: '1K', aspectRatio: '1:1' })), provider: 'openrouter' });
  if (primary() === 'openrouter') return viaOpenRouter();
  return withFallback('element', async () => ({ ...(await smartapi.generateImageFromPrompt({ prompt })), provider: 'smartapi' }), viaOpenRouter);
}

{
  const r = describeRouting();
  console.info(`calligraphy routing: primary=${r.primary} fallback=${r.fallback} smartapi_budget=${r.smartapi_budget_sec}s reroll=${r.reroll}`);
}

module.exports = { primary, drawsSolo, describeRouting, completeText, generatePlate, generateElement };
