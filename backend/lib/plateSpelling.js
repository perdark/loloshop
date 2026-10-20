// backend/lib/plateSpelling.js — did pass 1 draw EVERY letter the student typed?
//
// WHY NOT ASK A MODEL. Measured 2026-10-13 on real SmartAPI plates: a vision model told the
// intended name «sees» it (missed both real drops), and a blind forced choice between the name
// and every one-letter-shorter variant picked the REAL-WORD option every time — «الساعدي» over
// the drawn «اساعدي». A reader's language prior is exactly the wrong tool for a missing letter.
//
// WHAT WORKS. Pass 1 is told to keep IMAGE 1's layout (the name typeset in Amiri), and it does:
// overlaid, the plate sits on the typeset text within a few pixels, word by word. So a letter the
// model dropped is typeset ink with NO plate ink anywhere near it, and a letter it invented is
// plate ink with no typeset ink near it. Each typeset piece is aligned to the plate on its own
// (a small shift search), then the largest uncovered blob is measured in units of the line height.
// Pure pixels, no network, ~100 ms.
const sharp = require('sharp');

const NORM_H = 200;

async function mask(buffer, W, H) {
  const { data } = await sharp(buffer).flatten({ background: '#ffffff' }).greyscale()
    .trim({ threshold: 40 }).resize(W, H, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  const m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = data[i] < 128 ? 1 : 0;
  return m;
}

function components(m, W, H) {
  const seen = new Uint8Array(W * H); const out = []; const st = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    const px = []; st.push(s); seen[s] = 1;
    while (st.length) {
      const p = st.pop(); px.push(p);
      const x = p % W; const y = (p - x) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (m[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    out.push(px);
  }
  return out;
}

// Chamfer distance to the nearest ink pixel (pixels).
function distance(m, W, H) {
  const d = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) d[i] = m[i] ? 0 : 1e9;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 3);
    if (y > 0) { v = Math.min(v, d[i - W] + 3); if (x > 0) v = Math.min(v, d[i - W - 1] + 4); if (x < W - 1) v = Math.min(v, d[i - W + 1] + 4); }
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + 3);
    if (y < H - 1) { v = Math.min(v, d[i + W] + 3); if (x < W - 1) v = Math.min(v, d[i + W + 1] + 4); if (x > 0) v = Math.min(v, d[i + W - 1] + 4); }
    d[i] = v;
  }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

// For every pixel, the label of the nearest labelled pixel (chamfer propagation).
function nearestLabel(label, W, H) {
  const d = new Float32Array(W * H); const l = Int32Array.from(label);
  for (let i = 0; i < d.length; i++) d[i] = label[i] >= 0 ? 0 : 1e9;
  const step = (i, j, c) => { if (d[j] + c < d[i]) { d[i] = d[j] + c; l[i] = l[j]; } };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (x > 0) step(i, i - 1, 3);
    if (y > 0) { step(i, i - W, 3); if (x > 0) step(i, i - W - 1, 4); if (x < W - 1) step(i, i - W + 1, 4); }
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x;
    if (x < W - 1) step(i, i + 1, 3);
    if (y < H - 1) { step(i, i + W, 3); if (x < W - 1) step(i, i + W + 1, 4); if (x > 0) step(i, i + W - 1, 4); }
  }
  return l;
}

function ownInkNear(to, nearest, W, H, x, y, reach, id) {
  for (let dy = -reach; dy <= reach; dy++) {
    const yy = y + dy; if (yy < 0 || yy >= H) continue;
    for (let dx = -reach; dx <= reach; dx++) {
      const xx = x + dx; if (xx < 0 || xx >= W || dx * dx + dy * dy > reach * reach) continue;
      const q = yy * W + xx;
      if (to[q] && nearest[q] === id) return true;
    }
  }
  return false;
}

function bestShift(px, W, H, dTo, reach, cx, cy, rx, ry, step = 1) {
  let best = null;
  for (let dy = cy - ry; dy <= cy + ry; dy += step) {
    for (let dx = cx - rx; dx <= cx + rx; dx += step) {
      let hit = 0;
      for (let k = 0; k < px.length; k += 2) {
        const p = px[k]; const x = (p % W) + dx; const y = ((p - (p % W)) / W) + dy;
        if (x >= 0 && y >= 0 && x < W && y < H && dTo[y * W + x] <= reach) hit++;
      }
      // Ties go to the smaller move: an unexplained piece must not wander to a neighbour.
      if (!best || hit > best.hit || (hit === best.hit && Math.abs(dx - cx) + Math.abs(dy - cy) < Math.abs(best.dx - cx) + Math.abs(best.dy - cy))) best = { hit, dx, dy };
    }
  }
  return best;
}

/**
 * Aligns `from` onto `to` piece by piece and reports what of `from` has no `to` ink near it.
 *  · `blob`  — the largest uncovered blob of the letter bodies, area ÷ H².
 *  · `dots`  — dots of `from` with nothing drawn where they should be.
 */
