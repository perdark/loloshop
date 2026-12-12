#!/usr/bin/env node
'use strict';
// backend/scripts/callig-bench.js — the standing calligraphy BENCHMARK. Every provider or prompt
// change is judged here, on the SAME golden lines (test/fixtures/callig-golden.json), never again on
// a fresh hand-picked 14 or 15 names. That habit is how the prompt broke in opposite directions on
// 09-14 and 09-15 (docs/superpowers/specs/2026-10-20-calligraphy-drop-openrouter.md §2.1).
//
// WHAT IT MEASURES: PURE SmartAPI. CALLIG_PROVIDER=smartapi and CALLIG_FALLBACK=none are forced
// in-process BEFORE lib/calligraphyProvider is required, whatever .env says, so a name SmartAPI
// cannot do is recorded as a failure with its code — i.e. as a name that WOULD fall back to Gemini
// under the hybrid router — instead of being silently redrawn on OpenRouter. The Gemini side costs
// $0: it is the plate the designer already kept on prod (golden `gemini_plate`).
//
// WHAT IT NEVER DOES:
//   · touch the DB. lib/calligraphyProvider → lib/aiChat → lib/db, and requiring lib/db opens a pg
//     Pool AND fires a startup query. So lib/db is replaced in require.cache by a stub that throws
//     on any use, before anything else is required: nothing connects, the process exits on its own.
//   · spend on OpenRouter. `--provider openrouter` is refused, and even with --allow-paid it is not
//     wired: the Gemini baseline is already drawn, so a paid run would only buy a second opinion.
//
// RESUMABLE: results.json is rewritten (tmp + rename) after EVERY name, so a crash an hour into a
// ~1.5 h run loses only the names in flight. A re-run skips: a line already drawn whose PNG is
// still on disk, and a line that failed for a reason that is about the NAME (NAME_CODES below).
// EVERY other failure is treated as an OUTAGE and re-tried — that is not the name's fault and would
// otherwise read as a fallback it is not. `--retry-failed`
// re-draws every failed line, but then the fallback rate is a best-of-two and no longer comparable.
//
// Usage (from backend/):
//   node scripts/callig-bench.js --set test/fixtures/callig-golden.json --out ../docs/experiments/<label>
//        [--limit N] [--only id1,id2] [--concurrency 3] [--budget-secs 600] [--retry-failed] --yes
//   node scripts/callig-bench.js --set … --out … --html-only     (rebuild bench.html, draw nothing)
// Without --yes it prints the plan (count, minutes, $) and exits 0.
// `--budget-secs N` counts a plate that succeeded but took longer than N s as OVER_BUDGET in the
// would-fallback figure — the hybrid router's time budget, measured before it is chosen.
// It is comparable with prod because the router's budget counts only time a SmartAPI SLOT IS HELD
// (lib/smartapi.js createBudget), never time queued for one: prod runs 6 names against ≤3 slots,
// the bench runs `concurrency` workers against `concurrency` slots (no queue), and a wall-clock
// budget would have made the bench's p95 a far-too-tight number for prod (review, 2026-10-20).
// `secs` is still wall time, so it also holds the local CPU between calls — OVER_BUDGET errs high.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const Module = require('module');

// ── args ────────────────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const a = { concurrency: 3 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) die(`${k} needs a value`); return v; };
    if (k === '--set') a.set = val();
    else if (k === '--out') a.out = val();
    else if (k === '--limit') a.limit = Number(val());
    else if (k === '--only') a.only = val().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--concurrency') a.concurrency = Number(val());
    else if (k === '--budget-secs') a.budgetSecs = Number(val());
    else if (k === '--provider') a.provider = val();
    else if (k === '--allow-paid') a.allowPaid = true;
    else if (k === '--yes') a.yes = true;
    else if (k === '--html-only') a.htmlOnly = true;
    else if (k === '--retry-failed') a.retryFailed = true;
    else die(`unknown argument ${k}`);
  }
  return a;
}
function die(msg, code = 2) { console.error(`callig-bench: ${msg}`); process.exit(code); }

