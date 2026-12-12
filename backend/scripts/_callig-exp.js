// Throwaway experiment (not committed): compare pass-1/pass-2 prompt variants on real names.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const sm = require('../lib/smartapi');
const P = require('../lib/calligraphyPrompt');
const OUT = process.argv[2];
const names = (process.argv[3] || 'مضر محمد عطالله').split(',');
const variant = process.argv[4] || 'all';

const BASELINE = 'All the words sit on ONE shared baseline: the bottom of every word rests on the same '
  + 'horizontal line, no word is lower or higher than another, and the line does not slope or wave. '
  + 'Each word stays a separate word with a clear gap before the next one.';
function pass1B() {
  return P.buildSmartApiPrompt({}).replace("Keep IMAGE 1's layout: the words stay on ONE line, side by side.",
    "Keep IMAGE 1's word order on ONE line. " + BASELINE);
}
const ORN_B = [
  'Edit IMAGE 1: it is a finished Arabic calligraphy name. Do NOT change, move, redraw or thicken ANY',
  'letter or dot — the lettering must stay pixel-identical.',
  'ADD traditional Thuluth decoration exactly in the manner of IMAGE 2: a VARIED mix of small marks —',
  'thin vertical strokes, tiny fatha/damma/shadda-like shapes, small v-shaped marks and tiny loops —',
  'filling the empty white space ABOVE the letters AND the empty gaps BELOW the baseline, spread evenly',
  'so the whole name reads as one rich, balanced block like IMAGE 2. Keep each mark small and much',
  'thinner than the letters.',
  'Never place a mark directly above or below an alif, and never where it could be read as a dot, a',
  'hamza or a letter. Nothing at the two far ends of the line.',
  'Everything stays on the one line. Black ink on pure white.',
].join(' ');

(async () => {
  const jobs = [];
  for (const name of names) {
    if (variant === 'all' || variant === 'A') jobs.push(['A', name, P.buildSmartApiPrompt({}), P.buildSmartApiOrnamentPrompt({ variant: 'front' })]);
    if (variant === 'all' || variant === 'B') jobs.push(['B', name, pass1B(), ORN_B]);
  }
  await Promise.all(jobs.map(async ([v, name, p1, p2], i) => {
    const t = Date.now();
    try {
      const ed = sm._internals.editImage;
      const style = fs.readFileSync(path.join(__dirname, '..', 'assets', 'calligraphy', 'style-ref.png'));
      const letters = await ed(p1, [await sm.textImage(name), style]);
      fs.writeFileSync(path.join(OUT, `${v}_${i}_pass1.png`), letters.buffer);
      const dec = await ed(p2, [letters.buffer, style]);
      const r = { buffer: dec.buffer, cost: letters.cost + dec.cost };
      const f = path.join(OUT, `${v}_${i}.png`);
      fs.writeFileSync(f, r.buffer);
      console.log(v, name, f, Math.round((Date.now() - t) / 1000) + 's', '$' + r.cost.toFixed(4));
    } catch (e) { console.log(v, name, 'ERR', e.code, e.message); }
  }));
})();
