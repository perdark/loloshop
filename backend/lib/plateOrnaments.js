// backend/lib/plateOrnaments.js — pass 2 of a SmartAPI plate, done by a script instead of the model.
//
// WHY. Pass 2 only scatters small pen marks into the white space around a finished name; it must
// never touch a letter. On SmartAPI it cost ~40 s per draw and up to three draws (the density
// retry), so it was most of the wait for a plate — measured 2026-10-12: pass 1 ≈ 25 s,
// pass 2 ≈ 40 s per try. This module does the same job in well under a second, with marks CUT FROM
// THE SHOP'S OWN REFERENCE PLATES (assets/calligraphy/marks/, curated by eye: slants, ticks,
// strokes, v-marks, small loops, damma, sin-marks — nothing that reads as a letter), and it is
// pixel-safe by construction: the letters are composited UNDER, never redrawn.
//
// HOW. Greedy void-filling, the way a calligrapher fills a تزيين: repeatedly take the emptiest
// point inside the name's block (distance transform of the ink), drop a mark there if it fits
// with clearance, repeat until the target density. Three placement rules carry over from the AI
// prompt because they were measured there (2026-09-29): never directly above/below an alif-like
// tall stroke (reads as a hamza), nothing at the two far ends of the line, marks stay inside the
// letters' own band.
//
// CALLIG_ORNAMENTS = script (default) | ai  — lib/smartapi.js reads it, and maps the ornament
// level to a density (marks per plate-height of width, lib/plateMarks.js's unit).
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const MARKS_DIR = path.join(__dirname, '..', 'assets', 'calligraphy', 'marks');
const ANALYSIS_W = 1000;
// «loop» is the small ه-shaped mark: kept rare, because beside a letter it can read as one.
// Owner 2026-10-13: «الزخارف يجب ان تكون اكبر واثخن». SCALE grows each mark from its size on the
// reference plate; BOLD thickens its stroke by a fraction of the letter-block height. Read at
// call time so an .env edit + restart can tune them.
// 2026-10-14, tuned side by side against an OpenRouter plate of the same name: many SMALL marks
// (≈30 on a three-word name, above AND below the line) read as the shop's look; a dozen big ones
// read as clutter. So the size came back down and the density went up.
const markScale = () => Number(process.env.CALLIG_MARK_SCALE ?? 0.85);
const markBold = () => Number(process.env.CALLIG_MARK_BOLD ?? 0.008);
// Share of marks placed ABOVE the middle of the letter block. Gemini's approved plates put 73%
// of their marks above (299 plates, 2026-10-20); a uniform scatter lands ~50/50 and reads busy.
// Unset → 0.5, the old uniform pick.
const markAbove = () => Number(process.env.CALLIG_MARK_ABOVE ?? 0.5);
const markClear = () => Number(process.env.CALLIG_MARK_CLEAR ?? 0.04);
const alifClear = () => Number(process.env.CALLIG_ALIF_CLEAR ?? 0.06);
// Pass 1 is the Amiri line re-inked, so it keeps Amiri's word spacing and a thin pen. OpenRouter's
// plates sit words close and ink heavier. Both are done here as pure geometry — whole blank
// columns removed between words, every stroke grown by a few pixels — so no letter changes shape.
const wordGap = () => Number(process.env.CALLIG_WORD_GAP ?? 0.05);
const letterBold = () => Number(process.env.CALLIG_LETTER_BOLD ?? 0.006);
const KIND_WEIGHT = { slant: 30, tick: 22, stroke: 12, vee: 14, loop: 3, damma: 12, sin: 7 };


let library = null;
async function loadLibrary() {
  if (library) return library;
  const index = JSON.parse(fs.readFileSync(path.join(MARKS_DIR, 'index.json'), 'utf8'));
  const byKind = {};
  for (const m of index) {
    // Tiles are stored as ink-darkness (white = ink). Force ONE channel: sharp may write them as RGB.
    const { data, info } = await sharp(path.join(MARKS_DIR, m.file)).removeAlpha().extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    (byKind[m.kind] ||= []).push({ ...m, alpha: data, w: info.width, h: info.height });
  }
  library = byKind;
  return library;
}