const args = parseArgs(process.argv.slice(2));
if (!args.set || !args.out) die('usage: --set <golden.json> --out <dir> [--limit N] [--only ids] [--concurrency 3] [--yes | --html-only]');
if (args.provider && args.provider !== 'smartapi') {
  if (args.provider !== 'openrouter') die(`unknown provider ${args.provider}`);
  if (!args.allowPaid) die('--provider openrouter spends real money; refused without --allow-paid');
  die('--provider openrouter is deliberately not wired: the Gemini baseline is the plate the designer already kept ($0). Nothing was spent.');
}
// lib/smartapi.js caps itself at SMARTAPI_CONCURRENCY (read at require time) and was measured
// tripping rate_limit at ~5 in flight — so the bench never asks for more than 3.
if (!Number.isInteger(args.concurrency) || args.concurrency < 1) die('--concurrency must be a positive integer');
if (args.concurrency > 3) { console.warn('callig-bench: --concurrency capped at 3 (SmartAPI rate-limits at ~5 in flight)'); args.concurrency = 3; }

const SET_FILE = path.resolve(args.set);
const OUT_DIR = path.resolve(args.out);
const REPO = path.resolve(__dirname, '..', '..');
const RESULTS = path.join(OUT_DIR, 'results.json');
const HTML = path.join(OUT_DIR, 'bench.html');
const LABEL = path.basename(OUT_DIR);

// ⚠️ AN ALLOW-LIST OF NAME FAILURES, NEVER A LIST OF OUTAGES (review, 2026-10-20). The bench used
// to copy lib/calligraphyEngine.js's INFRA_CODES and call everything else «the name's fault». That
// list can never be complete: post() throws the generic ERR_OPENROUTER for ANY non-retriable non-2xx
// — a 401/403 (expired or revoked key) and a 400 (a request-format change, the same kind of break
// as the `data: [DONE]` SSE terminator measured on the first smoke run) — and a worker crash (sharp,
// the DB stub, an fs write) lands as ERR_UNKNOWN. Reproduced with a faked 401: 3 of 3 lines were
// saved as permanent per-name results, «100% fall back», $174/month, and a re-run skipped them all.
// So only a code that really is about the NAME is final:
//   · ERR_SPELLING — the pixel spelling gate refused every draw of this name;
//   · ERR_OPENROUTER_NO_IMAGE — SmartAPI answered and declined to draw it (a refusal). Counted
//     against the name on purpose: prod would send exactly that plate to Gemini, and a best-of-two
//     on refusals would flatter SmartAPI.
// Anything else — ERR_OPENROUTER*, ERR_SMARTAPI_TIMEOUT, ERR_UNKNOWN, a code nobody has invented
// yet — is an outage: re-tried on the next run and shown apart in the summary. The engine's
// INFRA_CODES is deliberately NOT imported: under this rule the bench no longer needs an outage list.
const NAME_CODES = new Set(['ERR_SPELLING', 'ERR_OPENROUTER_NO_IMAGE']);
// OVER_BUDGET is synthesised by summarize() for a plate that DID draw — about the name, never retried.
const isOutage = (code) => !NAME_CODES.has(code) && code !== 'OVER_BUDGET';
// Projection constants (spec 2026-10-20): prod draws ~600 plates a week; a Gemini solo plate is
// $0.067; ~2,600 plates a month go through SmartAPI first.
const PLATES_PER_WEEK = 600;
const WEEKS_PER_MONTH = 4.33;
const GEMINI_USD = 0.067;
const SMARTAPI_PLATES_PER_MONTH = 2600;
const EST_SECS_PER_NAME = 300;
const EST_USD_PER_NAME = 0.002;

const golden = JSON.parse(fs.readFileSync(SET_FILE, 'utf8'));
const allLines = golden.lines || golden;
let lines = allLines;
if (args.only) {
  const want = new Set(args.only);
  lines = lines.filter((l) => want.has(l.id) || want.has(l.id.slice(0, 8)));
  if (!lines.length) die('--only matched no line');
}

