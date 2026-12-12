// One-off: GPT Image 2.5 Flare on the 64 golden lines, sheets of 5 like prod, + script ornaments.
require('dotenv').config({ quiet: true });
const fs = require('fs'), path = require('path');
const { buildSheetPrompt, buildSinglePrompt } = require('../lib/calligraphyPrompt');
const { cropSheet } = require('../lib/sheetCrop');
const { addOrnaments } = require('../lib/plateOrnaments');
const OUT = process.argv[2]; const MODEL = 'openai/gpt-image-2.5-flare';
const golden = require('../test/fixtures/callig-golden.json').lines;
const pv = (v) => (v === 'cap_side' ? 'cap' : v);
async function img(prompt, resolution, aspect) {
  const r = await fetch('https://openrouter.ai/api/v1/images', { method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, prompt, resolution, aspect_ratio: aspect, n: 1, output_format: 'png' }) });
  const j = await r.json(); const b64 = j?.data?.[0]?.b64_json;
  if (!b64) throw new Error(`${r.status} ${JSON.stringify(j).slice(0, 160)}`);
  return { buf: Buffer.from(b64, 'base64'), cost: Number(j?.usage?.cost || 0) };
}
(async () => {
  const groups = {};
  for (const l of golden) (groups[pv(l.variant)] ||= []).push(l);
  const sheets = [];
  for (const [v, ls] of Object.entries(groups)) for (let i = 0; i < ls.length; i += 5) sheets.push({ v, ls: ls.slice(i, i + 5) });
  const res = {}; let total = 0; let calls = 0;
  await Promise.all(sheets.map(async (s, si) => {
    const solo = s.ls.length === 1;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const g = solo ? await img(buildSinglePrompt(s.ls[0].text, s.v, null, null, null), '1K', '1:1')
                       : await img(buildSheetPrompt(s.ls.map((l) => l.text), s.v, null, null), '2K', '9:16');
        total += g.cost; calls++;
        fs.writeFileSync(path.join(OUT, 'sheets', `${si}_${attempt}.png`), g.buf);
        const { plates } = solo ? { plates: [g.buf] } : await cropSheet(g.buf, s.ls.length);
        if (plates.length !== s.ls.length) { console.log('sheet', si, 'crop', plates.length, '/', s.ls.length); continue; }
        for (const [k, l] of s.ls.entries()) {
          fs.writeFileSync(path.join(OUT, 'plates', `${l.id}.png`), plates[k]);
          let orn = null;
          try { orn = (await addOrnaments(plates[k], { targetDensity: 10, seed: 7 })).buffer; fs.writeFileSync(path.join(OUT, 'plates', `${l.id}.orn.png`), orn); } catch (e) { console.log('orn fail', l.id, e.message); }
          res[l.id] = { text: l.text, variant: l.variant, gemini: l.gemini_plate, reroll_count: l.reroll_count, flare: `plates/${l.id}.png`, orn: orn ? `plates/${l.id}.orn.png` : null, sheet: si, attempt };
        }
        console.log('sheet', si, 'OK', s.ls.length, 'names, attempt', attempt, '$' + g.cost);
        return;
      } catch (e) { console.log('sheet', si, 'ERR', e.message); }
    }
    for (const l of s.ls) res[l.id] = { text: l.text, variant: l.variant, gemini: l.gemini_plate, flare: null, failed: true };
  }));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ model: MODEL, total_usd: total, calls, lines: golden.map((l) => res[l.id]) }, null, 1));
  console.log('TOTAL $' + total.toFixed(3), 'calls', calls);
})();
