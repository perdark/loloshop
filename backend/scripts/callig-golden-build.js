#!/usr/bin/env node
'use strict';
// backend/scripts/callig-golden-build.js — (re)builds test/fixtures/callig-golden.json, the FIXED
// set of lines every calligraphy provider/prompt change is judged on (scripts/callig-bench.js).
//
// WHY A FIXED SET. Until 2026-10-20 every change was judged on a fresh hand-picked 14 or 15 names,
// once, and then shipped — which is how the prompt broke in opposite directions on 09-14 and 09-15
// with each break wearing the other's fix (docs/superpowers/specs/2026-10-20-calligraphy-drop-
// openrouter.md §2.1). A number is only comparable to last week's number if the names are the same.
//
// WHY DETERMINISTIC. Selection sorts by sha256(id) — no Math.random, no date — so running this again
// on the same manifest writes the same file byte for byte. Re-running it is safe; EDITING the
// strata quotas is not free: it resets every comparison made against the old set. Bump `version`
// when you do.
//
// SOURCE. docs/experiments/openrouter-plates-2026-10-16/ (untracked, on the owner's laptop only):
// 537 real prod Gemini plates 10-12 → 10-16. `plate_file` is the plate the designer KEPT, so it is
// the bar SmartAPI is held to — the Gemini baseline costs $0 because it is already drawn.
//
// Usage (from backend/):  node scripts/callig-golden-build.js [--check]
//   --check  rebuild in memory and exit 1 if it differs from the file on disk (no write).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..', '..');
const SRC_REL = 'docs/experiments/openrouter-plates-2026-10-16';
const SRC = path.join(REPO, SRC_REL);
const OUT = path.join(__dirname, '..', 'test', 'fixtures', 'callig-golden.json');

// Quotas per stratum, in the order rows are claimed — a row lands in the FIRST stratum that wants
// it, and a text (harakat stripped) is used once across the whole set.
//   test15  — all 15 of the 10-16 SmartAPI trial (12/15 then): continuity with that number.
//   hard    — designer rerolled Gemini ≥1×: where generators fail, so where a router matters.
//   back/cap — different prompt variants; few of them in prod, so a handful each.
//   title   — المحلل/المترجمة/الأستاذة…: the «ال» + long first word the spelling gate fights.
//   long    — ≥5 words: phrases, not names; the width/baseline stress case.
//   plain   — no title, 2–4 words, never rerolled: the everyday case the 88% is made of. That is
//             names AND short front-side phrases («قسم الرياضيات»), because prod draws both.
const QUOTA = { hard: 15, back: 3, cap: 3, title: 8, long: 5, plain: 15 };

const TITLE = /^(ال(مترجم|محلل|[اأ]س?ٓ?تاذ|تقني|صيدلان|مختبري|تخدير|اشعاع|[اإ]داري|محامي|دكتور|محاسب|مخدر|بايلو[جح]|مهندس|كيميائ|مبرمج|معلم|طبيب|باحث)|د\.)/;

// A few prod lines are the ORDER'S INSTRUCTIONS, not the words to draw («… (من جهة ثانيه)», «اسمي
// بالانكليزي …», 𝑻𝒓. math letters) — a generator rendering them is a known defect, not a style
// result, so they would score noise. Kept out of every stratum except test15 (which is copied whole).
const NOT_ARABIC = /[A-Za-z\u{1D400}-\u{1D7FF}()\[\]✦⁩⁦]/u;
const INSTRUCTION = /(جهة|جهه|انجليزي|انكليزي|مزغرف|مزخرف|واسم جامعة|سنة تخرج)/;
const drawable = (s) => !NOT_ARABIC.test(s) && !INSTRUCTION.test(strip(s));

const strip = (s) => String(s).replace(/[ً-ْٰـ]/g, '').replace(/\s+/g, ' ').trim();
const words = (s) => strip(s).split(' ').filter(Boolean).length;
const hash = (id) => crypto.createHash('sha256').update(id).digest('hex');
const titleRoot = (s) => { const m = strip(s).match(TITLE); return m ? m[0].replace(/[ةه]$/, '').replace(/[أإ]/g, 'ا') : null; };

function readManifest() {
  const lines = fs.readFileSync(path.join(SRC, 'manifest.csv'), 'utf8').trim().split('\n');
  const head = lines[0].split(',');
  // No quoted fields in this export (verified: every row splits into exactly 9 columns), and the
  // texts use the Arabic comma «،», so a plain split is exact. Refuse rather than guess if not.
  return lines.slice(1).map((l, i) => {
    const p = l.split(',');
    if (p.length !== head.length) throw new Error(`manifest.csv line ${i + 2}: ${p.length} columns, expected ${head.length}`);
    return Object.fromEntries(head.map((h, j) => [h, p[j]]));
  });
}