function orphans(from, to, W, H, reach, { owned = true } = {}) {
  const dTo = distance(to, W, H);
  const pieces = components(from, W, H).map((px) => {
    let sx = 0; let sy = 0;
    for (const p of px) { sx += p % W; sy += (p - (p % W)) / W; }
    return { px, cx: sx / px.length, cy: sy / px.length };
  });
  const bigMin = 0.0015 * H * H;
  const big = pieces.filter((c) => c.px.length >= bigMin);
  const small = pieces.filter((c) => c.px.length < bigMin && c.px.length >= 0.0002 * H * H);
  if (!big.length) return { blob: 0, tall: 0, dots: 0, strayDots: 0 };

  // Each letter body takes the move that sits it best on the drawing. Then a body that landed ON
  // another body is not «found»: measured 2026-10-13, the typeset ا of «الدين» slid onto the ل
  // beside it when the model had dropped it — free search alone hid exactly the missing letter,
  // while holding every piece to its neighbours' move broke a correct «ثامر» whose ر sweep the
  // model drew wider than the font. Overlap catches the first and leaves the second alone.
  const rx = Math.round(0.05 * W); const ry = Math.round(0.12 * H);
  // A DOT never searches on its own: free to slide, the three dots of a ش settle on any ink nearby
  // and «قاشم» passes as «قاسم» (measured 2026-10-13). It moves with the nearest letter body.
  const dotMax = 0.005 * H * H;
  const bodies = big.filter((c) => c.px.length > dotMax);
  for (const c of (bodies.length ? bodies : big)) {
    const coarse = bestShift(c.px.filter((_, i) => i % 3 === 0), W, H, dTo, reach, 0, 0, rx, ry, 2);
    const fine = bestShift(c.px, W, H, dTo, reach, coarse.dx, coarse.dy, 2, 2, 1);
    c.dx = fine.dx; c.dy = fine.dy;
  }
  for (const c of big) {
    if (c.dx !== undefined) continue;
    let host = bodies[0]; let hd = Infinity;
    for (const b of bodies) {
      // distance from the dot to the body's nearest pixel, sampled
      for (let k = 0; k < b.px.length; k += 7) {
        const p = b.px[k]; const d = Math.hypot((p % W) - c.cx, ((p - (p % W)) / W) - c.cy);
        if (d < hd) { hd = d; host = b; }
      }
    }
    c.dx = host.dx; c.dy = host.dy;
  }
  // Every drawn pixel belongs to the NEAREST aligned typed piece. A typed pixel only counts as
  // drawn when ink within reach belongs to its own piece: a dropped standalone ا sits a few pixels
  // from the ل beside it, and that ل's ink is the ل's, not the alif's.
  big.sort((p, q) => q.px.length - p.px.length);
  const label = new Int32Array(W * H).fill(-1);
  big.forEach((c, id) => {
    for (const p of c.px) {
      const x = (p % W) + c.dx; const y = ((p - (p % W)) / W) + c.dy;
      if (x >= 0 && y >= 0 && x < W && y < H && label[y * W + x] === -1) label[y * W + x] = id;
    }
  });
  const nearest = nearestLabel(label, W, H);
  const orphan = new Uint8Array(W * H);
  big.forEach((c, id) => {
    for (const p of c.px) {
      const x = (p % W) + c.dx; const y = ((p - (p % W)) / W) + c.dy;
      const inside = x >= 0 && y >= 0 && x < W && y < H;
      if (owned ? !ownInkNear(to, nearest, W, H, x, y, reach, id) : (!inside || dTo[y * W + x] > reach)) orphan[p] = 1;
    }
  });
  // Dots (pieces no bigger than dotMax) that are mostly unexplained: a ش drawn for a typed س, a
  // خ for a ح. Counted per piece, because three stray dots never merge into one large blob.
  let strayDots = 0;
  for (const c of big) {
    if (c.px.length > dotMax) continue;
    let n = 0; for (const p of c.px) if (orphan[p]) n++;
    if (n >= 0.6 * c.px.length) strayDots++;
  }
  let blob = 0; let tall = 0;
  for (const px of components(orphan, W, H)) {
    if (px.length > blob) blob = px.length;
    // An upright orphan (taller than wide) is what an extra ا/ل looks like; a flourish is flat.
    let y0 = H; let y1 = 0; let x0 = W; let x1 = 0;
    for (const p of px) { const x = p % W; const y = (p - x) / W; if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; }
    const h = y1 - y0 + 1; const w = x1 - x0 + 1;
    if (px.length >= 0.0008 * H * H && w <= 0.6 * h && h > tall) tall = h;
  }

  // A dot moves with the nearest letter body; it is missing when nothing is drawn where it lands.
  let dots = 0;
  for (const d of small) {
    let host = big[0]; let hd = Infinity;
    for (const c of big) { const dd = Math.hypot(c.cx - d.cx, c.cy - d.cy); if (dd < hd) { hd = dd; host = c; } }
    let hit = 0;
    for (const p of d.px) {
      const x = (p % W) + host.dx; const y = ((p - (p % W)) / W) + host.dy;
      if (x >= 0 && y >= 0 && x < W && y < H && dTo[y * W + x] <= reach) hit++;
    }
    if (hit < 0.3 * d.px.length) dots++;
  }
  return { blob: blob / (H * H), tall: tall / H, dots, strayDots };
}