function pickKind(rand) {
  const total = Object.values(KIND_WEIGHT).reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (const [k, w] of Object.entries(KIND_WEIGHT)) { r -= w; if (r <= 0) return k; }
  return 'slant';
}

// Small deterministic PRNG so a test (or a reroll with a seed) can reproduce a plate.
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; };
}

function components(dark, W, H) {
  const seen = new Uint8Array(W * H); const out = []; const st = [];
  for (let s = 0; s < dark.length; s++) {
    if (!dark[s] || seen[s]) continue;
    let x0 = W; let x1 = 0; let y0 = H; let y1 = 0; let area = 0;
    st.push(s); seen[s] = 1;
    while (st.length) {
      const p = st.pop(); area++;
      const x = p % W; const y = (p - x) / W;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (dark[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    out.push({ x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  return out;
}

// Chamfer (3-4) distance to the nearest blocked pixel, in pixels.
function distance(blocked, W, H) {
  const INF = 1e9; const d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = blocked[i] ? 0 : INF;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 3);
    if (y > 0) {
      v = Math.min(v, d[i - W] + 3);
      if (x > 0) v = Math.min(v, d[i - W - 1] + 4);
      if (x < W - 1) v = Math.min(v, d[i - W + 1] + 4);
    }
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + 3);
    if (y < H - 1) {
      v = Math.min(v, d[i + W] + 3);
      if (x < W - 1) v = Math.min(v, d[i + W + 1] + 4);
      if (x > 0) v = Math.min(v, d[i + W - 1] + 4);
    }
    d[i] = v;
  }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

/**
 * Adds ornament marks to a finished pass-1 plate. Returns `{ buffer, marks }`.
 * `buffer` is a PNG on white, same trim/pad convention as lib/smartapi.js editImage.
 */
async function addOrnaments(plateBuffer, { seed = Date.now(), targetDensity = 10, scale = markScale(), above = markAbove() } = {}) {
  const lib = await loadLibrary();
  plateBuffer = await tightenAndInk(plateBuffer);
  const rand = rng(seed);
  const src = sharp(plateBuffer).flatten({ background: '#ffffff' }).greyscale();
  const meta = await src.metadata();
  const fullW = meta.width; const fullH = meta.height;
  const k = Math.min(1, ANALYSIS_W / fullW);
  const W = Math.round(fullW * k); const H = Math.round(fullH * k);
  const { data } = await sharp(plateBuffer).flatten({ background: '#ffffff' }).greyscale()
    .resize(W, H, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });

  const ink = new Uint8Array(W * H);
  for (let i = 0; i < ink.length; i++) ink[i] = data[i] < 140 ? 1 : 0;
  const comps = components(ink, W, H).filter((c) => c.area >= 8);
  if (!comps.length) return { buffer: plateBuffer, marks: 0 };
  const bx0 = Math.min(...comps.map((c) => c.x0)); const bx1 = Math.max(...comps.map((c) => c.x1));
  const by0 = Math.min(...comps.map((c) => c.y0)); const by1 = Math.max(...comps.map((c) => c.y1));
  const blockH = by1 - by0 + 1; const blockW = bx1 - bx0 + 1;

  // Where a mark may NOT go (beyond the ink itself).
  const blocked = new Uint8Array(W * H);
  for (let i = 0; i < blocked.length; i++) blocked[i] = ink[i];
  const endMargin = Math.round(Math.max(0.05 * blockW, 0.12 * blockH));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (y < by0 || y > by1 || x < bx0 + endMargin || x > bx1 - endMargin) blocked[y * W + x] = 1;
  }
  // Alif-like tall thin strokes: keep the column above and below them clear (hamza misreading).
  for (const c of comps) {
    if (c.h < 0.5 * blockH || c.w > 0.35 * c.h) continue;
    // 0.12 of the block each side (was 0.04): a mark slightly off the column still read as a hamza
    // under the alif («أكبر» → «إكبر», 2026-10-13).
    const m = Math.round(alifClear() * blockH);
    for (let y = by0; y <= by1; y++) {
      if (y >= c.y0 && y <= c.y1) continue;
      for (let x = Math.max(0, c.x0 - m); x <= Math.min(W - 1, c.x1 + m); x++) blocked[y * W + x] = 1;
    }
  }

  const target = Math.max(1, Math.round(targetDensity * (W / H)));
  // The stroke is thickened AFTER placement (full resolution), so the clearance reserves that room.
  const boldPx = Math.max(0, Math.round(markBold() * blockH / k)); // full-resolution pixels
  // 0.06 of the block, not 0.035: once marks got bigger and thicker (2026-10-13) one tucked right under
  // a ح read as the dot of a ج. A letter's own dots sit within ~0.05 of its body, so stay outside that.
  const clearance = Math.max(2, Math.round(markClear() * blockH + boldPx * k));
  const placed = [];
  let dist = distance(blocked, W, H);
  let misses = 0;

  while (placed.length < target && misses < 60) {
    // Blue-noise pick (Mitchell's best candidate): a few random roomy points, keep the emptiest.
    // Always taking the global emptiest point lined the marks up in rows along the block's top and
    // bottom edges; a small k keeps the spread even without the grid.
    let best = null;
    for (let tries = 0, found = 0; tries < 400 && found < 3; tries++) {
      const x = bx0 + Math.floor(rand() * blockW);
      const half = Math.floor(blockH / 2);
      const y = rand() < above ? by0 + Math.floor(rand() * half) : by0 + half + Math.floor(rand() * (blockH - half));
      const v = dist[y * W + x];
      if (v < clearance + 2) continue;
      found++;
      if (!best || v > best[0]) best = [v, y * W + x];
    }
    if (!best) { misses += 10; continue; }
    const [room, at] = best;
    const cx = at % W; const cy = (at - cx) / W;

    const kind = pickKind(rand);
    const choices = lib[kind]; const m = choices[Math.floor(rand() * choices.length)];
    // Size from the reference ratio (mark height ÷ letter-block height), shrunk to the room there.
    let mh = m.relH * blockH * scale * (0.8 + 0.25 * rand());
    const fit = (room - clearance) * 2;
    const scale0 = mh / m.h;
    const diag = Math.hypot(m.w, m.h) * scale0;
    if (diag > fit) mh *= fit / diag;
    if (mh < 0.06 * blockH) { misses++; markUsed(blocked, W, H, cx, cy, clearance * 2); dist = distance(blocked, W, H); continue; }
    const s = mh / m.h; const mw = Math.max(1, Math.round(m.w * s)); const mhh = Math.max(1, Math.round(m.h * s));
    const ox = Math.round(cx - mw / 2); const oy = Math.round(cy - mhh / 2);

    // Collision check on the scaled mark against blocked (with clearance via dist field).
    let ok = true;
    for (let y = 0; y < mhh && ok; y++) for (let x = 0; x < mw; x++) {
      const a = m.alpha[Math.min(m.h - 1, Math.floor(y / s)) * m.w + Math.min(m.w - 1, Math.floor(x / s))];
      if (a < 100) continue;
      const px = ox + x; const py = oy + y;
      if (px < 0 || py < 0 || px >= W || py >= H || dist[py * W + px] < clearance) { ok = false; break; }
    }
    if (!ok) { misses++; markUsed(blocked, W, H, cx, cy, Math.max(2, Math.round(clearance / 2))); dist = distance(blocked, W, H); continue; }

    placed.push({ m, x: ox / k, y: oy / k, w: mw / k, h: mhh / k });
    for (let y = 0; y < mhh; y++) for (let x = 0; x < mw; x++) {
      const a = m.alpha[Math.min(m.h - 1, Math.floor(y / s)) * m.w + Math.min(m.w - 1, Math.floor(x / s))];
      if (a >= 60) blocked[(oy + y) * W + (ox + x)] = 1;
    }
    // Spacing between marks: treat each placed mark's box as ink for the next search.
    markUsed(blocked, W, H, cx, cy, Math.round(Math.min(mw, mhh) / 2));
    dist = distance(blocked, W, H);
  }

  const overlays = await Promise.all(placed.map(async (p) => {
    const w = Math.max(1, Math.round(p.w)); const h = Math.max(1, Math.round(p.h));
    const alpha = await sharp(p.m.alpha, { raw: { width: p.m.w, height: p.m.h, channels: 1 } })
      .resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).extractChannel(0).raw().toBuffer();
    const r = boldPx; const W2 = w + 2 * r; const H2 = h + 2 * r;
    const bold = thicken(alpha, w, h, r);
    const rgba = Buffer.alloc(W2 * H2 * 4);
    for (let i = 0; i < W2 * H2; i++) rgba[i * 4 + 3] = bold[i]; // black ink, alpha = darkness
    return { input: await sharp(rgba, { raw: { width: W2, height: H2, channels: 4 } }).png().toBuffer(), left: Math.max(0, Math.round(p.x) - r), top: Math.max(0, Math.round(p.y) - r) };
  }));
  // composite() runs last in a sharp pipeline and leaves an alpha channel; flatten again in a second
  // pass so the plate is plain RGB on white, exactly like a model-drawn one.
  const composed = await sharp(plateBuffer).flatten({ background: '#ffffff' }).composite(overlays).png().toBuffer();
  const buffer = await sharp(composed).flatten({ background: '#ffffff' }).removeAlpha().png().toBuffer();
  return { buffer, marks: placed.length };
}

/** Removes blank columns between words beyond wordGap() of the ink height, then grows the ink. */
async function tightenAndInk(buf) {
  const { data, info } = await sharp(buf).flatten({ background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width; const H = info.height;
  const col = new Uint32Array(W); let y0 = H; let y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[y * W + x] < 140) { col[x]++; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (y1 < 0) return buf;
  const bh = y1 - y0 + 1; const maxGap = Math.round(wordGap() * bh);
  let first = 0; while (!col[first]) first++;
  let last = W - 1; while (!col[last]) last--;
  const keep = []; let run = [];
  const flush = () => { keep.push(...run.slice(0, maxGap)); run = []; };
  for (let x = 0; x < W; x++) {
    if (x > first && x < last && !col[x]) { run.push(x); continue; }
    flush(); keep.push(x);
  }
  flush();
  const W2 = keep.length; const out = Buffer.alloc(W2 * H);
  for (let y = 0; y < H; y++) for (let i = 0; i < W2; i++) out[y * W2 + i] = data[y * W + keep[i]];
  const r = Math.round(letterBold() * bh);
  let inked = out;
  if (r > 0) {
    const offs = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) offs.push(dy * W2 + dx);
    inked = Buffer.alloc(W2 * H, 255);
    for (let y = r; y < H - r; y++) for (let x = r; x < W2 - r; x++) {
      const i = y * W2 + x; let m = 255;
      for (const d of offs) { const v = out[i + d]; if (v < m) m = v; }
      inked[i] = m;
    }
  }
  return sharp(inked, { raw: { width: W2, height: H, channels: 1 } }).png().toBuffer();
}

// Grey-level dilation by a disc of radius r: every stroke grows r pixels on each side.
function thicken(alpha, w, h, r) {
  const W2 = w + 2 * r; const H2 = h + 2 * r;
  const src = new Uint8Array(W2 * H2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) src[(y + r) * W2 + x + r] = alpha[y * w + x];
  if (!r) return src;
  const offs = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) offs.push([dx, dy]);
  const out = new Uint8Array(W2 * H2);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    let m = 0;
    for (const [dx, dy] of offs) {
      const xx = x + dx; const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W2 || yy >= H2) continue;
      const v = src[yy * W2 + xx]; if (v > m) { m = v; if (m === 255) break; }
    }
    out[y * W2 + x] = m;
  }
  return out;
}

function markUsed(blocked, W, H, cx, cy, r) {
  for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) blocked[y * W + x] = 1;
    }
  }
}

module.exports = { addOrnaments, _internals: { loadLibrary, distance, components } };