function loadResults() {
  if (!fs.existsSync(RESULTS)) return { set: path.relative(OUT_DIR, SET_FILE), label: LABEL, created_at: new Date().toISOString(), results: {} };
  return JSON.parse(fs.readFileSync(RESULTS, 'utf8'));
}
function saveResults(state) {
  state.updated_at = new Date().toISOString();
  const tmp = `${RESULTS}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 1)}\n`);
  fs.renameSync(tmp, RESULTS);
}
const fileOnDisk = (r) => r && r.file && fs.existsSync(path.join(OUT_DIR, r.file));
function isDone(r) {
  if (!r) return false;
  if (r.ok) return fileOnDisk(r);
  if (args.retryFailed) return false;
  return !isOutage(r.error_code || 'ERR_UNKNOWN');
}

// ── summary ─────────────────────────────────────────────────────────────────────────────────────
function pct(n, d) { return d ? Math.round((1000 * n) / d) / 10 : null; }
function quantile(sorted, q) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}
function summarize(state) {
  const ids = new Set(allLines.map((l) => l.id));
  const recs = Object.values(state.results).filter((r) => ids.has(r.id));
  const n = recs.length;
  const ok = recs.filter((r) => r.ok).length;
  const byCode = {};
  for (const r of recs) {
    const code = !r.ok ? (r.error_code || 'ERR_UNKNOWN')
      : (args.budgetSecs && r.secs > args.budgetSecs ? 'OVER_BUDGET' : null);
    if (code) byCode[code] = (byCode[code] || 0) + 1;
  }
  const fallbackN = Object.values(byCode).reduce((s, x) => s + x, 0);
  // An OUTAGE is SmartAPI's availability, not the name's difficulty. It still counts in the
  // would-fallback figure (the router WOULD send it to Gemini), but is also shown on its own: a
  // run that hit an outage hour is a bad measurement of names, and a re-run retries those lines.
  const infraN = Object.entries(byCode).filter(([k]) => isOutage(k)).reduce((s, [, x]) => s + x, 0);
  // Timing is read from DRAWN plates only. A failure ends in 0–50 s (an outage, a shape error, a
  // 401), so mixing it in measures «how fast a broken provider fails», not «how slow a name is» —
  // and CALLIG_SMARTAPI_BUDGET_SEC is chosen from these figures: a p50 dragged down by an outage
  // hour would cut good names short in prod and buy them from Gemini. Failure timing is apart.
  const secsOf = (rs) => rs.map((r) => r.secs).filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  const secs = secsOf(recs.filter((r) => r.ok));
  const failSecs = secsOf(recs.filter((r) => !r.ok));
  const cost = recs.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  // The projection reads the NAME rate, outages removed: a bench that hit a dead key or an outage
  // hour would otherwise project «100% to Gemini, $174/month» from lines nothing was learned about.
  const fallbackRate = n - infraN ? (fallbackN - infraN) / (n - infraN) : 0;
  const perName = n ? cost / n : 0;
  const geminiPart = fallbackRate * PLATES_PER_WEEK * WEEKS_PER_MONTH * GEMINI_USD;
  const smartPart = perName * SMARTAPI_PLATES_PER_MONTH;
  const byStratum = {};
  for (const r of recs) {
    const s = byStratum[r.stratum] || (byStratum[r.stratum] = { n: 0, ok: 0 });
    s.n += 1; if (r.ok) s.ok += 1;
  }
  return {
    n,
    of: allLines.length,
    ok,
    ok_pct: pct(ok, n),
    would_fallback: fallbackN,
    would_fallback_pct: pct(fallbackN, n),
    of_which_outage: infraN,
    name_fallback_pct: pct(fallbackN - infraN, n - infraN),
    would_fallback_by_code: Object.fromEntries(Object.entries(byCode).map(([k, v]) => [k, { n: v, pct: pct(v, n) }])),
    budget_secs: args.budgetSecs || null,
    secs_p50: quantile(secs, 0.5),
    secs_p95: quantile(secs, 0.95),
    secs_max: secs.length ? secs[secs.length - 1] : null,
    secs_fail_p50: quantile(failSecs, 0.5),
    smartapi_usd_total: Number(cost.toFixed(6)),
    smartapi_usd_per_name: Number(perName.toFixed(6)),
    projected_monthly_usd: n - infraN ? Number((geminiPart + smartPart).toFixed(2)) : null,
    projection_formula: `${fallbackRate.toFixed(3)} fallback × ${PLATES_PER_WEEK} plates/week × ${WEEKS_PER_MONTH} × $${GEMINI_USD} `
      + `+ $${perName.toFixed(5)}/name × ${SMARTAPI_PLATES_PER_MONTH} = $${geminiPart.toFixed(2)} + $${smartPart.toFixed(2)} = $${(geminiPart + smartPart).toFixed(2)}/month`,
    by_stratum: byStratum,
  };
}
function printSummary(s) {
  console.log('\n── callig-bench summary ──');
  console.log(`lines measured: ${s.n} of ${s.of} · ok ${s.ok} (${s.ok_pct}%) · would fall back to Gemini: ${s.would_fallback} (${s.would_fallback_pct}%)`);
  for (const [code, v] of Object.entries(s.would_fallback_by_code)) console.log(`   ${code}: ${v.n} (${v.pct}%)${isOutage(code) ? ' — outage, re-tried on the next run' : ''}`);
  if (s.of_which_outage) console.log(`   excluding outages, names that fall back: ${s.name_fallback_pct == null ? '— (no line got past the outage)' : `${s.name_fallback_pct}%`}`);
  for (const [st, v] of Object.entries(s.by_stratum)) console.log(`   stratum ${st}: ${v.ok}/${v.n} ok`);
  console.log(`secs (drawn plates only) p50 ${s.secs_p50 ?? '—'} · p95 ${s.secs_p95 ?? '—'} · max ${s.secs_max ?? '—'}`
    + `${s.secs_fail_p50 != null ? ` · failures p50 ${s.secs_fail_p50}` : ''}`);
  console.log(`SmartAPI $ total ${s.smartapi_usd_total} · per name ${s.smartapi_usd_per_name}`);
  if (s.projected_monthly_usd == null) { console.log('projected monthly $: — (no line got past the outage; nothing to project from)'); return; }
  console.log('projected monthly $ = name fallbackRate (outages removed) × 600 plates/week × 4.33 × $0.067 + SmartAPI $/name × 2600');
  console.log(`                    = ${s.projection_formula}`);
}