/**
 * Compares a pass-1 plate with the typeset text it was drawn from. `missing` is the largest piece
 * of the typed text with nothing drawn near it; `extra` the largest drawn piece the text does not
 * explain. Both in line-height² units.
 */
async function compare(plateBuffer, typesetBuffer) {
  const meta = await sharp(plateBuffer).flatten({ background: '#ffffff' }).trim({ threshold: 40 }).toBuffer({ resolveWithObject: true });
  const H = NORM_H; const W = Math.max(H, Math.round(H * meta.info.width / meta.info.height));
  const [plate, typeset] = await Promise.all([mask(plateBuffer, W, H), mask(typesetBuffer, W, H)]);
  const reach = Math.max(2, Math.round(0.045 * H));
  const miss = orphans(typeset, plate, W, H, reach);
  const extra = orphans(plate, typeset, W, H, reach);
  const extraFree = orphans(plate, typeset, W, H, reach, { owned: false });
  return {
    missing: Number(miss.blob.toFixed(4)), missingDots: miss.dots,
    extra: Number(extra.blob.toFixed(4)), extraFree: Number(extraFree.blob.toFixed(4)),
    extraTall: Number(extra.tall.toFixed(3)), extraFreeTall: Number(extraFree.tall.toFixed(3)),
    missingDotsN: miss.strayDots, extraDotsN: extraFree.strayDots, extraDotsOwn: extra.strayDots,
  };
}

// ─── the «ال» question ──────────────────────────────────────────────────────────────────────────
// The pixel check has ONE measured blind spot, and it is the drop the model actually makes: the ل
// of a word-initial «ال» («الساعدي» → «اساعدي», twice in two runs on 2026-10-13). The typed ل sits
// beside the typed ا, so the drawn ا's ink can stand in for both. A vision model asked to READ the
// name sees «الساعدي» regardless; asked one narrow COUNTING question about one spot — without the
// name — it answered 12 of 13 correct plates right and caught the drop 4 of 4 times.
const ORDINAL = ['FIRST (rightmost)', 'SECOND from the right', 'THIRD from the right', 'FOURTH from the right', 'FIFTH from the right'];
const TALL = 'اأإآل';

/** One question per word that starts with «ال»: where to look and how many tall strokes to expect. */
function alQuestions(text) {
  const words = String(text).trim().split(/\s+/);
  const n = words.length;
  const out = [];
  words.forEach((w, i) => {
    if (!w.startsWith('ال') || i >= ORDINAL.length) return;
    let expect = 0;
    for (const ch of w) { if (TALL.includes(ch)) expect++; else break; }
    const which = n === 1 ? 'the only word' : (i === n - 1 ? 'the LAST word (the leftmost one)' : `the ${ORDINAL[i]} word`);
    out.push({
      word: w,
      expect,
      prompt: `This image shows Arabic calligraphy: ${n} word${n > 1 ? 's' : ''} on one line, read right to left. `
        + `Look ONLY at ${which}. At its start (its RIGHT end), before the first letter that is NOT a tall upright `
        + 'stroke, how many separate TALL VERTICAL strokes stand side by side? Count only full-height upright '
        + 'strokes, not small marks. Reply JSON only: {"tall_strokes": <number>}',
    });
  });
  return out;
}

/**
 * The decision. Calibrated 2026-10-13 on real SmartAPI pass-1 draws (docs/experiments/2026-10-13-spelling):
 * 24 correctly drawn names against 19 drawn with one letter extra or swapped and 13 with one missing.
 *  · missing    — a typed letter with no ink near it (dropped letter).
 *  · extraFree  — drawn ink no typed letter explains (extra letter, or ر/ل drawn for a د).
 *  · extraTall  — that ink stands upright: an extra ا/ل, the commonest real swap («البلبيري»).
 *  · extraDots  — a dot the typed name does not have (ش for س).
 *  · extraOwn without height — a dot on a letter the typed name has none on (خ for ح); the same
 *    signal WITH height is a correct but differently spaced ا, so it is ignored.
 */
const LIMITS = { missing: 0.0015, extraFree: 0.005, extraTall: 0.19, extraOwnFlat: 0.006 };
function verdict(r) {
  if (r.missing > LIMITS.missing) return { ok: false, why: `missing ${r.missing}` };
  if (r.extraFree > LIMITS.extraFree) return { ok: false, why: `extra ${r.extraFree}` };
  if (r.extraFreeTall >= LIMITS.extraTall) return { ok: false, why: `extra upright ${r.extraFreeTall}` };
  if (r.extraDotsN >= 1) return { ok: false, why: 'extra dot' };
  if (r.extra > LIMITS.extraOwnFlat && r.extraTall === 0) return { ok: false, why: `extra flat ${r.extra}` };
  return { ok: true, why: '' };
}

module.exports = { compare, verdict, alQuestions, LIMITS };