function build() {
  const rows = readManifest()
    .filter((r) => r.plate_file && fs.existsSync(path.join(SRC, 'plates', r.plate_file)))
    .sort((a, b) => (hash(a.id) < hash(b.id) ? -1 : 1));
  const test15 = JSON.parse(fs.readFileSync(path.join(SRC, 'test15.json'), 'utf8'));
  const prev = new Map(JSON.parse(fs.readFileSync(path.join(SRC, 'result15.json'), 'utf8')).map((r) => [r.id, r]));

  const used = new Set();
  const out = [];
  const take = (r, stratum, extra = {}) => {
    used.add(strip(r.render_text));
    const p = prev.get(r.id);
    out.push({
      id: r.id,
      text: r.render_text,
      variant: r.variant || 'front',
      style: r.style || null,
      ornament: r.ornament || null,
      stratum,
      reroll_count: Number(r.reroll_count) || 0,
      gemini_plate: `${SRC_REL}/plates/${r.plate_file}`,
      ...(p ? { smartapi_2026_10_16: p.smart_file ? `${SRC_REL}/smartapi/${p.smart_file}` : null, smartapi_2026_10_16_error: p.error || null } : {}),
      ...extra,
    });
  };

  for (const t of test15) {
    const r = rows.find((x) => x.id === t.id);
    if (!r) throw new Error(`test15 id ${t.id} has no plate on disk`);
    take(r, 'test15');
  }
  const free = (r) => !used.has(strip(r.render_text)) && drawable(r.render_text);
  const fill = (stratum, n, pred) => {
    for (const r of rows) {
      if (out.filter((o) => o.stratum === stratum).length >= n) break;
      if (free(r) && pred(r)) take(r, stratum);
    }
  };
  const front = (r) => (r.variant || 'front') === 'front';
  const rr = (r) => Number(r.reroll_count) || 0;

  fill('hard', QUOTA.hard, (r) => rr(r) >= 1);
  fill('back', QUOTA.back, (r) => r.variant === 'back');
  fill('cap', QUOTA.cap, (r) => r.variant === 'cap' || r.variant === 'cap_side');
  // Titles round-robin over the title ROOT so eight rows are not eight المترجمة.
  const byRoot = new Map();
  for (const r of rows) {
    const root = titleRoot(r.render_text);
    if (!root || !front(r) || rr(r) !== 0 || words(r.render_text) > 4) continue;
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(r);
  }
  const roots = [...byRoot.keys()].sort();
  for (let round = 0, got = 0; got < QUOTA.title && roots.some((k) => byRoot.get(k).length > round); round++) {
    for (const k of roots) {
      const r = byRoot.get(k)[round];
      if (got >= QUOTA.title) break;
      if (r && free(r)) { take(r, 'title'); got++; }
    }
  }
  fill('long', QUOTA.long, (r) => front(r) && rr(r) === 0 && words(r.render_text) >= 5);
  fill('plain', QUOTA.plain, (r) => front(r) && rr(r) === 0 && !titleRoot(r.render_text) && words(r.render_text) >= 2 && words(r.render_text) <= 4);

  const counts = {};
  for (const o of out) counts[o.stratum] = (counts[o.stratum] || 0) + 1;
  return {
    _note: 'Golden set for scripts/callig-bench.js. Built by scripts/callig-golden-build.js (deterministic: sha256(id) order). '
      + `The images (gemini_plate = the plate the designer kept on prod; smartapi_2026_10_16 = the 10-16 SmartAPI trial) live in the UNTRACKED ${SRC_REL}/ folder on the owner's laptop — they are not in git. Paths are relative to the repo root.`,
    version: 1,
    source: `${SRC_REL}/manifest.csv`,
    counts,
    lines: out,
  };
}

const json = `${JSON.stringify(build(), null, 1)}\n`;
if (process.argv.includes('--check')) {
  const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === json;
  console.log(same ? 'golden set is up to date' : 'golden set DIFFERS from a fresh build');
  process.exit(same ? 0 : 1);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, json);
const { counts, lines } = JSON.parse(json);
console.log(`wrote ${path.relative(process.cwd(), OUT)} — ${lines.length} lines`, counts);
