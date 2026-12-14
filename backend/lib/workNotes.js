'use strict';
// «الملاحظات» — every free-text note a person wrote for the shop about ONE piece, gathered
// into one list a station can print whatever its role.
//
// ⚠️ WHY THIS EXISTS (owner 2026-12-14: «محمد عماد ماتطلعله الملاحظات وهذا خلل لازم يتصلح»).
// A note lives in up to four places, and every one of them was invisible to التطريز:
//   1. `checkout_groups.notes` — the ممثل's full-set form «ملاحظات» and the counter's
//      RetailOrderBuilder «ملاحظات». getOrder returned it only inside `order.intake`, and the
//      embroiderer's allow-list sets `intake = null` (it also carries phones and the deposit).
//   2. `orders.notes` — a copy of (1) for a full set, or the cart's «الكمية المطلوبة: N». Not
//      selected by getOrder for anyone.
//   3. `designs.notes` — what a retail student typed beside a designed sash. Rendered only
//      inside the design card, and the embroiderer gets no design (canSeeDesign).
//   4. the «ملاحظة» option line (migration 103, `is_embroidery = FALSE`) — on the order page it
//      shows as an item, but the station console prints ZONES only, and a note is never a zone.
//
// The fix is NOT to widen the embroiderer's allow-list: `intake` still carries contact and
// money, and the design canvas is still not his. Only the note TEXT travels, under its own key.
// Pure (no DB) so the merge/dedupe rules are unit-testable — see test/workNotes.test.js.

const NOTE_GROUP_NAME = 'ملاحظة';

function clean(v) {
  if (v == null) return '';
  return String(v).trim();
}

/**
 * True when an order_items row is the «ملاحظة» option line. The group's name is the reliable
 * key (the option text under it is admin-editable); `label_snapshot` is «المجموعة: القيمة», so
 * the prefix is the fallback for a row whose group was later deleted (group_id ON DELETE SET
 * NULL keeps the text and drops the link — see the 105 landmine).
 */
function isNoteLine(item) {
  if (!item) return false;
  if (!clean(item.customer_text)) return false;
  if (item.group_ar != null) return clean(item.group_ar) === NOTE_GROUP_NAME;
  const label = clean(item.label_snapshot);
  return label === NOTE_GROUP_NAME || label.startsWith(`${NOTE_GROUP_NAME}:`);
}

/**
 * @param {object} src
 * @param {string|null} [src.groupNotes]   checkout_groups.notes
 * @param {string|null} [src.orderNotes]   orders.notes
 * @param {string|null} [src.designNotes]  designs.notes
 * @param {Array}       [src.items]        order_items rows ({label_snapshot, customer_text, group_ar?})
 * @param {boolean}     [src.includeItemNotes=true] false where the caller already prints the
 *                                         «ملاحظة» line itself (the detail page's item list)
 * @returns {{kind: 'order'|'design'|'customer', label: string, text: string}[]}
 */
function collectWorkNotes({ groupNotes, orderNotes, designNotes, items, includeItemNotes = true } = {}) {
  const out = [];
  const seen = new Set();
  const push = (kind, label, text) => {
    const t = clean(text);
    if (!t) return;
    // The same words written into two columns (a full set stores its note on the group AND on
    // every piece) must print once.
    const key = t.replace(/\s+/g, ' ');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, label, text: t });
  };
  push('order', 'ملاحظة الطلب', groupNotes);
  push('order', 'ملاحظة الطلب', orderNotes);
  push('design', 'ملاحظة الطالب على التصميم', designNotes);
  if (includeItemNotes && Array.isArray(items)) {
    for (const it of items) {
      if (isNoteLine(it)) push('customer', 'ملاحظة الزبون', it.customer_text);
    }
  }
  return out;
}

module.exports = { collectWorkNotes, isNoteLine, NOTE_GROUP_NAME };
