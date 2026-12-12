// One-off experiment (2026-10-29): Flare-specific prompts on the golden lines. Local only.
// Usage: node scripts/_flare-engineer.js <outDir> <variant> [limit]
require('dotenv').config({ quiet: true });
const fs = require('fs'), path = require('path');
const { cropSheet } = require('../lib/sheetCrop');
const { addOrnaments } = require('../lib/plateOrnaments');
const MODEL = 'openai/gpt-image-2.5-flare';
const [OUT, VARIANT, LIMIT] = process.argv.slice(2);
fs.mkdirSync(path.join(OUT, VARIANT, 'plates'), { recursive: true });
const golden = require('../test/fixtures/callig-golden.json').lines.filter((l) => process.env.ALL || l.variant === 'front').slice(0, Number(LIMIT) || 999);

const spell = (t) => t.split(/\s+/).map((w) => [...w.replace(/[ً-ْٰ]/g, '')].join(' ')).join('  |  ');
const strip = (t) => t.replace(/[ً-ْٰ]/g, '');

const HAND = {
  thuluth: 'Hand: classical Iraqi THULUTH JALI (جلي الثلث) by a master calligrapher — tall alifs and lams with the hooked Thuluth head, long elongated sweeping tails and curves, elegant kashida stretches, light overlaps inside the line. NOT Naskh, NOT a typed font.',
  diwani: 'Hand: DIWANI JALI (جلي الديواني) by a master calligrapher — flowing rounded letters, rich curves, elegant interlocking within the line. NOT Naskh, NOT a typed font.',
};
const WEIGHT = 'Pen: a WIDE broad-nib reed pen, VERY HEAVY ink. The thickest strokes are about one fifth of the letter height — bold, solid, black, like a bold Jali panel, never thin or wiry. Strong thick-and-thin contrast: thick on the downstrokes and bowls, tapering only at the stroke ends.';
const NOMARKS = 'NO diacritics of any kind: no fatha, kasra, damma, sukun, shadda, tanween, small alif, maddah or decorative harakat — only the base letters and their own dots. No ornaments, no flourishes, no stars, no border, no punctuation, no quotation marks, no Latin text, no numbering.';
const CANVAS = 'Pure black ink on a flat pure white (#FFFFFF) background, like a clean vector scan. No paper, texture, shadow or tint.';

const { buildSheetPrompt } = require('../lib/calligraphyPrompt');
const FLOW = 'Make it look hand-written by a master, not typed: elongated kashida stretches, long sweeping tails, varied letter heights, graceful rhythm.';
function prompt(names, variant) {
  if (variant.startsWith('base')) return [buildSheetPrompt(names, 'front', null, null), WEIGHT, NOMARKS].join(' ');
  const nolist = variant.includes('nolist');
  const hand = HAND[variant.startsWith('diwani') ? 'diwani' : 'thuluth'];
  const lines = names.map((n, i) => nolist ? `Line ${i + 1}: «${strip(n)}»` : `Line ${i + 1}: «${strip(n)}» — letters: ${spell(n)}`).join('\n');
  return [
    'Artwork for machine embroidery on a graduation sash: Arabic names in hand calligraphy.',
    `Write exactly ${names.length} separate lines, stacked top to bottom, each in its own horizontal band with wide white gaps between bands. Each line is ONE horizontal row reading right to left, a wide strip at least four times wider than tall, filling most of the canvas width. Never break a name onto two rows.`,
    'SPELLING IS THE TOP PRIORITY: write each line with EXACTLY these letters in this order — do not add, drop, merge or substitute any letter, keep every dot on its own letter, no extra alif.',
    lines,
    hand, WEIGHT, variant.includes('flow') ? FLOW : null, NOMARKS, CANVAS,
  ].filter(Boolean).join('\n\n');
}

async function img(p, resolution, aspect) {
  const r = await fetch('https://openrouter.ai/api/v1/images', { method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt: p, resolution, aspect_ratio: aspect, n: 1, output_format: 'png' }) });
  const j = await r.json(); const b64 = j?.data?.[0]?.b64_json;
  if (!b64) throw new Error(`${r.status} ${JSON.stringify(j).slice(0, 160)}`);
  return { buf: Buffer.from(b64, 'base64'), cost: Number(j?.usage?.cost || 0) };
}

(async () => {
  const sheets = []; for (let i = 0; i < golden.length; i += 5) sheets.push(golden.slice(i, i + 5));
  const res = {}; let total = 0, calls = 0;
  await Promise.all(sheets.map(async (ls, si) => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const g = await img(prompt(ls.map((l) => l.text), VARIANT), '2K', '9:16');
        total += g.cost; calls++;
        fs.writeFileSync(path.join(OUT, VARIANT, `sheet${si}_${attempt}.png`), g.buf);
        const { plates } = await cropSheet(g.buf, ls.length);
        if (plates.length !== ls.length) { console.log(VARIANT, 'sheet', si, 'crop', plates.length); continue; }
        for (const [k, l] of ls.entries()) {
          const f = `${VARIANT}/plates/${l.id}.png`; fs.writeFileSync(path.join(OUT, f), plates[k]);
          let orn = null;
          try { fs.writeFileSync(path.join(OUT, `${VARIANT}/plates/${l.id}.orn.png`), (await addOrnaments(plates[k], { targetDensity: 10, seed: 7 })).buffer); orn = `${VARIANT}/plates/${l.id}.orn.png`; } catch (e) { console.log('orn', e.message); }
          res[l.id] = { flare: f, orn };
        }
        return;
      } catch (e) { console.log(VARIANT, 'sheet', si, 'ERR', e.message); }
    }
  }));
  fs.writeFileSync(path.join(OUT, VARIANT, 'results.json'), JSON.stringify({ variant: VARIANT, total_usd: total, calls, ids: golden.map((l) => l.id), res }, null, 1));
  console.log(VARIANT, 'TOTAL $' + total.toFixed(3), 'calls', calls, 'names', golden.length, 'ok', Object.keys(res).length);
})();
