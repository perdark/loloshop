// backend/lib/calligraphyPrompt.js — variant- and style-aware calligraphy prompt builders.
//
// ⚠️ Nothing a STUDENT typed ever reaches these strings. A style arrives as an id from the
// closed list in lib/calligraphyStyles.js and `element` is a single motif word the designer
// approved. The student's own sentence stays on the order line where it belongs.
const { styleClause } = require('./calligraphyStyles');

// ⚠️ OWNER RULING 2026-09-15: THE DIACRITICS STAY. DO NOT REMOVE «masterful diacritics» AGAIN.
// `7a7e5ee` (2026-09-14) took that phrase out to stop the vocalised names and the stray glyphs
// that ride along with them. It worked — measured again today, the prompt without it returns
// 5/5 bare, correctly spelled names. But it also flattened the hand, and the owner's verdict on
// the result was «هذا خط عادي»: a graduation sash is a keepsake, and a typeset-looking name is
// not what the shop sells. `7a7e5ee` is therefore REVERTED here, deliberately, with the cost
// known and accepted: plates come back vocalised (مُصَطفى, زَيْنَب سُلَيمان) and occasionally
// carry a stray mark, and the shop absorbs that rather than stitch a font.
//
// ⚠️ THIS IS A TASTE DECISION THAT ONLY THE OWNER CAN MAKE — it is not a bug waiting to be
// found. Eight prompt variants were measured against `google/gemini-3.1-flash-image` on
// 2026-09-15, five names each, and the tradeoff held in every one of them: the bare rule moved
// late (0/5 bare), shortened and early (3/5), repeated at both ends (0/5), the hand named with
// honorifics (0/5), an al-Baghdadi/ijazah framing (0/5), an embroidery-stencil justification
// (0/5), and `google/gemini-3-pro-image`, which additionally stamped a fake calligrapher's SEAL
// on every line. The ONE wording that produced bare names AND a heavier hand was deleting the
// ornament clause entirely — and the owner rejected that output too.
//   · In this model «masterful Thuluth» and «no harakat» are ANTI-CORRELATED, because the
//     specimens it learned from are vocalised. Asking for one asks for the other. No amount of
//     prohibition separates them; naming the marks to forbid them makes the model draw MORE.
//   · So do not re-open this as a prompt-engineering problem. The next real move is a different
//     tool — a licensed Thuluth OpenType face rendered server-side, or the shop's own DST
//     reference set — both of which give a correct bare name deterministically and for free.
// If a future session is tempted to strip the diacritics again, the owner has now asked for
// them TWICE. Ask before touching this line.

const BASE = [
  'Elegant Arabic Thuluth calligraphy, pure black ink on a PURE FLAT WHITE (#FFFFFF) background.',
  'The background must be plain solid white only — no paper texture, no grain, no cream or beige tint,',
  'no gradient, no shadow, no off-white. Broad-nib pen with strong thick/thin contrast, masterful',
  'diacritics, balanced spacing.',
].join(' ');

const NEG = 'No underlines, no quotation marks, no frames, no borders, no boxes, no numbering, no Latin text, no watermark.';

// Owner decision 2026-08-26: the sash FRONT is now as plain as the back. It used to carry
// «add small floated decorative ornaments» while the back was told to use less than half of
// that — two panels of one sash that did not look like a set. They now share ONE string, so
// they cannot drift apart again, and the back's old wording (which described itself relative
// to «the front») is gone: once both are minimal, a comparison to the other panel means
// nothing and would only give the model something to over-read.
//
// ⚠️ `cap` deliberately KEEPS the ornaments — the cap is a separate garment, not the other
// half of the sash. `cap_side` never reaches this table: calligraphyEngine.js:16 maps it to
// `cap` first. So front/back/cap are the only three keys that can ever be looked up here.
const MINIMAL =
  'Use minimal ornamentation — at most one or two tiny floated ornaments total; keep it mostly ' +
  'clean plain letters with no decorative filler around the words.';

const ORNAMENT = {
  front: MINIMAL,
  back:  MINIMAL,
  cap:   'Add small floated decorative ornaments around the words.',
};

// The style knob (lib/calligraphyStyles.js) is a SHEET-level clause, not a per-name one: the
// batcher groups pending plates by (variant, style) so one sheet is always one style. Mixing
// several styles inside one image makes the model drift and ruins all ten names — and a ruined
// sheet is a $0.10 re-run, not a free retry.
function styleFor(variant, style = null) {
  const extra = styleClause(style);
  return [BASE, ORNAMENT[variant] || ORNAMENT.front, extra, NEG].filter(Boolean).join(' ');
}

// buildSheetPrompt accepts items as plain strings OR { text, element } objects.
// element is an optional decorative motif word drawn beside the name on the SAME line.
function buildSheetPrompt(items, variant = 'front', style = null) {
  // Normalize: plain string → { text, element: null }
  const normalized = items.map((it) =>
    typeof it === 'string'
      ? { text: it, element: null }
      : { text: it.text, element: it.element || null }
  );

  const list = normalized.map(({ text, element }) => {
    if (element) {
      return `- ${text}   ⟨draw a small, simple, solid black-ink motif of «${element}» right beside this name, on the SAME line and close to the letters — do NOT put it on its own separate line⟩`;
    }
    return `- ${text}`;
  }).join('\n');

  return [
    styleFor(variant, style),
    `Write each of the following ${normalized.length} Arabic names as its own separate centered line,`,
    'stacked vertically top to bottom, and SPREAD THEM OUT to fill the whole height of the image.',
    'CRITICAL — line separation: leave a VERY LARGE empty white gap between every consecutive line,',
    'at least TWICE the height of the text itself. Each name (including all its diacritics, dots and',
    'tall letters) must sit completely alone with wide empty margins above and below it — no part of',
    'any name may come near, touch or overlap the line above or below it. The vertical gap BETWEEN',
    'names must be clearly much bigger than the gaps inside a single name, so every line can be cleanly',
    'cropped out on its own. Distribute the lines evenly with big equal gaps. Spell each name EXACTLY',
    'as written, do not add or remove any letters, words, numbers or digits:',
    list,
  ].join('\n');
}

function buildSinglePrompt(name, variant = 'front', element = null, style = null) {
  const parts = [
    styleFor(variant, style),
    'Write the following single Arabic name as one centered line. Spell it EXACTLY as written,',
    `do not add or remove any letters or words: ${name}`,
  ];
  if (element) {
    parts.push(`Also draw a small simple solid black-ink motif of «${element}» right beside the name on the same line.`);
  }
  return parts.join('\n');
}

function buildElementPrompt(word) {
  return [
    'A single small, simple, BOLD solid black-ink line-art drawing of «' + word + '»,',
    'centered, on a PURE FLAT WHITE (#FFFFFF) background. Just the one clean motif —',
    'no text, no letters, no numbers, no border, no frame, no shadow, no extra objects,',
    'no background texture or tint.',
  ].join(' ');
}

module.exports = { buildSheetPrompt, buildSinglePrompt, buildElementPrompt };