// ── bench.html ──────────────────────────────────────────────────────────────────────────────────
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rel = (repoPath) => path.relative(OUT_DIR, path.join(REPO, repoPath)).split(path.sep).join('/');

function renderHtml(state) {
  const s = state.summary || summarize(state);
  const rows = allLines.map((l) => {
    const r = state.results[l.id];
    let mine;
    if (!r) mine = '<div class="pending">لم يُرسم بعد</div>';
    else if (r.ok) mine = `<img loading="lazy" src="${esc(r.file)}" alt="SmartAPI">`;
    else mine = `<div class="err">${esc(r.error_code || 'ERR')}<br>${esc(r.error_message || '')}${r.error_detail ? `<br><small dir="ltr">${esc(r.error_detail.slice(0, 160))}</small>` : ''}</div>`;
    const prev = l.smartapi_2026_10_16 ? ` · <a href="${esc(rel(l.smartapi_2026_10_16))}">SmartAPI 10-16</a>`
      : (l.smartapi_2026_10_16_error ? ` · 10-16: ${esc(l.smartapi_2026_10_16_error)}` : '');
    const judge = r && r.ok ? `
      <div class="judge">
        <span>الإملاء</span><button data-k="spell" data-v="1">✓</button><button data-k="spell" data-v="0">✗</button>
        <span>الشكل</span><button data-k="shape" data-v="1">✓</button><button data-k="shape" data-v="0">✗</button>
      </div>` : '';
    return `
  <section class="row" data-id="${esc(l.id)}" data-judgeable="${r && r.ok ? 1 : 0}">
    <h2>${esc(l.text)}</h2>
    <div class="meta">${esc(l.stratum)} · ${esc(l.variant)} · أعاد المصمم Gemini ${l.reroll_count}× ${r && r.secs != null ? `· ${r.secs} ث` : ''}${prev}</div>
    <div class="pair">
      <figure><figcaption>Gemini (المقبول)</figcaption><img loading="lazy" src="${esc(rel(l.gemini_plate))}" alt="Gemini"></figure>
      <figure><figcaption>SmartAPI</figcaption>${mine}</figure>
    </div>${judge}
  </section>`;
  }).join('');
  const fb = Object.entries(s.would_fallback_by_code).map(([k, v]) => `${esc(k)} ${v.n}`).join(' · ') || '—';
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>مقارنة الخط — ${esc(LABEL)}</title>
<style>
  :root { --ink:#1a1a1a; --muted:#666; --line:#e0e0e0; --bg:#faebd7; --card:#fff8f0; --ok:#1b7f3b; --bad:#c62828; --accent:#f47b42; }
  * { box-sizing: border-box; }
  body { margin:0; padding:16px; background:var(--bg); color:var(--ink); font-family: Cairo, Tahoma, Arial, sans-serif; line-height:1.5; }
  header { position:sticky; top:0; z-index:2; background:var(--bg); padding-bottom:8px; border-bottom:1px solid var(--line); }
  h1 { font-size:1.2rem; margin:0 0 4px; }
  .stats { font-size:.9rem; color:var(--muted); }
  .live { font-weight:700; color:var(--ink); margin-top:4px; }
  .row { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px; margin:12px 0; }
  .row h2 { font-size:1.15rem; margin:0; }
  .meta { font-size:.8rem; color:var(--muted); margin-bottom:8px; }
  .pair { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
  @media (max-width:640px) { .pair { grid-template-columns:1fr; } }
  figure { margin:0; background:#fff; border:1px solid var(--line); border-radius:8px; padding:6px; }
  figcaption { font-size:.75rem; color:var(--muted); }
  img { max-width:100%; height:auto; display:block; margin:auto; }
  .err { color:var(--bad); font-weight:700; padding:12px 4px; word-break:break-word; }
  .pending { color:var(--muted); padding:12px 4px; }
  .judge { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:8px; }
  .judge span { margin-inline-start:8px; font-size:.9rem; }
  button { min-width:44px; min-height:44px; border:1px solid var(--line); border-radius:8px; background:#fff; font-size:1.1rem; cursor:pointer; }
  button.on[data-v="1"] { background:var(--ok); color:#fff; border-color:var(--ok); }
  button.on[data-v="0"] { background:var(--bad); color:#fff; border-color:var(--bad); }
  #export { background:var(--accent); color:#fff; border-color:var(--accent); padding:0 16px; margin-top:6px; font-size:.95rem; }
  a { color:inherit; }
</style>
</head>
<body>
<header>
  <h1>مقارنة الخط: SmartAPI مقابل لوحة Gemini المقبولة — ${esc(LABEL)}</h1>
  <div class="stats">رُسم ${s.n} من ${s.of} · نجح ${s.ok} (${s.ok_pct}%) · يرجع لـ Gemini ${s.would_fallback} (${s.would_fallback_pct}%): ${fb}
    · الوقت (للمرسوم فقط) p50 ${s.secs_p50 ?? '—'} ث · p95 ${s.secs_p95 ?? '—'} ث · SmartAPI $${s.smartapi_usd_total} · المتوقع شهرياً ${s.projected_monthly_usd == null ? '—' : `$${s.projected_monthly_usd}`}</div>
  <div class="live" id="live"></div>
  <button id="export" type="button">تصدير</button>
</header>
<main>${rows}
</main>
<script>
(function () {
  var KEY = 'callig-bench:' + ${JSON.stringify(LABEL)};
  var j = {};
  try { j = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { j = {}; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(j)); } catch (e) { /* private window: judgments live until reload */ } }
  function paint() {
    var rows = document.querySelectorAll('.row[data-judgeable="1"]');
    var sp = 0, spN = 0, sh = 0, shN = 0;
    rows.forEach(function (row) {
      var v = j[row.dataset.id] || {};
      row.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('on', v[b.dataset.k] === (b.dataset.v === '1'));
      });
      if (typeof v.spell === 'boolean') { spN++; if (v.spell) sp++; }
      if (typeof v.shape === 'boolean') { shN++; if (v.shape) sh++; }
    });
    function p(a, b) { return b ? Math.round(1000 * a / b) / 10 + '%' : '—'; }
    document.getElementById('live').textContent =
      'الإملاء صحيح: ' + p(sp, spN) + ' (' + sp + '/' + spN + ') · الشكل مقبول: ' + p(sh, shN) + ' (' + sh + '/' + shN + ') · من ' + rows.length + ' لوحة';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.judge button');
    if (!b) return;
    var id = b.closest('.row').dataset.id;
    var v = j[id] || (j[id] = {});
    var want = b.dataset.v === '1';
    if (v[b.dataset.k] === want) delete v[b.dataset.k]; else v[b.dataset.k] = want;
    save(); paint();
  });
  document.getElementById('export').addEventListener('click', function () {
    var out = { label: ${JSON.stringify(LABEL)}, exported_at: new Date().toISOString(), judgments: [] };
    document.querySelectorAll('.row').forEach(function (row) {
      var v = j[row.dataset.id];
      if (v && (typeof v.spell === 'boolean' || typeof v.shape === 'boolean')) {
        out.judgments.push({ id: row.dataset.id, text: row.querySelector('h2').textContent, spell: v.spell, shape: v.shape });
      }
    });
    var url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url; a.download = 'judgments-' + ${JSON.stringify(LABEL)} + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
  paint();
})();
</script>
</body>
</html>
`;
}
function writeHtml(state) {
  fs.writeFileSync(HTML, renderHtml(state));
  console.log(`bench.html → ${HTML}`);
}

// ── run ─────────────────────────────────────────────────────────────────────────────────────────
// A provider error code alone cannot tell «SmartAPI is down» from «SmartAPI changed its response
// format» — both surface as ERR_OPENROUTER_SHAPE / _NET. So the bench watches the raw bodies of its
// OWN requests (AsyncLocalStorage keeps concurrent lines apart) and keeps the head of the last body
// that was an error or was not JSON, as `error_detail`. Read-only: lib/smartapi.js still gets the
// untouched response.
const { AsyncLocalStorage } = require('async_hooks');
const lineCtx = new AsyncLocalStorage();
function watchFetch() {
  const real = global.fetch;
  global.fetch = async (url, opts) => {
    const resp = await real(url, opts);
    const ctx = lineCtx.getStore();
    if (ctx) {
      resp.clone().text().then((t) => {
        let parseError = null;
        try { JSON.parse(t); } catch (e) { parseError = e.message; }
        if (!resp.ok || parseError) {
          ctx.detail = `HTTP ${resp.status} ${resp.headers.get('content-type') || ''} · ${t.length} chars`
            + `${parseError ? ` · ${parseError.slice(0, 120)}` : ''} · head ${t.slice(0, 160)} · tail ${t.slice(-200)}`;
        }
      }).catch(() => {});
    }
    return resp;
  };
}

function stubDb() {
  const dbPath = require.resolve('../lib/db');
  const refuse = () => { throw new Error('callig-bench must never touch the DB (lib/db is stubbed)'); };
  const m = new Module(dbPath, module);
  m.filename = dbPath;
  m.loaded = true;
  m.exports = { pool: { query: refuse, connect: refuse, end: async () => {} }, query: refuse, tx: refuse };
  require.cache[dbPath] = m;
}

async function main() {
  const state = loadResults();
  if (args.htmlOnly) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    state.summary = summarize(state);
    saveResults(state);
    printSummary(state.summary);
    writeHtml(state);
    return;
  }

  let todo = lines.filter((l) => !isDone(state.results[l.id]));
  const skipped = lines.length - todo.length;
  if (Number.isFinite(args.limit) && args.limit >= 0) todo = todo.slice(0, args.limit);
  // Names run in waves of `concurrency`, so one name still takes a whole ~300 s, not a third of it.
  const mins = Math.ceil((Math.ceil(todo.length / args.concurrency) * EST_SECS_PER_NAME) / 60);
  console.log(`callig-bench plan: ${todo.length} line(s) to draw on SmartAPI (${skipped} already done, skipped) · concurrency ${args.concurrency}`
    + ` · ~${mins} min (≈${EST_SECS_PER_NAME} s/name, ${args.concurrency} at a time) · ~$${(todo.length * EST_USD_PER_NAME).toFixed(3)} (≈$${EST_USD_PER_NAME}/name) · OpenRouter $0`);
  console.log(`  set ${path.relative(process.cwd(), SET_FILE)} → out ${OUT_DIR}`);
  if (!args.yes) { console.log('  dry run — add --yes to draw.'); return; }

  // Forced AFTER dotenv and BEFORE the provider is required, so .env cannot turn this into a paid run.
  process.env.CALLIG_PROVIDER = 'smartapi';
  process.env.CALLIG_FALLBACK = 'none';
  // No in-process time budget either: a budget would abort a slow name and hide how slow it really
  // is. The budget is applied AFTER the fact instead (--budget-secs → OVER_BUDGET), so one run
  // answers «what would a 400 s budget cost?» and «a 600 s one?» without drawing twice.
  process.env.CALLIG_SMARTAPI_BUDGET_SEC = '0';
  process.env.SMARTAPI_CONCURRENCY = String(args.concurrency);
  if (!process.env.SMARTAPI_KEY) die('SMARTAPI_KEY is not set in backend/.env');
  stubDb();
  watchFetch();
  const provider = require('../lib/calligraphyProvider');
  const routing = provider.describeRouting ? provider.describeRouting() : { primary: provider.primary() };
  if (routing.primary !== 'smartapi' || (routing.fallback && routing.fallback !== 'none')) {
    die(`routing resolved to ${JSON.stringify(routing)} — refusing to run anything but pure SmartAPI`);
  }

  fs.mkdirSync(path.join(OUT_DIR, 'plates'), { recursive: true }); // creates OUT_DIR too
  state.env = { routing, SMARTAPI_IMAGE_MODEL: process.env.SMARTAPI_IMAGE_MODEL || null, CALLIG_SPELL_CHECK: process.env.CALLIG_SPELL_CHECK || null, CALLIG_ORNAMENTS: process.env.CALLIG_ORNAMENTS || null };
  let done = 0;
  const queue = todo.slice();
  async function worker() {
    for (let l = queue.shift(); l; l = queue.shift()) {
      const t0 = Date.now();
      const rec = { id: l.id, text: l.text, stratum: l.stratum, variant: l.variant, ok: false, error_code: null, error_message: null, secs: null, cost: 0, file: null, at: null };
      const ctx = {};
      try {
        const gen = await lineCtx.run(ctx, () => provider.generatePlate({ text: l.text, variant: l.variant || 'front', ornament: l.ornament || null, style: l.style || null }));
        rec.file = `plates/${l.id}.png`;
        fs.writeFileSync(path.join(OUT_DIR, rec.file), gen.buffer);
        // The plate before ornaments, so the ornament pass can be re-tuned offline without redrawing.
        if (gen.letters) fs.writeFileSync(path.join(OUT_DIR, `plates/${l.id}.letters.png`), gen.letters);
        rec.ok = true;
        rec.cost = Number(gen.cost) || 0;
        rec.provider = gen.provider;
      } catch (err) {
        rec.error_code = err.code || 'ERR_UNKNOWN';
        rec.error_message = err.message;
        rec.cost = Number(err.costUsd) || 0;
        if (ctx.detail) rec.error_detail = ctx.detail;
      }
      rec.secs = Math.round((Date.now() - t0) / 1000);
      rec.at = new Date().toISOString();
      state.results[l.id] = rec;
      state.summary = summarize(state);
      saveResults(state);
      done += 1;
      console.log(`[${done}/${todo.length}] ${rec.ok ? 'ok ' : rec.error_code} ${rec.secs}s $${rec.cost.toFixed(4)} ${l.stratum} «${l.text}»${rec.error_detail ? `\n      ${rec.error_detail.slice(0, 700)}` : ''}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(args.concurrency, todo.length) }, worker));

  state.summary = summarize(state);
  saveResults(state);
  printSummary(state.summary);
  writeHtml(state);
}

main().catch((err) => { console.error(err); process.exit(1); });
