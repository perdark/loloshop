const { query, tx } = require('../lib/db');
const shawlPiece = require('../lib/shawlPiece');
const { canStaffTransition, STATUS_LABEL_AR, TRANSITIONS, orderZoneClause, LINE_STAFF } = require('./orderController');
const { signSseTicket, staffScopeAllows, staffTypesOf } = require('../middleware/auth');
const { imageUpload, publicUrl } = require('../lib/upload');
const { addClient, publish, onPublish } = require('../lib/eventBus');
const { buildQueueView, buildSearchHits } = require('../lib/queueView');
const { collectWorkNotes } = require('../lib/workNotes');
// رف التجهيز: a piece leaving التجهيز (revert) or being deleted must give up its خانة,
// otherwise the shelf shows a bin occupied by something no longer physically there.
// NB lib/shelf.js lazily requires THIS module back (for performAdvance) — that cycle is
// resolved by its require sitting inside the function, not at module top level.
const { releaseForOrder, collectForOrder } = require('../lib/shelf');
const { notifyStageChange, notifySetReady } = require('../lib/studentOrderNotices');

// ---------- SSE stream: live presence + order events for staff/admin ----------
function issueEventsTicket(req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({ ticket: signSseTicket(req.user), expires_in: 60 });
}

function streamEvents(req, res) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // disable nginx buffering so events flush immediately
  });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  res.write('retry: 3000\n\n'); // tell EventSource to reconnect after 3s if dropped
  const remove = addClient(res);
  req.on('close', () => {
    remove();
    res.end();
  });
}

// Broadcast helpers — keep event shapes in one place.
function emitOrderChanged(orderId, status) {
  publish({ type: 'order', orderId, status });
}
function emitPresence(orderId, staffId, staffName) {
  publish({ type: 'presence', orderId, working_staff_id: staffId, working_staff_name: staffName });
}

// Resolve the order-source filter for a request: a scoped staff member is pinned to their
// users.order_scope; manager/admin (and 'both'-scope staff) may filter freely via ?source.
function resolveSourceFilter(user, querySource) {
  const scope = user.order_scope || 'both';
  const free = user.role === 'admin' || staffTypesOf(user).includes('manager') || scope === 'both';
  if (free) {
    return querySource === 'retail' || querySource === 'wholesaler' ? querySource : null;
  }
  return scope; // 'retail' | 'wholesaler'
}

function sourceClause(sourceFilter) {
  if (sourceFilter === 'retail') return 'AND s.wholesaler_id IS NULL';
  if (sourceFilter === 'wholesaler') return 'AND s.wholesaler_id IS NOT NULL';
  return '';
}

// A staff member's OWN station — «مرحلتي», and nothing else.
//
// ⚠️ THIS IS NO LONGER THE LIST THEY SEE. Owner decision 2026-08-31 opened every production
// stage except التصميم to every line staff member (LINE_VIEW_STAGES below). The two lists were
// the same thing until then, and `staffController.viewerStages` derived itself from
// orderController.STAGE_AUTHZ on the strength of that equivalence — so widening the authz map
// alone would have made every stage "mine" for everyone and re-opened the rep console on 402
// rows of other stations' finished work (bug 2, 2026-08-13). viewerStages now reads THIS map.
// Keep them apart: this one answers «what is my job», LINE_VIEW_STAGES answers «what may I
// look at and move».
const QUEUE_STAGES = {
  designer: ['design_complete'],
  digitizer: ['converting'],
  embroiderer: ['embroidery'],
  // مجمّع (برزان) — sews a rep sash's embroidered halves together before الكوي (migration 106).
  assembler: ['assembly'],
  presser: ['pressing'],
  // Preparer also sees تم التسليم (delivered) — they're the ones who hand orders over,
  // so the "done" column lives in their queue (recency-capped in getQueue).
  preparer: ['preparing', 'ready', 'delivered'],
  // مفصل (tailor) — read-only viewer of every in-production order (recognises sashes by
  // name). No transitions exist for tailor, so available_actions stays empty (read-only).
  tailor: ['design_complete', 'converting', 'embroidery', 'assembly', 'pressing', 'preparing', 'ready'],
};
// What every LINE staff member's queue shows and may act on: the whole line minus التصميم.
//
// WHY (owner, 2026-08-31): 197 retail شال امريكي had been sitting at التطريز since 2026-06-29
// — together with 150 caps, 142 sashes and 95 robes — because the only embroiderer's
// `order_scope` is 'wholesaler' and every shawl is a retail order. No station could see them
// and no station was allowed to move them, so the line simply stopped for that whole
// population and nothing on any screen said so. One person's scope must not be able to dam
// the line, and the fix the owner chose is breadth of access rather than a scope edit that
// would have to be repeated for every future hire.
//
// التصميم is the named exception and stays with the designer (QUEUE_STAGES.designer adds it
// back for them). `delivered` is included and is bounded to 90 days in getQueue's WHERE.
const LINE_VIEW_STAGES = ['converting', 'embroidery', 'assembly', 'pressing', 'preparing', 'ready', 'delivered'];

const MANAGER_STAGES = ['design_complete', 'converting', 'embroidery', 'assembly', 'pressing', 'preparing', 'ready'];
// What a manager/admin SEES in the production console — same as MANAGER_STAGES plus the
// تم التسليم "done" column. Kept separate so monitor()'s WIP math stays on the 6 live stages.
const MANAGER_VIEW_STAGES = [...MANAGER_STAGES, 'delivered'];

// Presence is heartbeat-based: a viewer re-claims every ~30s while the order tab
// is open. An order is "actively worked" only while its last heartbeat is fresh.
const PRESENCE_TTL_SECONDS = 90;

function isManager(u) {
  return u.role === 'admin' || staffTypesOf(u).includes('manager');
}

// Canonical embroidery zones, detected from an order's spec lines (order_items.label_snapshot) that carry real
// content (customer_text or customer_image_url). Mirrors orderController's ORDER_ZONE_MATCH heuristics in JS.
const ZONE_DEFS = [
  { key: 'sash_right', label: 'الوشاح — جهة الاسم',  test: (l) => /يمين|اليمن/.test(l) },
  { key: 'sash_left',  label: 'الوشاح — جهة السنة',  test: (l) => /يسار|اليسر/.test(l) },
  { key: 'sash_back',  label: 'الوشاح — من الخلف',   test: (l) => /خلف/.test(l) },
  { key: 'sash_front', label: 'الوشاح — من الأمام',  test: (l) => /وشاح/.test(l) && /أمام/.test(l) },
  // NOTE: «شال امريكي» is deliberately NOT a zone — the American shawl is an add-on, not embroidery
  // (تطريز). It carries a required photo (so it's "content") but must be IGNORED by the embroiderer's
  // checklist, which is ONLY the 5 real embroidery zones: sash (name/year/back) + cap (top/side).
  { key: 'cap_top',    label: 'القبعة — من الأعلى',  test: (l) => /أعلى|اعلى/.test(l) },
  { key: 'cap_side',   label: 'القبعة — من الجانب',  test: (l) => /جانب/.test(l) },
  { key: 'robe_sleeve_right', label: 'الروب — الردن الأيمن', test: (l) => /ردن/.test(l) && /أيمن/.test(l) },
  { key: 'robe_sleeve_left',  label: 'الروب — الردن الأيسر', test: (l) => /ردن/.test(l) && /أيسر/.test(l) },
];

// ---------- التجهيز piece spec ----------
// WHY THIS EXISTS. The zone detector above answers «what is STITCHED on this piece», and for
// the التجهيز queue that answer is almost always "nothing": measured on the real queue, the
// 483 preparing+ready orders are 310 robes · 105 caps · 65 shawls · 3 sashes, and embroidery
// zones are a sash/cap concept. So the preparer's screen was correct and useless.
//
// What they actually need to pull the right garment off the shelf is the SPEC — لون الروب,
// قماش الروب, فصال الروب, الشكل, لون القبعة — and it was in `order_items` the whole time,
// invisible for a precise reason: the zone detector skips any line with no `customer_text`
// and no `customer_image_url`, and a spec line («لون الروب: أسود») has neither. It is a
// choice, not content. Same rows, opposite filter.
//
// Three kinds of line come back, and only two are worth showing:
//   · grouped (`group_id` set)  → a chosen option. THE spec. 85 robes carry colour/fabric/cut.
//   · ungrouped WITH text       → a free-text instruction. «كسرة الكتف» is 225 of these, and
//                                 «نوع القبعة» another 44 — the student's own words.
//   · ungrouped, no text        → pricing/packaging bookkeeping («السعر الأساسي», «قطعة: روب»).
//                                 Dropped: the piece card already names the product.
// Zone lines are dropped too — they render as artwork in `zones`, and showing them twice
// would pad the card that has to stay fast to read.

// Migration 080 split `order_items.customer_image_url` (what the STUDENT uploaded) from
// `plate_image_url` (what the calligraphy generator produced). Every zone/content check below
// has to see BOTH or a line whose only image is a plate stops counting as embroidery — which
// would silently move 459 lines out of the embroiderer's checklist and into the preparer's
// spec list. `artworkOf` is what a station stitches; the photo is reference.
const artworkOf = (it) => it.plate_image_url || it.customer_image_url || null;
const hasImageContent = (it) => !!(it.plate_image_url || it.customer_image_url);

/** True when this line is already rendered as embroidery artwork in `zones`. */
function isZoneLine(label, customerText, customerImageUrl, plateImageUrl = null) {
  const hasContent = (customerText && customerText.trim() !== '') || customerImageUrl || plateImageUrl;
  if (!hasContent) return false;
  return ZONE_DEFS.some((z) => z.test(label || ''));
}

/**
 * Build one piece's spec rows from its raw order_items.
 * Pure (no DB) so the partitioning rules above are unit-testable — see test/prepSpec.test.js.
 * Rows arrive already ordered; first occurrence of a label wins, so a duplicated option
 * cannot print twice.
 */
function buildPieceSpec(items) {
  const out = [];
  const seen = new Set();
  for (const it of items) {
    const label = it.label_snapshot || '';
    const text = (it.customer_text || '').trim();
    // The preparer pulls a garment off a shelf — the student's own photo is the useful
    // reference here, never the generated plate (that is the embroiderer's artwork and is
    // already rendered in `zones`).
    const image = it.customer_image_url || null;
    if (isZoneLine(label, text, image, it.plate_image_url || null)) continue;

    const group = it.group_ar || null;
    // Ungrouped AND silent → bookkeeping, not a spec.
    if (!group && !text && !image) continue;

    // `label_snapshot` is stored as «المجموعة: القيمة». When the group is known, strip the
    // prefix so the card can print label/value as two columns instead of repeating the group
    // inside its own value («لون الروب» → «لون الروب: أسود»). Guarded: a snapshot taken
    // before the group was renamed will not match, and then the full label is the honest
    // thing to show.
    let value = null;
    if (group) {
      value = label.startsWith(`${group}: `) ? label.slice(group.length + 2) : label;
    }

    const key = group || label;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label: group || label, value, text: text || null, image_url: image });
  }
  return out;
}

/** Batched buildPieceSpec for a queue page: ONE order_items query for every id. */
async function detectSpecForOrders(ids) {
  const byOrder = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return byOrder;
  const { rows } = await query(
    `SELECT oi.order_id, oi.label_snapshot, oi.customer_text, oi.customer_image_url,
            oi.plate_image_url, og.name_ar AS group_ar
     FROM order_items oi
     LEFT JOIN option_groups og ON og.id = oi.group_id
     WHERE oi.order_id = ANY($1)
     ORDER BY oi.order_id, oi.created_at`,
    [ids]
  );
  const grouped = new Map();
  for (const r of rows) {
    if (!grouped.has(r.order_id)) grouped.set(r.order_id, []);
    grouped.get(r.order_id).push(r);
  }
  for (const [id, items] of grouped) byOrder.set(id, buildPieceSpec(items));
  return byOrder;
}
/**
 * Batched «الملاحظات» for the station console (see lib/workNotes.js): order + group + design
 * notes and the «ملاحظة» option line, for every id in TWO queries. Before this the التطريز
 * card printed zones only, so a note the student, the ممثل or the counter wrote never reached
 * the person stitching the piece.
 */
async function detectNotesForOrders(ids) {
  const byOrder = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return byOrder;
  const [heads, lines] = await Promise.all([
    query(
      `SELECT o.id, o.notes AS order_notes, cg.notes AS group_notes, d.notes AS design_notes
         FROM orders o
         LEFT JOIN checkout_groups cg ON cg.id = o.checkout_group_id
         LEFT JOIN designs d ON d.id = o.design_id
        WHERE o.id = ANY($1)`,
      [ids]
    ),
    query(
      `SELECT oi.order_id, oi.label_snapshot, oi.customer_text, og.name_ar AS group_ar
         FROM order_items oi
         LEFT JOIN option_groups og ON og.id = oi.group_id
        WHERE oi.order_id = ANY($1)
          AND oi.customer_text IS NOT NULL AND oi.customer_text <> ''
        ORDER BY oi.order_id, oi.created_at`,
      [ids]
    ),
  ]);
  const itemsByOrder = new Map();
  for (const r of lines.rows) {
    if (!itemsByOrder.has(r.order_id)) itemsByOrder.set(r.order_id, []);
    itemsByOrder.get(r.order_id).push(r);
  }
  for (const h of heads.rows) {
    byOrder.set(h.id, collectWorkNotes({
      groupNotes: h.group_notes,
      orderNotes: h.order_notes,
      designNotes: h.design_notes,
      items: itemsByOrder.get(h.id) || [],
    }));
  }
  return byOrder;
}

async function detectEmbroideryZones(orderId, progress) {
  const { rows } = await query(
    `SELECT label_snapshot, customer_text, customer_image_url, plate_image_url
       FROM order_items WHERE order_id = $1`, [orderId]);
  const seen = new Set();
  const zones = [];
  for (const it of rows) {
    const label = it.label_snapshot || '';
    const hasContent = (it.customer_text && it.customer_text.trim() !== '') || hasImageContent(it);
    if (!hasContent) continue;
    for (const z of ZONE_DEFS) {
      if (!seen.has(z.key) && z.test(label)) {
        seen.add(z.key);
        zones.push({ key: z.key, label: z.label, done: !!(progress && progress[z.key]) });
      }
    }
  }
  return zones;
}

// Zones + image-presence for the calligraphy workbench: which embroidery zones does this
// order carry, and does each already have its artwork (plate/photo) attached? Same ZONE_DEFS
// matching as the embroiderer checklist, but keyed on has_image instead of the tick-progress.
//
// `has_plate` and `has_photo` are reported SEPARATELY as well as combined, because the
// workbench's two questions are different ones: «does this zone still need generating» is
// has_plate, and «did the student send us a reference to follow» is has_photo. Before
// migration 080 one column answered both, so a generated plate made a zone look like it
// carried a customer reference — which is precisely how «نفس الصوره» got rendered as words.
async function detectZonesWithImages(orderId) {
  const { rows } = await query(
    `SELECT label_snapshot, customer_text, customer_image_url, plate_image_url
       FROM order_items WHERE order_id = $1`, [orderId]);
  const seen = new Map();
  for (const it of rows) {
    const label = it.label_snapshot || '';
    const hasContent = (it.customer_text && it.customer_text.trim() !== '') || hasImageContent(it);
    if (!hasContent) continue;
    for (const z of ZONE_DEFS) {
      if (z.test(label)) {
        const prev = seen.get(z.key);
        const has_plate = !!it.plate_image_url || !!(prev && prev.has_plate);
        const has_photo = !!it.customer_image_url || !!(prev && prev.has_photo);
        seen.set(z.key, {
          key: z.key, label: z.label, has_plate, has_photo, has_image: has_plate || has_photo,
        });
      }
    }
  }
  return [...seen.values()];
}

// Batched detectEmbroideryZones for the station console («عرض بالطلب»/«عرض بالقطع»):
// ONE order_items query for every id, same content rule + first-match-wins semantics as
// the single-order version, plus each zone's stitch content (text + image) so the list
// can show WHAT to embroider without opening the order. progressById: id → jsonb map.
async function detectZonesForOrders(ids, progressById) {
  const byOrder = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return byOrder;
  const { rows } = await query(
    `SELECT order_id, label_snapshot, customer_text, customer_image_url, plate_image_url
     FROM order_items WHERE order_id = ANY($1) ORDER BY order_id`,
    [ids]
  );
  const seenByOrder = new Map();
  for (const it of rows) {
    const label = it.label_snapshot || '';
    const text = (it.customer_text || '').trim();
    const hasContent = text !== '' || hasImageContent(it);
    if (!hasContent) continue;
    for (const z of ZONE_DEFS) {
      let seen = seenByOrder.get(it.order_id);
      if (!seen) { seen = new Set(); seenByOrder.set(it.order_id, seen); }
      if (!seen.has(z.key) && z.test(label)) {
        seen.add(z.key);
        const progress = progressById.get(it.order_id) || {};
        byOrder.get(it.order_id)?.push({
          key: z.key,
          label: z.label,
          done: !!progress[z.key],
          text: text || null,
          // What to STITCH: the generated plate when there is one, else whatever the student
          // uploaded. `reference_image_url` carries the student's own photo alongside it, so
          // the embroiderer can still see «نفس الصوره» meant THIS photo.
          image_url: artworkOf(it),
          reference_image_url: it.customer_image_url || null,
        });
      }
    }
  }
  return byOrder;
}

// Route-aware next stage: design-bearing sashes must use approve (not advance).
// Advance is for: embroidery, pressing, preparing, ready + design-less embroidery orders
// from design_complete. An APPROVED design at design_complete may also advance (sash done, move on).
// STAGE-2 REMOVED (user 2026-07-15): «تحويل التصميم لتطريز» (converting) is no longer part of
// the live pipeline — design goes straight to التطريز; conversion happens inside that station.
// The 'converting' case below is DRAIN-ONLY (legacy rows + orders created by prod before deploy).
// ---------- «التجميع» — the ONE fork between the rep-sash route and everything else ----------
// A ممثل SASH comes out of التطريز as two sub-pieces (من الخلف, من الأمام) that برزان sews into
// one garment before الكوي (owner 2026-09-02, narrowed to sashes only on 2026-09-06: «no cap
// and robe», and «there is no sash without تطريز»). Retail sashes, rep robes, rep caps and the
// شال امريكي (its own ladder in lib/shawlPiece.js) never enter it.
//
// Queue rows carry `source`, loadAdvanceRow/revert rows carry `wholesaler_id`; accept either so
// no caller has to change shape. `product_type` is required — a row without it is NOT an
// assembly piece, which fails safe onto the old route rather than inventing a stage.
//
// ⚠️ This predicate decides the FORWARD edge (nextStageFor) AND the BACKWARD edge
// (resolveRevertTarget). Never add a second copy: two definitions that drift are exactly how a
// piece gets advanced into a station it can never be reverted into (see revertTarget.test.js).
function isAssemblyPiece(order) {
  if (!order || order.product_type !== 'sash') return false;
  return order.wholesaler_id != null || order.source === 'wholesaler';
}

function nextStageFor(order) {
  const { status, design_id, needs_pressing, design_approval_status } = order;
  switch (status) {
    case 'design_complete':
      // design-bearing sash: must be approved before it can advance to embroidery.
      // Pending or rejected designs still need the designer's verdict first.
      if (design_id) {
        if (design_approval_status === 'approved') return 'embroidery';
        return null; // pending/rejected → use approve endpoint
      }
      return 'embroidery';
    case 'converting': // drain-only
      return 'embroidery';
    case 'embroidery':
      if (isAssemblyPiece(order)) return 'assembly';
      return needs_pressing ? 'pressing' : 'preparing';
    case 'assembly':
      // Same rule as leaving التطريز: a piece that needs no pressing goes straight to التجهيز.
      return needs_pressing ? 'pressing' : 'preparing';
    case 'pressing':
      return 'preparing';
    case 'preparing':
      return 'ready';
    case 'ready':
      return 'delivered';
    default:
      return null;
  }
}

// REVERT map: one step back for each status.
// design_complete → designing so the student/staff can submit a new design.
// When reverting to designing the advance() handler resets the design approval_status to 'pending'.
const REVERT_MAP = {
  delivered: 'preparing',
  ready: 'preparing',
  preparing: 'embroidery',
  pressing: 'embroidery',
  assembly: 'embroidery',
  embroidery: 'design_complete', // stage-2 (converting) removed — one step back = the design desk
  converting: 'design_complete', // drain-only
  design_complete: 'designing',
};

// «إرجاع للطالب» is only offered while the order is at its FIRST production stage — i.e. nothing
// has been produced yet, so it is safe to hand back to the student for editing. A designed/
// embroidered piece starts at design_complete (or designing); a plain piece starts at preparing.
// has_embroidery distinguishes a plain order sitting at its first 'preparing' stage from an
// embroidered order that REACHED 'preparing' after embroidery (the latter is NOT first-stage).
// Key the advance label on the actual EDGE (status→next), not just the current status —
// at 'embroidery' the next stage is pressing OR preparing (needs_pressing-driven), so a
// status-keyed label would lie ("نقل للكوي" even when going straight to التجهيز).
// Module-scoped: also consumed by the calligraphy workbench («تحويل للتطريز» button label).
const ADVANCE_LABEL_AR = {
  'design_complete→embroidery': 'تحويل للتطريز',
  'design_complete→converting': 'إرسال للتحويل / التطريز', // drain-only (stage-2 removed)
  'converting→embroidery':      'إنهاء التحويل، نقل للتطريز', // drain-only
  'embroidery→pressing':        'إنهاء التطريز، نقل للكوي',
  'embroidery→preparing':       'إنهاء التطريز، نقل للتجهيز',
  'embroidery→assembly':        'إنهاء التطريز، نقل للتجميع',
  'assembly→pressing':          'إنهاء التجميع، نقل للكوي',
  'assembly→preparing':         'إنهاء التجميع، نقل للتجهيز',
  'pressing→preparing':         'إنهاء الكوي، نقل للتجهيز',
  'preparing→ready':            'إنهاء التجهيز، تحديد جاهز',
  'ready→delivered':            'تأكيد التسليم',
};

function isFirstProductionStage(order) {
  const designed = !!order.has_embroidery || !!order.design_id;
  return designed
    ? (order.status === 'designing' || order.status === 'design_complete')
    // Plain pieces: non-cap now starts at الكوي ('pressing'); caps (and legacy rows)
    // start at التجهيز ('preparing'); a plain REP SASH starts at التجميع (2026-09-06).
    : (order.status === 'preparing' || order.status === 'pressing' || order.status === 'assembly');
}

// One-step-back target, aware of PLAIN pieces (no design/embroidery): they never visited
// التطريز, so REVERT_MAP's embroidery targets would invent a ghost stage for them. A plain
// piece at its first stage has nothing to revert to. Needs order.{status, design_id,
// has_embroidery, needs_pressing}.
//
// ⚠️ `needs_pressing` DECIDES WHAT COMES BEFORE التجهيز — FOR EVERY PIECE, NOT ONLY PLAIN ONES
// (2026-09-01). This rule used to live inside the `plain` branch, so an EMBROIDERED sash at
// التجهيز fell through to REVERT_MAP.preparing = 'embroidery' and jumped straight over الكوي —
// back to a station it had already left, skipping the one it actually came from. Measured on
// prod: 7 orders reverted that way, and محمد عادل (المكوجي) hit it live on 2026-09-01 18:23 on
// وشاح مثلث صغير 115150c0 — the log shows him undoing it by hand 55 seconds later, advancing
// التطريز→الكوي→التجهيز just to put the piece back where he wanted it. `nextStageFor` has
// always keyed the forward edge on `needs_pressing`; this is the same question asked backwards,
// so the two now agree. TRANSITIONS + STAGE_AUTHZ already allow preparing→pressing for LINE_STAFF.
//
// A REP SASH came through التجميع (2026-09-06), so that is what sits before الكوي for it — the
// same `isAssemblyPiece` fork nextStageFor uses, asked backwards. A legacy rep sash that was
// already past التطريز when the stage shipped (D9: no backfill) still reverts INTO التجميع
// even though it never visited it; that is expected — it simply shows on برزان's board as
// fully arrived. A plain rep sash (born at التجميع) has nothing behind it there.
function resolveRevertTarget(order) {
  const plain = !order.design_id && !order.has_embroidery;
  const viaAssembly = isAssemblyPiece(order);
  if (order.status === 'preparing') {
    // Pressed pieces came from الكوي, embroidered or not. A piece that skips الكوي goes back
    // to التجميع (rep sash) or التطريز — unless it is plain, in which case التجهيز was its
    // FIRST stage (a cap, or a legacy row opened there before 2026-07-15) and there is nothing
    // behind it.
    if (order.needs_pressing) return 'pressing';
    if (viaAssembly) return 'assembly';
    return plain ? null : REVERT_MAP.preparing;
  }
  if (order.status === 'pressing') {
    if (viaAssembly) return 'assembly';
    if (plain) return null; // first stage for plain non-cap
    return REVERT_MAP.pressing;
  }
  if (order.status === 'assembly' && plain) return null; // first stage for a plain rep sash
  return REVERT_MAP[order.status] ?? null;
}

// ---------- «التجميع» board — sub-pieces arriving, garments ready to sew ----------
// برزان's screen. A rep SASH is «arriving» from its FIRST ticked embroidery zone (the back or
// the front is physically on his table while the other half is still under the needle) and
// «ready» once its status is 'assembly' — which the last tick sets through the normal
// auto-advance. This endpoint READS status + embroidery_zones and never derives status from
// zones (D1), and it never writes: moving a piece is `advance`/`revert`, same as any station.
//
// The rep-approval and returned-to-customer gates are inherited by the WHERE, exactly as
// getQueue applies them, so «بانتظار موافقة الممثل» can never surface here as sewing work.
// No money, no contact — line staff never receive either (D7).
async function getAssemblyBoard(req, res) {
  const u = req.user;
  if (!(isManager(u) || staffTypesOf(u).some((t) => LINE_STAFF.includes(t)))) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const { rows } = await query(
    `SELECT o.id, o.status::text AS status, o.needs_pressing, o.embroidery_zones, o.checkout_group_id,
            o.design_id, o.has_embroidery, o.updated_at,
            s.id AS student_id, s.wholesaler_id, u.name AS student_name,
            p.name_ar AS product_name, p.type::text AS product_type,
            wu.name AS wholesaler_name, b.name_ar AS batch_name, b.deadline
       FROM orders o
       JOIN students s ON s.id = o.student_id
       JOIN users u ON u.id = s.user_id
       JOIN products p ON p.id = o.product_id
       LEFT JOIN wholesalers w ON w.id = s.wholesaler_id
       LEFT JOIN users wu ON wu.id = w.user_id
       LEFT JOIN batches b ON b.id = o.batch_id
      WHERE s.wholesaler_id IS NOT NULL
        AND p.type = 'sash'
        AND o.wholesaler_approval = 'approved' AND o.returned_to_customer = FALSE
        AND (o.status::text = 'assembly'
             OR (o.status::text = 'embroidery'
                 AND EXISTS (SELECT 1 FROM jsonb_each_text(COALESCE(o.embroidery_zones, '{}'::jsonb)) z
                              WHERE z.value = 'true')))
      ORDER BY b.deadline ASC NULLS LAST, u.name ASC, o.updated_at ASC`
  );
  const progressById = new Map(rows.map((r) => [r.id, r.embroidery_zones || {}]));
  const zonesById = await detectZonesForOrders(rows.map((r) => r.id), progressById);
  const out = { arriving: [], ready: [] };
  for (const r of rows) {
    const zones = (zonesById.get(r.id) || []).map(({ key, label, done }) => ({ key, label, done: !!done }));
    const ready = r.status === 'assembly';
    const to = ready ? nextStageFor(r) : null;
    out[ready ? 'ready' : 'arriving'].push({
      id: r.id, status: r.status, student_id: r.student_id, student_name: r.student_name,
      wholesaler_name: r.wholesaler_name, batch_name: r.batch_name, deadline: r.deadline,
      checkout_group_id: r.checkout_group_id, product_name: r.product_name, product_type: r.product_type,
      needs_pressing: !!r.needs_pressing, updated_at: r.updated_at, zones,
      done_count: zones.filter((z) => z.done).length, total_count: zones.length,
      can_advance: ready && !!to && canStaffTransition(u, 'assembly', to),
      advance_label: ready && to ? (ADVANCE_LABEL_AR[`assembly→${to}`] ?? null) : null,
    });
  }
  res.json({ data: out });
}

// ---------- Stage-scoped work queue for the requesting staff member ----------
// The rows behind both GET /queue (the whole line, for the station consoles) and
// GET /queue/view (one page of it + its counts, for /staff/queue). `opts.stageParam` /
// `opts.sourceParam` are the SQL narrowings /queue has always honoured; /queue/view passes
// neither, because its stage rail and source tabs count the stages it is NOT showing.
async function loadQueueRows(req, opts = {}) {
  const u = req.user;
  let stages;
  if (isManager(u)) {
    const filter = opts.stageParam;
    stages = filter && MANAGER_VIEW_STAGES.includes(filter) ? [filter] : MANAGER_VIEW_STAGES;
  } else {
    // Union of: the whole line (for anyone who works it) + this person's own station. The
    // second half is what still gives the designer التصميم and keeps مفصل's read-only breadth
    // exactly as it was — neither is in LINE_VIEW_STAGES.
    const set = new Set();
    for (const t of staffTypesOf(u)) {
      if (LINE_STAFF.includes(t)) LINE_VIEW_STAGES.forEach((st) => set.add(st));
      (QUEUE_STAGES[t] || []).forEach((st) => set.add(st));
    }
    stages = [...set];
  }
  if (!stages.length) return { rows: [], stages, skipped: [] };
  // `?stages=` (getQueue only): the caller downloads a SUBSET of what it may see — never more,
  // the list is intersected with `stages` — and gets counts for the rest (see getQueue).
  const loaded = Array.isArray(opts.onlyStages) ? stages.filter((st) => opts.onlyStages.includes(st)) : stages;
  const skipped = stages.filter((st) => !loaded.includes(st));

  // A designer only reviews designs still awaiting a verdict — but this narrows ONLY the
  // design_complete stage, so a multi-role designer (e.g. designer+embroiderer) still sees
  // their other merged stages unfiltered. Design-less embroidery orders (cap/robe) the
  // designer also handles (design_id IS NULL).
  const designerPending = staffTypesOf(u).includes('designer') && !isManager(u);
  const sourceFilter = resolveSourceFilter(u, opts.sourceParam);
  const srcClause = sourceClause(sourceFilter);
  // Embroidery-zone / pleat filter (sash R/L/back · cap side/top · robe pleats).
  const zoneClause = req.query.zone ? orderZoneClause(req.query.zone, 'o') : null;

  // /queue/view only: share one read of the line between every screen that would get the
  // same rows (see viewRowsCache). Everything that shapes a row is in the key — the stage
  // set, the designer narrowing, the source scope, the zone, the staff types (shawl rows
  // carry a per-role can_advance) and money visibility (price is deleted per role below).
  if (opts.shared) {
    const key = JSON.stringify([
      [...stages].sort(), designerPending, sourceFilter || '', req.query.zone || '',
      [...staffTypesOf(u)].sort(), u.role,
    ]);
    const hit = viewRowsCache.get(key);
    if (hit && Date.now() - hit.at < VIEW_ROWS_TTL_MS) return { rows: await hit.rows, stages };
    const rows = fetchQueueRows(req, { u, stages, designerPending, sourceFilter, srcClause, zoneClause });
    viewRowsCache.set(key, { at: Date.now(), rows });
    rows.catch(() => viewRowsCache.delete(key));
    return { rows: await rows, stages };
  }
  const filters = { designerPending, sourceFilter, srcClause, zoneClause, deliveredDays: opts.deliveredDays };
  const [rows, skippedCounts] = await Promise.all([
    loaded.length ? fetchQueueRows(req, { u, stages: loaded, ...filters }) : Promise.resolve([]),
    skipped.length ? countQueueStages(skipped, filters) : Promise.resolve(null),
  ]);
  return { rows, stages, skipped, skippedCounts };
}

// The ONE filter every queue read shares: the rows fetchQueueRows returns and the per-stage
// counts countQueueStages returns for the stages a caller chose not to download. Kept in one
// place so a count can never disagree with the list it stands in for. `$1` = the stage list.
// Callers must join `students s` and `designs d` (fetchQueueRows and countQueueStages do).
function queueWhereSql({ designerPending, srcClause, zoneClause, deliveredDays = DELIVERED_WINDOW_DAYS }) {
  // Integer by construction (clampDeliveredDays), so it is safe inside the SQL text.
  const days = clampDeliveredDays(deliveredDays);
  return `WHERE o.status::text = ANY($1)
       -- تم التسليم column is bounded to the last 90 days so the console can't grow unbounded
       -- (a station console may ask for fewer with ?delivered_days=, see getQueue).
       -- NULL delivered_at (legacy/migrated rows) is kept so a delivered order never just vanishes.
       AND (o.status::text <> 'delivered' OR o.delivered_at IS NULL OR o.delivered_at > NOW() - INTERVAL '${days} days')
       -- Wholesaler approval gate: only show approved (or retail, i.e. NULL) orders to staff.
       AND (s.wholesaler_id IS NULL OR o.wholesaler_approval = 'approved')
       -- «إرجاع للطالب»: an order returned to the student leaves the production queue until resubmitted.
       AND o.returned_to_customer = FALSE
       ${designerPending
         ? "AND (o.status::text <> 'design_complete' OR ((o.design_id IS NOT NULL AND d.approval_status = 'pending') OR (o.design_id IS NULL AND o.has_embroidery = TRUE)))"
         : ''}
       ${srcClause}
       ${zoneClause ? 'AND ' + zoneClause : ''}`;
}

const DELIVERED_WINDOW_DAYS = 90;
function clampDeliveredDays(v) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= DELIVERED_WINDOW_DAYS ? n : DELIVERED_WINDOW_DAYS;
}

// How many rows each of `stages` WOULD have returned — for the stages a console skipped with
// `?stages=` (see getQueue). Same filter as the list, shawl pieces included, no enrichment.
async function countQueueStages(stages, { designerPending, sourceFilter, srcClause, zoneClause, deliveredDays }) {
  const counts = Object.fromEntries(stages.map((st) => [st, 0]));
  if (!stages.length) return counts;
  const { rows } = await query(
    `SELECT o.status::text AS status, COUNT(*)::int AS n
       FROM orders o
       JOIN students s ON s.id = o.student_id
       LEFT JOIN designs d ON d.id = o.design_id
     ${queueWhereSql({ designerPending, srcClause, zoneClause, deliveredDays })}
      GROUP BY o.status`,
    [stages]
  );
  for (const r of rows) counts[r.status] = r.n;
  if (!zoneClause) {
    for (const r of await shawlPiece.queueRows(stages, sourceFilter || '')) {
      if (r.status in counts) counts[r.status] += 1;
    }
  }
  return counts;
}

async function fetchQueueRows(req, { u, stages, designerPending, sourceFilter, srcClause, zoneClause, deliveredDays }) {
  const { rows } = await query(
    // ⚠️ THE THREE PER-ROW LOOKUPS BELOW ARE CTEs, NOT CORRELATED SUBQUERIES, AND THAT IS
    // A MEASUREMENT — do not "simplify" one back inline. This query has no LIMIT (the board
    // IS the whole queue), so a scalar subquery in the SELECT list runs once PER ROW: on
    // prod 2026-09-08 that was 4,961 executions each of group_price and search_text, and the
    // plan spent 39,920 of its 55,678 shared buffers inside them. Aggregating each ONCE and
    // joining costs one extra pass over `orders`/`order_items` and pays for itself ~5×.
    // Measured on prod, same 4,961 rows, byte-identical output on every column:
    //   before  186–199 ms, 55,678 buffers    after  117–121 ms, 23,601 buffers
    // The two CTEs carry ONLY the stage filter ($1), never the rest of the outer WHERE: that
    // is a SUPERSET of the rows they are joined to, so the result cannot change, and nothing
    // that can drift is duplicated. 2026-10-25, measured on prod (presser view, 8,676 rows):
    // byte-identical output (md5 of every row), 261–297 ms → 225–293 ms — the oi pass stops
    // aggregating items of cancelled/old orders. Most of what is left is the queue's size.
    `WITH gp AS (
       -- Bundle total per checkout group (see the طقم note on group_price below).
       SELECT checkout_group_id, SUM(price) AS group_price
         FROM orders
        WHERE checkout_group_id IS NOT NULL AND status::text <> 'cancelled'
          AND checkout_group_id IN (SELECT checkout_group_id FROM orders
                                     WHERE status::text = ANY($1) AND checkout_group_id IS NOT NULL)
        GROUP BY checkout_group_id
     ), oi AS (
       -- One pass over order_items feeds BOTH has_design_images and search_text.
       SELECT order_id,
              bool_or(plate_image_url IS NOT NULL
                      OR customer_image_url IS NOT NULL) AS has_design_images,
              string_agg(DISTINCT customer_text, ' ')
                FILTER (WHERE customer_text IS NOT NULL AND customer_text <> '') AS search_text
         FROM order_items
        WHERE order_id IN (SELECT id FROM orders WHERE status::text = ANY($1))
        GROUP BY order_id
     )
     SELECT o.id, o.status, o.created_at, o.design_id, o.checkout_group_id,
            o.student_id, o.needs_pressing, o.embroidery_zones,
            o.working_staff_id, o.working_since,
            o.final_design_url, o.has_embroidery,
            -- MONEY (owner 2026-08-21): the admin reads this list as «الإنتاج والمتابعة» and
            -- wants each order's price on it. Selected for everyone, then DELETED below for
            -- every role but front-desk/manager — the same canSeeMoney rule getOrder applies,
            -- so the queue can never expose money a station's detail page already hides.
            o.price,
            -- ⚠️ A طقم carries its WHOLE price on ONE piece (usually the sash) — see
            -- deleteOrder's re-anchoring comment. Measured on the dev DB: 527 of 1,705
            -- bundled rows have price = 0, so a per-piece figure would print «٠ د.ع» on
            -- ~31% of this list and read as free. The bundle total is what the admin means
            -- by "the price of the order", so send it alongside and let the row say which
            -- number it is showing. Uses idx_orders_checkout_group; NULL for a solo piece.
            gp.group_price,
            COALESCE(oi.has_design_images, FALSE) AS has_design_images,
            u.name AS student_name, s.university_name, s.department, s.study_type,
            p.name_ar AS product_name, p.type AS product_type,
            -- Every word the STUDENT typed on this piece, flattened to one string for the
            -- console's search box (bug 8). The headline case is the التطريز text — a preparer
            -- holding a sash searches for what is WRITTEN on it, and the console cannot search
            -- text it was never sent — but customer_text also carries free-text option answers
            -- (colour, cap type), so this is deliberately «everything the student wrote», not
            -- «the embroidery zones». Hence the plain name: it is a search index, not a field
            -- to display. Not the zones array, which is station-mode only, carries image URLs
            -- and per-zone progress, and is ~20× the bytes of the words themselves.
            -- Measured on the dev DB: +121 KB across a 1,447-row manager queue (+8.8%).
            oi.search_text,
            -- Robe tailoring measurements, for التجهيز only. Gated in SQL rather than sent
            -- to every station: the prep queue is ~480 rows and this JSON rides on each of
            -- them, which is dead weight on a workshop-wifi station that cannot use it.
            CASE WHEN o.status IN ('preparing', 'ready') THEN o.measurements END AS measurements,
            -- Catalog product photo. Already exposed on the order DETAIL for every staff
            -- role; carried on the queue row too so a station can show «which item is this»
            -- beside the embroidery artwork without opening each piece (owner 2026-08-05).
            p.image_url AS product_image_url,
            b.name_ar AS batch_name, b.deadline,
            d.approval_status, d.rejection_reason,
            CASE WHEN s.wholesaler_id IS NULL THEN 'retail' ELSE 'wholesaler' END AS source,
            wu.name AS wholesaler_name,
            -- Only expose the worker while their heartbeat is fresh, so the queue
            -- tag reflects who has the tab open RIGHT NOW (stale claims read free).
            CASE WHEN o.working_since > NOW() - INTERVAL '${PRESENCE_TTL_SECONDS} seconds'
                 THEN wk.name END AS working_staff_name
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     JOIN products p ON p.id = o.product_id
     LEFT JOIN batches b ON b.id = o.batch_id
     LEFT JOIN designs d ON d.id = o.design_id
     LEFT JOIN wholesalers w ON w.id = s.wholesaler_id
     LEFT JOIN users wu ON wu.id = w.user_id
     LEFT JOIN users wk ON wk.id = o.working_staff_id
     LEFT JOIN gp ON gp.checkout_group_id = o.checkout_group_id
     LEFT JOIN oi ON oi.order_id = o.id
     ${queueWhereSql({ designerPending, srcClause, zoneClause, deliveredDays })}
     ORDER BY b.deadline ASC NULLS LAST, o.created_at ASC`,
    [stages]
  );
  // Station-console enrichment (?station=1): per-piece embroidery zones (with the stitch
  // content) for التطريز + التجهيز rows, and a backend-granted advance for الكوي + التجهيز
  // rows — so the console never re-derives state-machine rules client-side.
  //
  // WHY التجهيز gets zones too (2026-08-05, owner request): the preparer packs the physical
  // set and has to check that what is in their hands matches what the student ordered —
  // sash front AND back, cap top AND side, both robe sleeves. They were packing blind: the
  // shelf/queue screens carried no artwork at all. Same detector as the embroiderer's
  // checklist, so both stations read one source of truth for "what is stitched on this
  // piece"; the DIFFERENCE is that the preparer only ever READS them (no tick endpoint is
  // exposed for 'preparing'), which is why `done` is irrelevant downstream.
  if (String(req.query.station || '') === '1') {
    // 'preparing' rows carry no tick progress of their own — the zones are already
    // stitched by the time a piece reaches التجهيز — but detectZonesForOrders wants a
    // progress map keyed by id, so the (empty) jsonb is passed through unchanged.
    //
    // 'ready' is in the SAME set, and it has to be: التجهيز's console shows «قيد التجهيز»
    // and «جاهزة للتسليم» as two tabs of one screen. Enriching only the first made the
    // second claim «لا تطريز على هذه القطعة» for every packed piece — the sheet cannot
    // tell "no artwork" from "artwork never fetched", so an absent list reads as a
    // statement of fact. A bagged piece is exactly when the preparer double-checks the
    // set against the student at handover, so the artwork belongs there too.
    // Costs no extra round-trip: detectZonesForOrders is one `order_id = ANY($1)` query.
    // 'delivered' is deliberately NOT included — it is a history column, not work.
    const ZONE_STAGES = new Set(['embroidery', 'preparing', 'ready']);
    // التجهيز also gets the piece SPEC — see buildPieceSpec's header for why zones alone
    // leave the preparer with an empty screen on a queue that is 64% robes.
    const SPEC_STAGES = new Set(['preparing', 'ready']);
    // «الملاحظات» ride the التطريز rows only: التجهيز already prints the «ملاحظة» line in its
    // spec, and its people open the full order (with the intake card) anyway.
    const NOTE_STAGES = new Set(['embroidery']);
    const zoneIds = rows.filter((r) => ZONE_STAGES.has(r.status)).map((r) => r.id);
    const noteIds = rows.filter((r) => NOTE_STAGES.has(r.status)).map((r) => r.id);
    const specIds = rows.filter((r) => SPEC_STAGES.has(r.status)).map((r) => r.id);
    // Bug 8 part 4 — «القطع الناقصة». The preparer bags a SET (وشاح + قبعة + روب), but the
    // queue is one row per piece, so a set whose robe is still at التطريز looks exactly like
    // a set of two. Bagging it early is the expensive mistake: it is found at handover, in
    // front of the student. checkout_group_id already groups the bundle — this reads the
    // whole group so the console can say which piece has not arrived yet, and where it is.
    // Scoped to التجهيز's own stages: no other station packs a set.
    const setGroupIds = [
      ...new Set(
        rows.filter((r) => SPEC_STAGES.has(r.status) && r.checkout_group_id).map((r) => r.checkout_group_id)
      ),
    ];
    const [zonesById, specById, setPieces, notesById] = await Promise.all([
      detectZonesForOrders(
        zoneIds,
        new Map(rows.map((r) => [r.id, r.embroidery_zones || {}]))
      ),
      detectSpecForOrders(specIds),
      setGroupIds.length
        ? query(
            `SELECT o.id, o.checkout_group_id, o.status, p.name_ar AS product_name
               FROM orders o
               JOIN products p ON p.id = o.product_id
              WHERE o.checkout_group_id = ANY($1)
                AND o.status::text <> 'cancelled'
                AND o.returned_to_customer = FALSE
              ORDER BY p.name_ar`,
            [setGroupIds]
          ).then((r) => r.rows)
        : Promise.resolve([]),
      detectNotesForOrders(noteIds),
    ]);
    const setByGroup = new Map();
    for (const piece of setPieces) {
      const list = setByGroup.get(piece.checkout_group_id) || [];
      list.push({ id: piece.id, status: piece.status, product_name: piece.product_name });
      setByGroup.set(piece.checkout_group_id, list);
    }
    for (const r of rows) {
      if (ZONE_STAGES.has(r.status)) {
        r.zones = zonesById.get(r.id) || [];
      }
      if (NOTE_STAGES.has(r.status)) {
        r.notes = notesById.get(r.id) || [];
      }
      if (SPEC_STAGES.has(r.status)) {
        r.spec = specById.get(r.id) || [];
        // The WHOLE bundle, this piece included — the console needs the denominator
        // («٢ من ٣ قطع») as much as it needs the absentees. A piece with no
        // checkout_group_id was bought alone and is a complete set of one.
        if (r.checkout_group_id) r.set_pieces = setByGroup.get(r.checkout_group_id) || [];
      }
      // Computed for EVERY row since 2026-08-31, not just the caller's own station. A line
      // staff member now sees the whole line (LINE_VIEW_STAGES) and may move it, so the row
      // has to carry its own verdict — otherwise المكوجي looking at التطريز gets a list he is
      // allowed to advance and no button to do it with. canStaffTransition is still the
      // authority, so a row he may NOT move simply comes back can_advance:false.
      // ready→delivered stays excluded: it needs the hand-off modal on the detail page.
      {
        const next = nextStageFor({
          status: r.status,
          design_id: r.design_id,
          needs_pressing: r.needs_pressing,
          design_approval_status: r.approval_status,
          product_type: r.product_type,
          source: r.source, // isAssemblyPiece: a rep sash leaves التطريز for التجميع
        });
        r.next_status = next;
        r.can_advance = !!next && next !== 'delivered' && canStaffTransition(u, r.status, next);
        r.advance_label = next ? ADVANCE_LABEL_AR[`${r.status}→${next}`] ?? null : null;
      }
    }
  }
  // ── الشال الأمريكي كقطعة ────────────────────────────────────────────────────────────
  // Appended, never joined into the SQL above: the piece has no `orders` row, so there is
  // nothing to UNION with. Its stage lives in `sash_shawl_pieces` (migration 100) and it
  // walks the same ladder a retail شال walks — owner's rule: «the stages for shawl for
  // wholesaler staff are same for retail staff». See lib/shawlPiece.js.
  //
  // ⚠️ The zone filter deliberately EXCLUDES every shawl. `?zone=` matches embroidery
  // positions on `order_items`, and a شال carries none — so asking for «وشاح — تطريز يمين»
  // and getting shawls back would be the same category error that made the piece invisible
  // in the first place. Filtering by garment is what reaches it (GARMENT_FILTER_ORDER).
  if (!zoneClause) {
    const shawlRows = await shawlPiece.queueRows(stages, sourceFilter || '');
    for (const r of shawlRows) {
      // Same state-machine grant every other row carries, computed the same way, so the
      // console never has to know this row is special to render its button.
      const next = shawlPiece.nextStageFor(r);
      r.next_status = next;
      r.can_advance = !!next && next !== 'delivered' && canStaffTransition(u, r.status, next);
      r.advance_label = next ? ADVANCE_LABEL_AR[`${r.status}→${next}`] ?? null : null;
    }
    rows.push(...shawlRows);
    // One list, one order. Re-sorted on the SAME keys the SQL used (deadline, then age) so
    // a shawl lands beside the طقم it belongs to instead of in a block at the bottom.
    rows.sort((a, b) => {
      const ad = a.deadline ? new Date(a.deadline).getTime() : Infinity;
      const bd = b.deadline ? new Date(b.deadline).getTime() : Infinity;
      if (ad !== bd) return ad - bd;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }

  // The raw progress jsonb is internal — expose only the computed zones list.
  for (const r of rows) delete r.embroidery_zones;
  // PRICE VISIBILITY — the SAME rule getOrder's canSeeMoney uses (front-desk = preparer,
  // plus manager/admin). Deleted rather than zeroed so the column simply does not exist for
  // an embroiderer/presser/tailor/designer and the UI has nothing to render or leak.
  if (!(isManager(u) || staffTypesOf(u).includes('preparer'))) {
    for (const r of rows) {
      delete r.price;
      delete r.group_price;
    }
  }
  // «مرحلتي» vs «الكل» — the two lists the screens open on.
  //
  // WHY THIS RIDES THE QUEUE RESPONSE. Since 2026-08-31 this payload is the WHOLE line for
  // every line staff member (LINE_VIEW_STAGES), so a designer's «مراجعة التصاميم» opened on
  // every other station's work and the workers said so. The fix is a default, not a
  // narrowing: the client opens on `my_stages` and may step to any stage in `view_stages`.
  // Both are computed HERE rather than re-derived in TypeScript so the frontend can never
  // hold a second, drifting copy of QUEUE_STAGES — the exact failure the viewerStages
  // landmine describes.
  //
  // ⚠️ `require` is INSIDE the function on purpose: staffController requires THIS module at
  // top level (nextStageFor + QUEUE_STAGES), so a top-level require here is a cycle. Same
  // resolution lib/shelf.js already uses in the other direction.
  return rows;
}

// /queue/view's shared read of the line. Without it, ONE production event makes every open
// /staff/queue tab re-ask within the same second, and each ask is a full read of the line.
// With it they share one. It can never serve rows from before a move: every publish() clears
// it (a move, a new order, a presence change), and the clients only re-ask BECAUSE of a
// publish, so the cache only ever spans the gap between two events. TTL is the backstop.
const viewRowsCache = new Map();
const VIEW_ROWS_TTL_MS = 5000;
onPublish(() => viewRowsCache.clear());

// `?stages=a,b` — download only those stages of the line (intersected with what this person
// may see) and get `stage_counts` for the ones left out. ⚠️ WHY (owner 2026-12-14: «التطبيق
// بطيء»): the station consoles asked for the WHOLE line, and 90 days of تم التسليم is most of
// it — on prod ~17.5k rows / 1.7 s per load for محمد عماد, of which ~14k were delivered
// history the التطريز/الكوي screen only shows behind one chip. Now the console downloads the
// live stages, shows the تم التسليم chip from its count, and fetches that list only when the
// chip is opened. التجهيز asks for just قيد التجهيز + جاهزة, the only two tabs it has.
// Without the parameter the response is exactly what it always was.
function parseStagesParam(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  return v.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
}

async function getQueue(req, res) {
  const onlyStages = parseStagesParam(req.query.stages);
  // `?delivered_days=N` (1–90): a shorter تم التسليم window. The station console opens that
  // chip on the last 14 days and offers the full 90 behind a button — 14k rows on prod.
  const deliveredDays = req.query.delivered_days != null ? clampDeliveredDays(req.query.delivered_days) : undefined;
  const { rows, stages, skippedCounts } = await loadQueueRows(req, {
    stageParam: req.query.stage,
    sourceParam: req.query.source,
    onlyStages,
    deliveredDays,
  });
  if (!stages.length) return res.json({ data: [] });
  const { viewerStages } = require('./staffController');
  const body = { data: rows, my_stages: viewerStages(req.user), view_stages: stages };
  if (onlyStages) body.stage_counts = skippedCounts || {};
  res.json(body);
}

// ---------- GET /queue/view — /staff/queue's one page + every count around it ----------
// See lib/queueView.js for why. Never ?station=1: the enrichment is the station consoles'.
async function getQueueView(req, res) {
  const viewReq = { ...req, query: { ...req.query, station: undefined } };
  const { rows, stages } = await loadQueueRows(viewReq, { shared: true });
  const { viewerStages } = require('./staffController');
  const u = req.user;
  const view = buildQueueView(rows, {
    stage: typeof req.query.stage === 'string' ? req.query.stage : null,
    source: req.query.source,
    rep: typeof req.query.rep === 'string' ? req.query.rep : null,
    batch: typeof req.query.batch === 'string' ? req.query.batch : null,
    garment: typeof req.query.garment === 'string' ? req.query.garment : null,
    q: typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : '',
    page: req.query.page,
  });
  res.json({
    ...view,
    // Money is a property of the ROLE (the same rule that deleted price above), so the
    // column must not depend on whether this page happens to hold a priced row.
    show_price: isManager(u) || staffTypesOf(u).includes('preparer'),
    my_stages: stages.length ? viewerStages(u) : [],
    view_stages: stages,
  });
}

// ---------- GET /search — «البحث الموحد»: find a piece at ANY stage this person can see ----------
// Same rows as /queue/view (same role scoping, same shared 5 s read of the line), searched
// across every stage including تم التسليم. See buildSearchHits in lib/queueView.js.
async function searchLine(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : '';
  const viewReq = { ...req, query: { station: undefined } };
  const { rows, stages } = await loadQueueRows(viewReq, { shared: true });
  if (!stages.length) return res.json({ data: [], total: 0 });
  res.json(buildSearchHits(rows, q));
}

// ---------- Stage-appropriate order projection (presser NEVER receives the canvas) ----------
async function getOrder(req, res) {
  const { id } = req.params;
  const u = req.user;
  // A "sole-role" worker gets the lean, station-specific projection; a multi-role user
  // (e.g. designer+embroiderer) keeps the richer union, so block only when it IS the sole role.
  const uTypes = staffTypesOf(u);
  const mgr = isManager(u);
  const soleRole = (r) => !mgr && uTypes.includes(r) && uTypes.every((t) => t === r);
  // Presser (المكوجي): sees the WHOLE record except money — owner ruling 2026-09-08,
  // «show all details for order». This overturns the 2026-07-15 decision that gave him
  // name + product photo + sizes + a colour-only design stub: he is the person who
  // physically handles the whole طقم, so hiding the artwork, the contact, the delivery
  // block and the sibling pieces cost him the context and cost the shop phone calls.
  // ⚠️ MONEY DOES NOT MOVE — `canSeeMoney` below stays front-desk/manager only, and it is
  // enforced three times (order.price, intake.deposit, every line's price_snapshot).
  // The flag itself is KEPT rather than deleted: `getQueue` and the shawl projection still
  // ask "is this a sole presser", and the tailor/embroiderer allow-lists sit beside it.
  const presserOnly = soleRole('presser');
  // مفصل (tailor): READ-ONLY فصال view (photo + measurements + sizes). Allow-list rebuilt below.
  const tailorOnly = soleRole('tailor');
  // تطريز (embroiderer / محمد عماد): minimal station — student name + the embroidery text/photo
  // lines + the per-zone checklist. NO contact, money, measurements, design canvas, or package.
  const embroidererOnly = soleRole('embroiderer');
  // Front-desk / delivery (preparer) + managers see the full record (contact, money,
  // measurements, the whole package). Every OTHER production station gets a "lean" view.
  const frontDesk = mgr || uTypes.includes('preparer');
  const lean = !frontDesk;
  // المصمم contacts the student to confirm the artwork (user 2026-07-17) — designers get the
  // full contact + intake context like the أيادي التصميم desk. Money stays front-desk/manager.
  const designer = uTypes.includes('designer');
  // Capability flags — also returned to the client so the UI never re-derives visibility
  // (single source of truth, mirrors the available_actions pattern).
  const canSeeContact = frontDesk || designer || presserOnly;
  const canSeeMoney = frontDesk;
  // الفصال needs the robe قياسات; المكوجي needs the sizes too (his station shows
  // name + product photo + sizes + design images — user 2026-07-15).
  const canSeeMeasurements = frontDesk || tailorOnly || presserOnly;
  // The presser handles every piece of a طقم at the iron, so he may hop between siblings.
  const canSeePackage = frontDesk || presserOnly;
  const canSeeDesign = !tailorOnly && !embroidererOnly;

  const base = await query(
    `SELECT o.id, o.status, o.created_at, o.price, o.design_id, o.package_id, o.checkout_group_id,
            o.batch_id, o.student_id,
            o.has_embroidery, o.needs_pressing, o.measurements, o.final_design_url,
            o.embroidery_zones, o.notes AS order_notes,
            o.working_staff_id, o.working_since,
            o.delivered_at, o.delivery_method, o.recipient_name, o.delivery_address,
            o.delivery_phone, o.delivery_notes, du.name AS delivered_by_name,
            u.name AS student_name, u.phone AS student_phone,
            s.university_name, s.department, s.gender, s.study_type, s.instagram_username,
            p.name_ar AS product_name, p.type AS product_type, p.image_url AS product_image_url,
            b.name_ar AS batch_name, b.deadline,
            CASE WHEN s.wholesaler_id IS NULL THEN 'retail' ELSE 'wholesaler' END AS source,
            -- The three fields advanceBlockReason reads. Selected HERE so the detail page can
            -- refuse to offer a button the POST would reject — see available_actions below.
            o.returned_to_customer, o.wholesaler_approval, s.wholesaler_id,
            wu.name AS wholesaler_name,
            wk.name AS working_staff_name,
            cg.customer_name AS intake_customer_name, cg.instagram_username AS intake_instagram,
            cg.phone_primary AS intake_phone_primary, cg.phone_secondary AS intake_phone_secondary,
            cg.governorate AS intake_governorate, cg.area_details AS intake_area_details,
            cg.event_date::text AS intake_event_date, cg.deposit AS intake_deposit, cg.notes AS intake_notes
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     JOIN products p ON p.id = o.product_id
     LEFT JOIN batches b ON b.id = o.batch_id
     LEFT JOIN wholesalers w ON w.id = s.wholesaler_id
     LEFT JOIN users wu ON wu.id = w.user_id
     LEFT JOIN users wk ON wk.id = o.working_staff_id
     LEFT JOIN users du ON du.id = o.delivered_by
     LEFT JOIN checkout_groups cg ON cg.id = o.checkout_group_id
     WHERE o.id = $1`,
    [id]
  );
  if (!base.rows.length) {
    // Not an order — a شال امريكي piece? Its detail page is deliberately THIN: a shawl has
    // no design, no zones, no measurements, no money of its own (that is all on the carrier
    // sash). What the worker needs is who it is for, what was asked for, and the button.
    const piece = await shawlPiece.loadPiece(id);
    if (piece) return res.json({ data: await shawlOrderDetail(piece, u) });
    return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  }
  const order = { ...base.rows[0] };

  // Full-set form intake (delivery / phones / event date / deposit) — null for cart bundles.
  order.intake = order.intake_customer_name ? {
    customer_name: order.intake_customer_name,
    instagram_username: order.intake_instagram,
    phone_primary: order.intake_phone_primary,
    phone_secondary: order.intake_phone_secondary,
    governorate: order.intake_governorate,
    area_details: order.intake_area_details,
    event_date: order.intake_event_date,
    deposit: Number(order.intake_deposit) || 0,
    notes: order.intake_notes,
  } : null;
  // The note TEXT is lifted out here, before any role strips `intake` (see lib/workNotes.js).
  const noteSources = { groupNotes: order.intake_notes, orderNotes: order.order_notes };
  delete order.order_notes;
  for (const k of Object.keys(order)) if (k.startsWith('intake_')) delete order[k];

  // SECURITY: non-managers are scoped to either retail or wholesaler orders only.
  if (!isManager(u) && !staffScopeAllows(u, order.source === 'retail')) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
  }

  // PRICE VISIBILITY: only front-desk (preparer) + manager/admin see money. The embroiderer
  // no longer sees the price — his station needs the name + the stitch, not the cash.
  if (!canSeeMoney) {
    delete order.price;
    if (order.intake) delete order.intake.deposit;
  }
  // CONTACT VISIBILITY: front-desk/manager + designer (he calls the student to confirm the
  // design). The other stations (digitizer, embroiderer, presser) work from the design + spec.
  if (!canSeeContact) {
    order.student_phone = null;
    order.instagram_username = null;
  }
  // MEASUREMENTS: only the tailor (الفصال) + front-desk/manager need the robe قياسات.
  if (!canSeeMeasurements) order.measurements = null;
  // (The presser's intake and delivery block used to be stripped here. Removed 2026-09-08 by
  // the owner ruling above — he is the one who packs the piece, so the recipient and the
  // event date are his working context. `intake.deposit` is still gone: canSeeMoney did it.)
  // Tailor (مفصل / الفصال) sees فصال-relevant detail — student name, the catalog photo,
  // measurements/sizes, and university/batch context — but NEVER money or contact. Rebuild
  // `order` from an ALLOW-LIST so nothing else can ever leak via a direct API call (price,
  // intake, working_*, delivery_*, demographics, the final-design URL). Allow-list, not
  // deny-list, so a future column added to the SELECT can't silently re-open the hole.
  // Caps are out of the فصال scope entirely.
  if (tailorOnly) {
    if (order.product_type === 'cap') {
      return res.status(403).json({ error: 'هذا الطلب خارج نطاق الفصال', code: 'ERR_FORBIDDEN' });
    }
    const ALLOWED = new Set([
      'id', 'status', 'created_at', 'student_name', 'product_name', 'product_type',
      'product_image_url', 'measurements', 'university_name', 'department', 'batch_name', 'source',
    ]);
    for (const k of Object.keys(order)) if (!ALLOWED.has(k)) delete order[k];
  }

  // تطريز (embroiderer / محمد عماد) — minimal station view. Rebuild `order` from an ALLOW-LIST
  // (like the tailor) so nothing leaks: only the name + product/batch context and the routing
  // flags the checklist/advance need. NO contact, money, measurements, design, intake, delivery,
  // or package siblings (checkout_group_id/package_id dropped → no bundle below).
  if (embroidererOnly) {
    order.intake = null;
    const ALLOWED = new Set([
      'id', 'status', 'created_at', 'student_name', 'product_name', 'product_type',
      'product_image_url', 'batch_name', 'source', 'design_id', 'has_embroidery',
      'needs_pressing', 'embroidery_zones',
    ]);
    for (const k of Object.keys(order)) if (!ALLOWED.has(k)) delete order[k];
  }
  // LEAN production (digitizer, no front-desk role): keep the design/work layout but
  // drop the full-set intake card (phones/address/deposit). Contact, money + measurements are
  // already stripped above; the package siblings are gated by canSeePackage below.
  // The designer KEEPS the intake (phones/instagram/governorate/event date/notes — he contacts
  // the student); its deposit was already deleted by the canSeeMoney strip above.
  if (lean && !presserOnly && !tailorOnly && !embroidererOnly && !designer) {
    order.intake = null;
  }

  // Design fetch is gated by canSeeDesign (designer/digitizer/manager/admin AND the presser
  // get the full artwork; embroiderer/tailor get none).
  let design = null;
  if (order.design_id && canSeeDesign) {
    const d = await query(
      `SELECT id, sash_color, left_canvas, right_canvas, logo_url, extra_image_url,
              fonts_used, notes, approval_status, rejection_reason, completed
       FROM designs WHERE id = $1`,
      [order.design_id]
    );
    design = d.rows[0] || null;
  }
  // «الملاحظات» for EVERY role — the one thing from `intake` and `design` the embroiderer and
  // the tailor must still read (owner 2026-12-14). Only the words: no phone, no deposit, no
  // canvas. The «ملاحظة» option line is already in `items`, which every layout prints.
  let designNotes = design ? design.notes : null;
  if (!design && order.design_id) {
    const dn = await query(`SELECT notes FROM designs WHERE id = $1`, [order.design_id]);
    designNotes = dn.rows[0]?.notes ?? null;
  }
  const work_notes = collectWorkNotes({ ...noteSources, designNotes, includeItemNotes: false });

  // Option selections (sizes etc.) + the zone/design images. The presser SEES the design
  // images now (his station is name + product photo + sizes + design — user 2026-07-15);
  // money/contact stay stripped below.
  const itemsRes = await query(
    `SELECT id, label_snapshot, price_snapshot, qty, customer_image_url, plate_image_url,
            customer_text, group_id, option_id
     FROM order_items WHERE order_id = $1 ORDER BY created_at`,
    [id]
  );
  let items = itemsRes.rows;
  // Per-line price is money — strip it for everyone but front-desk/manager (covers tailor,
  // embroiderer + lean designer/digitizer). The UI never renders it, but defence in depth.
  if (!canSeeMoney) {
    items = items.map((it) => ({ ...it, price_snapshot: null }));
  }

  // Bundle siblings — front-desk/manager and the presser may hop between the package pieces.
  // The other production stations (embroiderer, designer, digitizer, tailor) see one piece.
  let bundle = null;
  const hasBundle = canSeePackage && (order.checkout_group_id != null || order.package_id != null);
  if (hasBundle) {
    const sib = await query(
      `SELECT o.id, o.status, o.price, p.name_ar AS product_name, p.type AS product_type
       FROM orders o JOIN products p ON p.id = o.product_id
       WHERE o.student_id = $1
         AND ( (o.checkout_group_id IS NOT NULL AND o.checkout_group_id = $2)
               OR (o.package_id IS NOT NULL AND o.package_id = $3) )
       ORDER BY p.type`,
      [order.student_id, order.checkout_group_id, order.package_id]
    );
    if (sib.rows.length >= 2) {
      bundle = sib.rows.map((row) => ({
        id: row.id,
        status: row.status,
        // ⚠️ THE SIBLING'S PRICE OBEYS canSeeMoney, NOT canSeePackage. Until 2026-09-08 the
        // two were the same set (front-desk only) so this line was safe by coincidence; the
        // moment the presser was let into the bundle it became a money leak on a screen that
        // hides `order.price` two lines above. Caught by test/presserOrderDetail.test.js.
        price: canSeeMoney ? row.price : null,
        product_name: row.product_name,
        product_type: row.product_type,
        is_current: row.id === order.id,
      }));
    }
  }

  // Compute available_actions from the same state machine used by POST handlers,
  // so the frontend never shows a button the backend would reject.
  const orderForActions = {
    ...order,
    design_approval_status: design?.approval_status ?? null,
  };
  const nextTo = nextStageFor(orderForActions);
  const revertTo = resolveRevertTarget(order);

  const { canStaffTransition: canTransition } = require('./orderController');

  // Per-zone embroidery checklist (محمد عماد ticks each zone; all-done auto-advances).
  // Computed BEFORE available_actions so it can gate the manual advance. Only meaningful at the
  // embroidery stage. Never leak the raw o.embroidery_zones jsonb on the order — strip it after.
  let embroidery_zones = [];
  if (order.status === 'embroidery') {
    embroidery_zones = await detectEmbroideryZones(order.id, order.embroidery_zones);
  }
  delete order.embroidery_zones;
  // Mandatory checklist: the EMBROIDERER must tick EVERY zone. While any zone is unticked the
  // manual advance is hidden here AND rejected in advance() — so the per-zone checklist can't
  // be skipped. Manager/admin keep the manual advance as a fallback.
  //
  // ⚠️ `uTypes.includes('embroiderer')` is the half that was missing, and its absence is why
  // برزان (المجهز) could not move a قيد التطريز order: the button was hidden here and the
  // request refused there, for a checklist only an embroiderer may tick. Keep this predicate
  // and embroideryChecklistBlocks() saying the same thing — they are the screen and the door
  // of one rule.
  const embroideryIncomplete =
    order.status === 'embroidery' &&
    uTypes.includes('embroiderer') &&
    embroidery_zones.length > 0 &&
    !embroidery_zones.every((z) => z.done);

  // Admin/مدير الإنتاج editing: quick per-field edits on any order; the full طقم form only
  // for design-less orders of rep-linked or admin-created (name-only) students — never
  // retail bundles (the form would re-price them with rep pricing).
  let canEditFullSet = false;
  if (isManager(u) && !order.design_id) {
    if (order.source !== 'retail') canEditFullSet = true;
    else {
      const st = await query(
        `SELECT u2.phone FROM students s JOIN users u2 ON u2.id = s.user_id WHERE s.id = $1`,
        [order.student_id]
      );
      canEditFullSet = st.rows.length > 0 && st.rows[0].phone == null;
    }
  }

  // ─── «منو نقلها؟» — the per-order stage history (owner, 2026-08-31) ────────────────────
  // Asked about a شال امريكي that was «قيد التجهيز» although it never appeared at الكوي and
  // nobody there marked it done. The move HAD been recorded — `staff_activity_log` has carried
  // (user, action, from_stage, to_stage) since the line was built — but nothing ever read it
  // back, so a question about who moved a piece had no answer on any screen and turned into a
  // conversation between workers. Every station sees it: it is names, stages and times, no
  // money and no contact details, and it is the accountability the shop actually asked for.
  //
  // NOT a status derivation. `orders.status` stays the single source of truth for where the
  // piece IS; this only says how it got there, and it is deliberately tolerant of gaps — a
  // stage a piece skipped legitimately (needs_pressing = FALSE routes التطريز straight to
  // التجهيز, and a plain cap starts AT التجهيز) simply has no row, which is the honest answer
  // to «ليش ما مر بالكوي؟».
  //
  // ⚠️ IT READS BOTH LEDGERS, AND IT HAS TO (2026-09-12). `staff_activity_log` is what every
  // request path writes, but it is not the only thing that has ever moved an order: the
  // 2026-08-31 `npm run stranded-orders -- --fix` run moved **474** pieces (design_complete →
  // pressing, embroidery → pressing) writing ONLY an `audit_log` row, because
  // `scripts/stranded-orders.js` predates this card. Those pieces then sat at الكوي with a
  // history that stops one stage short, which reads on the floor as «وصلت لهنا لوحدها — محد
  // نطاها تم ولا رجّعها». An audit row is included only when no activity row already tells the
  // same story, so an ordinary move is never printed twice.
  //
  // The audit half is deliberately NOT the primary source: it carries no `action`, so a
  // direction has to be derived, and payroll counts activity rows, never these.
  const stageHistory = await query(
    `SELECT sal.action, sal.from_stage::text AS from_stage, sal.to_stage::text AS to_stage,
            NULL::jsonb AS details, sal.created_at, su.name AS staff_name
       FROM staff_activity_log sal
       LEFT JOIN users su ON su.id = sal.user_id
      WHERE sal.order_id = $1
        AND sal.to_stage IS NOT NULL
        -- WARNING: a shawl piece's moves are logged against its CARRIER (this FK points at
        -- orders and a piece id is not one), so without this filter «منو نقلها؟» on the وشاح
        -- would print the SHAWL's stage moves as the sash's own. See performShawlAdvance.
        AND sal.action <> 'advance_shawl'
     UNION ALL
     -- The moves that exist ONLY in audit_log. «تصحيح مسار آلي» is used only when the actor is
     -- NULL: the card prints that phrase and ignores the name, so mapping a human's row to it
     -- would hide the very person the card exists to show. (No backticks in this comment — it
     -- lives inside a JS template literal.)
     SELECT CASE WHEN al.actor_id IS NULL THEN 'route_fix'
                 WHEN al.action = 'status_revert' THEN 'revert'
                 ELSE 'advance' END AS action,
            al.details->>'from' AS from_stage, al.details->>'to' AS to_stage,
            NULL::jsonb AS details, al.created_at, au.name AS staff_name
       FROM audit_log al
       LEFT JOIN users au ON au.id = al.actor_id
      WHERE al.entity = 'order' AND al.entity_id = $1
        AND al.action IN ('status_change', 'status_revert')
        AND al.details->>'to' IS NOT NULL
        AND NOT EXISTS (
              SELECT 1 FROM staff_activity_log t
               WHERE t.order_id = al.entity_id
                 AND t.action <> 'advance_shawl'
                 AND t.to_stage::text = al.details->>'to'
                 AND t.created_at BETWEEN al.created_at - INTERVAL '5 seconds'
                                      AND al.created_at + INTERVAL '5 seconds')
     UNION ALL
     -- The WORK, which never changed a stage and therefore never had a to_stage to be found by.
     SELECT al.action, NULL, NULL, al.details, al.created_at, au.name
       FROM audit_log al
       LEFT JOIN users au ON au.id = al.actor_id
      WHERE al.entity = 'order' AND al.entity_id = $1
        AND al.action IN ('embroidery_zone', 'tailor_complete', 'tailor_reopen',
                          'return_to_customer', 'approve_design', 'reject_design')
     UNION ALL
     -- Editing an order can SEND IT BACKWARDS, and that move is invisible to both branches
     -- above: orderEditController writes the new status inside its own UPDATE and records it
     -- as status_before/status_after on a staff_order_edit row — never a status_change, never
     -- an activity row. Measured on prod 2026-09-12: 100 orders were walked back to
     -- «بانتظار التصميم» this way (39 from التطريز, 32 from التجهيز, 29 from الكوي) with
     -- nothing on any screen to say who did it or why the piece left the line.
     -- Every edit is listed, not only the ones that moved a stage — «منو غيّر الطلب» is the
     -- same question as «منو نقله», and no order carries more than five of these.
     SELECT al.action, al.details->>'status_before', al.details->>'status_after',
            al.details, al.created_at, au.name
       FROM audit_log al
       LEFT JOIN users au ON au.id = al.actor_id
      WHERE al.entity = 'order' AND al.entity_id = $1
        AND al.action = 'staff_order_edit'
      ORDER BY created_at ASC`,
    [id]
  );
  const ZONE_LABEL_BY_KEY = Object.fromEntries(ZONE_DEFS.map((z) => [z.key, z.label]));
  const kindOf = (action) =>
    action === 'revert' ? 'revert'
    : action === 'route_fix' ? 'route_fix'
    : action === 'embroidery_zone' ? 'zone'
    : action === 'tailor_complete' || action === 'tailor_reopen' ? 'tailor'
    : action === 'return_to_customer' ? 'return'
    : action === 'approve_design' || action === 'reject_design' ? 'design'
    : action === 'staff_order_edit' ? 'edit'
    : 'advance';
  const stage_history = stageHistory.rows.map((r) => ({
    kind: kindOf(r.action),
    action: r.action,
    from_stage: r.from_stage,
    to_stage: r.to_stage,
    // An edit that left the piece where it was has status_before === status_after; sending an
    // identical pair would make the card say «رجّعه: الكوي ← الكوي».
    from_label:
      r.from_stage && r.from_stage !== r.to_stage
        ? (STATUS_LABEL_AR[r.from_stage] || r.from_stage)
        : null,
    to_label:
      r.to_stage && r.to_stage !== r.from_stage
        ? (STATUS_LABEL_AR[r.to_stage] || r.to_stage)
        : null,
    zone_label: r.details && r.details.zone
      ? (ZONE_LABEL_BY_KEY[r.details.zone] || r.details.zone)
      : null,
    done: r.details && typeof r.details.done === 'boolean' ? r.details.done : null,
    staff_name: r.staff_name || null,
    at: r.created_at,
  }));
  // «اشتغل عليها» — distinct names in first-appearance order. A route_fix has no name and
  // contributes none, which is the point: nobody is listed for a move nobody made.
  const workers = [...new Set(stage_history.map((h) => h.staff_name).filter(Boolean))];

  // ⚠️ NEVER OFFER A BUTTON THE POST WILL REFUSE. `advance` used to ask only
  // canStaffTransition, which knows about ROLES and nothing about the order's own state — so
  // an order that `advanceBlockReason` blocks rendered «إنهاء الكوي، نقل للتجهيز», the press
  // came back 409 «الطلب مُرجَع للطالب», and the worker had no way to act on it because only
  // the STUDENT can resubmit. Measured on prod 2026-09-08: 11 retail orders sat at الكوي with
  // `returned_to_customer = TRUE` (and zero rep orders carried the flag anywhere), which is
  // why the report came in as «it happens on retail students».
  //
  // This is the same shape as the embroideryChecklistBlocks note above: a grant computed from
  // the role alone, and a refusal computed from the row. They have to agree.
  //
  // ⚠️ SUPPRESSING THE BUTTON IS NOT THE GATE. `advance`/`advanceBulk`/`sendOrder` still call
  // advanceBlockReason and still 409 — hiding a control never stops a hand-posted id, and the
  // «بانتظار موافقة الممثل» landmine says exactly this. This only stops the shop being told
  // to press something that cannot work.
  const advanceBlocked = advanceBlockReason(order);
  // Only now that the block has been read: `source` already tells the client retail-vs-rep,
  // so the raw id is internal. ⚠️ Deleting it EARLIER silently kills the rep half of
  // advanceBlockReason — it reads `order.wholesaler_id != null`, and undefined passes.
  delete order.wholesaler_id;
  const available_actions = {
    advance: !advanceBlocked && nextTo && canTransition(u, order.status, nextTo) && !(embroideryIncomplete && !isManager(u))
      ? { to: nextTo, label: ADVANCE_LABEL_AR[`${order.status}→${nextTo}`] ?? 'تقدم للمرحلة التالية' }
      : null,
    // WHY there is no button, in words the floor can read. null when nothing is blocking.
    advance_block: advanceBlocked
      ? { code: advanceBlocked.code, reason: advanceBlocked.reason, message: advanceBlocked.message }
      : null,
    revert: revertTo && canTransition(u, order.status, revertTo)
      ? { to: revertTo }
      : null,
    can_approve:
      !!design &&
      design.approval_status === 'pending' &&
      order.status === 'design_complete' &&
      (uTypes.includes('designer') || isManager(u)),
    can_reject:
      !!design &&
      design.approval_status === 'pending' &&
      order.status === 'design_complete' &&
      (uTypes.includes('designer') || isManager(u)),
    // «إرجاع للزبون لتعديله» — hand an early-stage order back to the student to edit + resubmit.
    // Retail AND wholesaler; offered only while the order is still at its first production stage
    // and the staffer is scoped to it (manager/admin bypass inside staffScopeAllows).
    return_to_customer:
      isFirstProductionStage(order) &&
      (isManager(u) || staffScopeAllows(u, order.source === 'retail')),
    can_upload_final_design:
      isManager(u) || uTypes.some((type) => ['designer', 'digitizer', 'embroiderer'].includes(type)),
    can_delete: isManager(u),
    can_edit: isManager(u),
    can_edit_full_set: canEditFullSet,
  };

  res.json({
    data: {
      order,
      design,
      items,
      bundle,
      package_orders: bundle, // backward-compat alias
      can_see_design: canSeeDesign,
      embroidery_zones,
      work_notes,
      stage_history,
      workers,
      available_actions,
      // The UI never re-derives visibility from roles — it reads this layout discriminator
      // (mirrors the available_actions single-source pattern).
      view: {
        // ⚠️ 'presser' IS GONE — the owner asked for «all details» on 2026-09-08, and a
        // separate minimal layout is exactly what hid them. The presser now gets the full
        // page; what he may SEE is decided by the strips above (money) and what he may DO by
        // `available_actions` (manager-only edit/delete), never by the layout.
        // `presserOnly` itself is still live — it drives canSeeMeasurements and the shawl
        // projection — so do not delete the flag along with this branch.
        layout: embroidererOnly ? 'embroidery' : tailorOnly ? 'tailor' : 'full',
      },
    },
  });
}

// ---------- Advance an order to its next production stage ----------
// Load the row needed to compute + apply an advance (shared by single + bulk).
async function loadAdvanceRow(id) {
  const cur = await query(
    `SELECT o.id, o.status, o.design_id, o.has_embroidery, o.needs_pressing,
            o.wholesaler_approval, o.returned_to_customer,
            s.user_id, s.wholesaler_id, d.approval_status AS design_approval_status,
            p.type::text AS product_type
     FROM orders o JOIN students s ON s.id = o.student_id
     JOIN products p ON p.id = o.product_id
     LEFT JOIN designs d ON d.id = o.design_id
     WHERE o.id = $1`,
    [id]
  );
  return cur.rows[0] || null;
}

// ---------- The gate that belongs on the TRANSITION, not on a list ----------
// getQueue hides an unapproved rep order and a returned order, so no STATION can offer one.
// The الخط العربي workbench never had those filters, so «تحويل للتطريز» was a side door: the
// order advanced cleanly and then existed in no queue at all — it IS at التطريز and every
// screen that could show التطريز hides it. Measured on prod 2026-08-31: three orders in
// exactly that state (2 × محمد باقر, 1 × محمد ناظم), which is why the designer counted 140
// at التصميم and التطريز counted 137.
//
// ⚠️ «بانتظار موافقة الممثل» is NOT a queue to drain (owner ruling 2026-08-14). This gate
// only REFUSES movement; it never approves anything and must never be "fixed" by
// auto-approving. The approval belongs to the ممثل.
//
// Needs order.{wholesaler_id, wholesaler_approval, returned_to_customer} — i.e. a
// loadAdvanceRow row. Returns null when the order may move.
function advanceBlockReason(order) {
  if (order.returned_to_customer) {
    return { code: 'ERR_ORDER_RETURNED', reason: 'returned_to_customer', message: 'الطلب مُرجَع للطالب' };
  }
  if (order.wholesaler_id != null && order.wholesaler_approval !== 'approved') {
    return { code: 'ERR_REP_APPROVAL_PENDING', reason: 'rep_approval_pending', message: 'الطلب بانتظار موافقة الممثل' };
  }
  return null;
}

// Apply ONE forward advance (guards must be checked by the caller). Writes the
// status + audit/activity/notification in a tx, then emits live events. Returns
// the updated {id, status} row.
async function performAdvance(order, user) {
  const from = order.status;
  const to = nextStageFor(order);
  const deliveredSet = to === 'delivered' ? ', delivered_at = NOW()' : '';
  const updated = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE orders SET status = $1${deliveredSet},
       working_staff_id = NULL, working_since = NULL
       WHERE id = $2 RETURNING id, status`,
      [to, order.id]
    );
    // Leaving التجهيز FORWARDS means the garment was picked up — tick its placement collected
    // and close the خانة if that emptied it. `revert` has done the mirror of this since the
    // shelf shipped; this half was missing, so a preparer pressing «جاهز» anywhere other than
    // the shelf's own «تسليم» left the bin counting a piece that had already gone out the door.
    // Idempotent, which is why shelf.collectPiece can keep ticking the row before calling here.
    if (from === 'preparing') {
      await collectForOrder(order.id, user.id, client);
    }
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'status_change', 'order', $2, $3)`,
      [user.id, order.id, JSON.stringify({ from, to, by: user.staff_type || user.role })]
    );
    await client.query(
      `INSERT INTO staff_activity_log (user_id, action, order_id, from_stage, to_stage)
       VALUES ($1, 'advance', $2, $3, $4)`,
      [user.id, order.id, from, to]
    );
    // Paused — one طقم is several `orders` rows, so this buzzed the student once per PIECE
    // for the same move, in stage words the customer screens had just stopped printing.
    // See lib/studentOrderNotices.js.
    await notifyStageChange(client, { userId: order.user_id, status: to });
    // The set-level «جاهز للاستلام». On EVERY move, not only into ready: a piece leaving
    // ready un-finishes a set that was already announced. See lib/studentOrderNotices.js.
    await notifySetReady(client, order.id);
    return rows[0];
  });
  emitOrderChanged(order.id, updated.status);
  emitPresence(order.id, null, null); // advancing clears the working_staff
  return updated;
}

/**
 * Is this person blocked from leaving التطريز by the per-zone checklist?
 *
 * ⚠️ THE CHECKLIST BELONGS TO THE EMBROIDERER, NOT TO THE LINE (2026-08-31 follow-up).
 * It exists so محمد عماد cannot press «نقل للكوي» and skip the per-zone tracking his own
 * station is measured by. It was written when التطريز was visible ONLY to him, so
 * «!isManager» was the same sentence as «the embroiderer».
 *
 * The owner then opened every non-design edge to every line staff member (STAGE_AUTHZ), and
 * this gate silently kept the door shut: `can_advance` says TRUE on the queue row (it asks
 * canStaffTransition, which passes a preparer/presser), the button renders, the press 409s
 * «أكمل مناطق التطريز أولاً» — and there is nothing the pressed-on worker can do about it,
 * because markEmbroideryZone only accepts an embroiderer or a manager. Reported from the
 * floor: «برزان can't move a قيد التطريز order, and I think it is for all staff». It was.
 *
 * So the gate now applies to exactly the role it was written for. Anyone else on the line
 * may push the piece on — which is the whole point of the 2026-08-31 decision: one person's
 * unticked checklist must not be able to dam the line.
 */
async function embroideryChecklistBlocks(user, id) {
  if (isManager(user)) return false;
  if (!staffTypesOf(user).includes('embroiderer')) return false;
  const prog = (await query('SELECT embroidery_zones FROM orders WHERE id = $1', [id])).rows[0]?.embroidery_zones || {};
  const zones = await detectEmbroideryZones(id, prog);
  return zones.length > 0 && !zones.every((z) => z.done);
}

// ══ الشال الأمريكي كقطعة — the handlers that make its id transparent ══════════════════
//
// A شال امريكي sold to a rep student is a real garment with no order row of its own; its
// stage lives in `sash_shawl_pieces`. See lib/shawlPiece.js for why it may never be an
// `orders` row. Every function below runs ONLY AFTER the ordinary `orders` lookup has
// already missed, so the hot path for a real order is byte-for-byte what it was.

/** The same two refusals `advanceBlockReason` applies to an order, read off the CARRIER.
 *  Inherited rather than copied: the shawl is part of that طقم, so an unapproved sash must
 *  not be pressed as a shawl through a side door — the exact gap the calligraphy workbench
 *  left open (see advanceBlockReason's own header). */
function shawlBlockReason(piece) {
  if (piece.returned_to_customer) {
    return { code: 'ERR_ORDER_RETURNED', reason: 'returned_to_customer', message: 'الطلب مُرجَع للطالب' };
  }
  if (piece.wholesaler_id != null && piece.wholesaler_approval !== 'approved') {
    return { code: 'ERR_REP_APPROVAL_PENDING', reason: 'rep_approval_pending', message: 'الطلب بانتظار موافقة الممثل' };
  }
  return null;
}

/** Shared decision for one shawl move: null when it may go, else {status, code, message}. */
function shawlAdvanceRefusal(piece, user, to) {
  if (!staffScopeAllows(user, piece.wholesaler_id == null)) {
    return { status: 403, code: 'ERR_FORBIDDEN', reason: 'forbidden', message: 'هذا الطلب خارج نطاقك' };
  }
  const blocked = shawlBlockReason(piece);
  if (blocked) return { status: 409, ...blocked };
  if (!to) {
    return { status: 409, code: 'ERR_INVALID_TRANSITION', reason: 'not_advanceable', message: 'لا يمكن تقديم هذه الحالة' };
  }
  if (!canStaffTransition(user, piece.status, to)) {
    return { status: 403, code: 'ERR_FORBIDDEN', reason: 'not_advanceable', message: 'ممنوع' };
  }
  return null;
}

/**
 * Move one shawl piece. Mirrors performAdvance, with two deliberate differences:
 *
 * · **No `notifications` row.** performAdvance tells the student «حالة طلبك الآن: …», and
 *   for a shawl that sentence would be false — their ORDER is the وشاح and it has not
 *   moved. The piece is an internal production unit; the student's status stays the sash's.
 * · **`staff_activity_log` gets the CARRIER's order_id with action `advance_shawl`.** The
 *   column is FK'd to `orders`, and a shawl id is not one — but «منو نقلها؟» must still be
 *   answerable, so the move is recorded against the job it belongs to under its own action
 *   name. ⚠️ Anything reading that table for STAGE history must exclude or label
 *   `advance_shawl`, or a shawl move reads as a sash move (getOrder's stage_history does).
 */
async function performShawlAdvance(piece, user, to) {
  const from = piece.status;
  const updated = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE sash_shawl_pieces
          SET status = $1, working_staff_id = NULL, working_since = NULL, updated_at = NOW()
        WHERE id = $2 RETURNING id, status::text AS status`,
      [to, piece.id]
    );
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'status_change', 'shawl_piece', $2, $3)`,
      [user.id, piece.id,
       JSON.stringify({ from, to, by: user.staff_type || user.role, carrier_order_id: piece.carrier_order_id })]
    );
    await client.query(
      `INSERT INTO staff_activity_log (user_id, action, order_id, from_stage, to_stage)
       VALUES ($1, 'advance_shawl', $2, $3, $4)`,
      [user.id, piece.carrier_order_id, from, to]
    );
    return rows[0];
  });
  // The console watches the CARRIER's id — the piece has no channel of its own — so this is
  // what refreshes the queue for everyone looking at that job.
  emitOrderChanged(piece.carrier_order_id, updated.status);
  return updated;
}

/**
 * The شال piece's detail payload — the same envelope getOrder returns for an order, so the
 * existing page renders it with no new branch.
 *
 * ⚠️ NO CONTACT AND NO MONEY, for anyone. Not a strip like getOrder's: there is simply
 * nothing to send. The shawl's price lives on the carrier وشاح and is reported there, and a
 * figure here would read as a second sale of one garment. If this ever needs the student's
 * phone, take it from the carrier through the SAME canSeeContact rule getOrder applies —
 * never unconditionally.
 */
async function shawlOrderDetail(piece, user) {
  const row = shawlPiece.toQueueRow(piece);
  const to = shawlPiece.nextStageFor(piece);
  const back = shawlPiece.revertTargetFor(piece);
  const canAdvance = !!to && to !== 'delivered' && !shawlAdvanceRefusal(piece, user, to);
  const canRevert =
    !!back && staffScopeAllows(user, piece.wholesaler_id == null) &&
    canStaffTransition(user, piece.status, back);

  // «منو نقلها؟» for the shawl alone. Keyed on the carrier's order_id (the FK), narrowed to
  // this piece's own action so a sash move never appears in a shawl's history.
  const hist = await query(
    `SELECT sal.action, sal.from_stage::text AS from_stage, sal.to_stage::text AS to_stage,
            sal.created_at, su.name AS staff_name
       FROM staff_activity_log sal
       LEFT JOIN users su ON su.id = sal.user_id
      WHERE sal.order_id = $1 AND sal.action = 'advance_shawl' AND sal.to_stage IS NOT NULL
      ORDER BY sal.created_at ASC`,
    [piece.carrier_order_id]
  );

  return {
    order: {
      ...row,
      // The carrier is named so a worker holding the shawl can open the وشاح it belongs to.
      carrier_order_id: piece.carrier_order_id,
      status_label: STATUS_LABEL_AR[piece.status] || piece.status,
    },
    design: null,
    // The student's own words + reference photo for this shawl, in the shape the items list
    // already renders. `plate_image_url` is null by construction — a shawl is never
    // calligraphy — so the gallery shows the reference photo as the reference it is.
    items: piece.shawl_note || piece.shawl_image
      ? [{
          id: `${piece.id}-spec`,
          label_snapshot: shawlPiece.SHAWL_PRODUCT_NAME,
          price_snapshot: null,
          qty: 1,
          customer_image_url: piece.shawl_image || null,
          plate_image_url: null,
          customer_text: piece.shawl_note || null,
          group_id: null,
          option_id: null,
        }]
      : [],
    bundle: null,
    package_orders: null,
    can_see_design: false,
    embroidery_zones: [],
    stage_history: hist.rows.map((r) => ({
      action: r.action,
      from_stage: r.from_stage,
      to_stage: r.to_stage,
      from_label: STATUS_LABEL_AR[r.from_stage] || r.from_stage,
      to_label: STATUS_LABEL_AR[r.to_stage] || r.to_stage,
      staff_name: r.staff_name || null,
      at: r.created_at,
    })),
    available_actions: {
      advance: canAdvance
        ? { to, label: ADVANCE_LABEL_AR[`${piece.status}→${to}`] ?? 'تقدم للمرحلة التالية' }
        : null,
      revert: canRevert ? { to: back } : null,
      can_approve: false,
      can_reject: false,
      // A shawl is not the student's order, so it cannot be handed back to them, edited as a
      // طقم, deleted on its own, or given artwork. All of those belong to the carrier وشاح.
      return_to_customer: false,
      can_upload_final_design: false,
      can_delete: false,
      can_edit: false,
      can_edit_full_set: false,
    },
    view: { layout: 'full' },
  };
}

async function advance(req, res) {
  const { id } = req.params;
  const order = await loadAdvanceRow(id);
  if (!order) {
    // Not an order — is it a شال امريكي piece? (lib/shawlPiece.js: the id space is
    // transparent on purpose, so the station consoles need no branch of their own.)
    const piece = await shawlPiece.loadPiece(id);
    if (piece) {
      const to = shawlPiece.nextStageFor(piece);
      const refusal = shawlAdvanceRefusal(piece, req.user, to);
      if (refusal) return res.status(refusal.status).json({ error: refusal.message, code: refusal.code });
      if (to === 'delivered') {
        // Same rule as an order: hand-off details are captured by /deliver, and a shawl has
        // no delivery row of its own — it is handed over inside its طقم.
        return res.status(409).json({ error: 'التسليم يتم من الوشاح نفسه', code: 'ERR_INVALID_TRANSITION' });
      }
      const updated = await performShawlAdvance(piece, req.user, to);
      return res.json({ data: updated });
    }
    return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  }
  if (!staffScopeAllows(req.user, order.wholesaler_id == null)) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
  }
  const blocked = advanceBlockReason(order);
  if (blocked) return res.status(409).json({ error: blocked.message, code: blocked.code });
  const to = nextStageFor(order);
  if (!to) {
    return res.status(409).json({ error: 'لا يمكن تقديم هذه الحالة', code: 'ERR_INVALID_TRANSITION' });
  }
  if (!canStaffTransition(req.user, order.status, to)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  // Mandatory checklist — the EMBROIDERER's own, see embroideryChecklistBlocks.
  if (order.status === 'embroidery' && (await embroideryChecklistBlocks(req.user, id))) {
    return res.status(409).json({ error: 'أكمل مناطق التطريز أولاً', code: 'ERR_EMBROIDERY_ZONES_INCOMPLETE' });
  }
  const updated = await performAdvance(order, req.user);
  res.json({ data: updated });
}

// ---------- Per-zone embroidery checklist (محمد عماد ticks each zone) ----------
// The embroiderer no longer flips the whole order in one click; he toggles each present
// embroidery zone. When EVERY present zone is done (and there's at least one), the order
// AUTO-ADVANCES through the normal advance path (embroidery→pressing/preparing via
// needs_pressing). Only embroiderer + manager/admin may tick; only while at 'embroidery'.
// Core per-order zone toggle shared by the single + bulk endpoints. The role gate
// (embroiderer OR manager/admin) is the CALLER's job; every order-level guard lives here.
// Returns {ok:true, zones, advanced, status} or {ok:false, reason}.
async function applyZoneTick(user, id, zone, done) {
  const order = await loadAdvanceRow(id);
  if (!order) return { ok: false, reason: 'not_found' };
  if (!staffScopeAllows(user, order.wholesaler_id == null)) return { ok: false, reason: 'forbidden' };
  if (order.status !== 'embroidery') return { ok: false, reason: 'wrong_stage' };
  // Validate the zone is one this order actually has, from current progress.
  const prog = (await query('SELECT embroidery_zones FROM orders WHERE id = $1', [id])).rows[0]?.embroidery_zones || {};
  const zones = await detectEmbroideryZones(id, prog);
  if (!zones.some((z) => z.key === zone)) return { ok: false, reason: 'invalid_zone' };
  // Merge the toggle into the jsonb progress map.
  await query(
    `UPDATE orders SET embroidery_zones = embroidery_zones || $1::jsonb WHERE id = $2`,
    [JSON.stringify({ [zone]: !!done }), id]
  );
  // The «التجميع» board shows a rep sash as «واصلة» from its FIRST ticked zone (D1), so it has
  // to hear about every tick, not only the auto-advance at the last one.
  emitOrderChanged(id, 'embroidery');
  await query(
    `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
     VALUES ($1, 'embroidery_zone', 'order', $2, $3)`,
    [user.id, id, JSON.stringify({ zone, done: !!done })]
  );
  // Recompute with the new progress; if every present zone is now done → auto-advance.
  const newProg = (await query('SELECT embroidery_zones FROM orders WHERE id = $1', [id])).rows[0]?.embroidery_zones || {};
  const recomputed = await detectEmbroideryZones(id, newProg);
  let advanced = false;
  let status = 'embroidery';
  if (recomputed.length > 0 && recomputed.every((z) => z.done)) {
    const fresh = await loadAdvanceRow(id);
    const to = nextStageFor(fresh);
    // Gate the auto-advance through the SAME state-machine check the manual advance uses,
    // so this can never become a ghost transition if STAGE_AUTHZ for the embroidery edges
    // ever changes. Zones stay saved either way; only the stage move is gated.
    if (to && canStaffTransition(user, fresh.status, to)) {
      const updated = await performAdvance(fresh, user);
      advanced = true;
      status = updated?.status ?? 'embroidery';
    }
  }
  return { ok: true, zones: recomputed, advanced, status };
}

async function markEmbroideryZone(req, res) {
  const { id } = req.params;
  const { zone, done } = req.body;
  const uTypes = staffTypesOf(req.user);
  if (!isManager(req.user) && !uTypes.includes('embroiderer')) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const r = await applyZoneTick(req.user, id, zone, done);
  if (!r.ok) {
    if (r.reason === 'not_found') return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
    if (r.reason === 'forbidden') return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
    if (r.reason === 'wrong_stage') return res.status(409).json({ error: 'لا يمكن تعديل التطريز في هذه المرحلة', code: 'ERR_INVALID_TRANSITION' });
    return res.status(400).json({ error: 'منطقة تطريز غير صالحة', code: 'ERR_VALIDATION' });
  }
  res.json({ data: { zones: r.zones, advanced: r.advanced, status: r.status } });
}

// ---------- Bulk zone tick — «عرض بالقطع» batch mode (all يمين, then all يسار…) ----------
// items: [{order_id, zone}] — each ticked DONE independently with the same guards as the
// single endpoint (scope, stage, zone-validity); completed pieces auto-advance. One bad
// item never blocks the rest (mirrors advanceBulk's skip-and-report contract).
async function markEmbroideryZoneBulk(req, res) {
  const uTypes = staffTypesOf(req.user);
  if (!isManager(req.user) && !uTypes.includes('embroiderer')) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const raw = Array.isArray(req.body.items) ? req.body.items : [];
  const seen = new Set();
  const items = [];
  for (const it of raw) {
    if (!it || typeof it.order_id !== 'string' || !it.order_id) continue;
    if (typeof it.zone !== 'string' || !it.zone) continue;
    const k = `${it.order_id}:${it.zone}`;
    if (seen.has(k)) continue;
    seen.add(k);
    items.push({ order_id: it.order_id, zone: it.zone });
    if (items.length >= 200) break;
  }
  if (!items.length) {
    return res.status(400).json({ error: 'لم تُحدد أي قطع', code: 'ERR_VALIDATION' });
  }
  const results = [];
  let done = 0;
  let advanced = 0;
  for (const it of items) {
    try {
      const r = await applyZoneTick(req.user, it.order_id, it.zone, true);
      if (r.ok) {
        done++;
        if (r.advanced) advanced++;
        results.push({ order_id: it.order_id, zone: it.zone, ok: true, advanced: r.advanced, status: r.status });
      } else {
        results.push({ order_id: it.order_id, zone: it.zone, ok: false, reason: r.reason });
      }
    } catch {
      results.push({ order_id: it.order_id, zone: it.zone, ok: false, reason: 'error' });
    }
  }
  res.json({ data: { done, advanced, skipped: items.length - done, results } });
}

// ---------- Bulk advance: "إكمال" multiple orders one stage at a time ----------
// Each order is guarded INDEPENDENTLY (scope + state-machine + role) and advanced in
// its own tx, so one bad/locked order never blocks the rest. Orders the caller can't
// move are skipped (never error the whole call) and reported back.
async function advanceBulk(req, res) {
  const ids = Array.isArray(req.body.ids)
    ? [...new Set(req.body.ids.filter((x) => typeof x === 'string' && x))].slice(0, 200)
    : [];
  if (!ids.length) {
    return res.status(400).json({ error: 'لم تُحدد أي طلبات', code: 'ERR_VALIDATION' });
  }
  const results = [];
  let advanced = 0;
  for (const id of ids) {
    const order = await loadAdvanceRow(id);
    if (!order) {
      // A شال امريكي piece — see advance()'s fallback. Same guards, same reasons, so a
      // mixed selection of sashes and shawls reports one consistent result list.
      const piece = await shawlPiece.loadPiece(id);
      if (!piece) { results.push({ id, ok: false, reason: 'not_found' }); continue; }
      const to = shawlPiece.nextStageFor(piece);
      const refusal = shawlAdvanceRefusal(piece, req.user, to);
      if (refusal) { results.push({ id, ok: false, reason: refusal.reason }); continue; }
      if (to === 'delivered') { results.push({ id, ok: false, reason: 'needs_delivery' }); continue; }
      try {
        const updated = await performShawlAdvance(piece, req.user, to);
        advanced++;
        results.push({ id, ok: true, status: updated.status });
      } catch {
        results.push({ id, ok: false, reason: 'error' });
      }
      continue;
    }
    if (!staffScopeAllows(req.user, order.wholesaler_id == null)) {
      results.push({ id, ok: false, reason: 'forbidden' }); continue;
    }
    const blocked = advanceBlockReason(order);
    if (blocked) { results.push({ id, ok: false, reason: blocked.reason }); continue; }
    const to = nextStageFor(order);
    if (!to || !canStaffTransition(req.user, order.status, to)) {
      results.push({ id, ok: false, reason: 'not_advanceable' }); continue;
    }
    // ready→delivered must capture hand-off details (recipient/method/address) via /deliver —
    // a bulk advance would set delivered with NULLs. Skip it; the detail-page modal handles it.
    if (to === 'delivered') {
      results.push({ id, ok: false, reason: 'needs_delivery' }); continue;
    }
    // Mandatory checklist (same rule, same owner) — close the bulk bypass too.
    if (order.status === 'embroidery' && (await embroideryChecklistBlocks(req.user, id))) {
      results.push({ id, ok: false, reason: 'embroidery_zones_incomplete' }); continue;
    }
    try {
      const updated = await performAdvance(order, req.user);
      advanced++;
      results.push({ id, ok: true, status: updated.status });
    } catch {
      results.push({ id, ok: false, reason: 'error' });
    }
  }
  res.json({ data: { advanced, skipped: ids.length - advanced, results } });
}

// ---------- Confirm delivery (ready → delivered) with hand-off details ----------
// Captures HOW the order was handed over so the shop can see, afterwards, which
// orders were delivered, who received them, and whether by توصيل (delivery, with
// address + phone) or استلام من المحل (pickup).
async function deliver(req, res) {
  const { id } = req.params;
  const method = String(req.body.delivery_method || '').trim();
  const recipientName = String(req.body.recipient_name || '').trim();
  const address = String(req.body.delivery_address || '').trim();
  const phone = String(req.body.delivery_phone || '').trim();
  const dnotes = String(req.body.delivery_notes || '').trim();

  if (method !== 'delivery' && method !== 'pickup') {
    return res.status(400).json({ error: 'حدّد طريقة التسليم (توصيل أو استلام من المحل)', code: 'ERR_VALIDATION' });
  }
  if (!recipientName) {
    return res.status(400).json({ error: 'اسم مستلم الطلب مطلوب', code: 'ERR_VALIDATION' });
  }
  if (method === 'delivery' && (!address || !phone)) {
    return res.status(400).json({ error: 'عنوان ورقم هاتف التوصيل مطلوبان', code: 'ERR_VALIDATION' });
  }

  const cur = await query(
    `SELECT o.id, o.status, s.user_id, s.wholesaler_id
     FROM orders o JOIN students s ON s.id = o.student_id WHERE o.id = $1`,
    [id]
  );
  if (!cur.rows.length) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  const order = cur.rows[0];
  if (!staffScopeAllows(req.user, order.wholesaler_id == null)) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
  }
  const from = order.status;
  if (from !== 'ready') {
    return res.status(409).json({ error: 'لا يمكن تأكيد تسليم هذا الطلب', code: 'ERR_INVALID_TRANSITION' });
  }
  if (!canStaffTransition(req.user, 'ready', 'delivered')) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const updated = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE orders SET status = 'delivered', delivered_at = NOW(),
              delivery_method = $1, recipient_name = $2,
              delivery_address = $3, delivery_phone = $4, delivery_notes = $5,
              delivered_by = $6, working_staff_id = NULL, working_since = NULL
       WHERE id = $7 AND status = 'ready' RETURNING id, status`,
      [method, recipientName,
       method === 'delivery' ? address : null,
       method === 'delivery' ? phone : null,
       dnotes || null, req.user.id, id]
    );
    if (!rows.length) {
      throw Object.assign(new Error('لا يمكن تأكيد تسليم هذا الطلب'), {
        expose: true, status: 409, code: 'ERR_INVALID_TRANSITION',
      });
    }
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'delivery_confirmed', 'order', $2, $3)`,
      [req.user.id, id, JSON.stringify({ from, to: 'delivered', delivery_method: method, recipient_name: recipientName })]
    );
    await client.query(
      `INSERT INTO staff_activity_log (user_id, action, order_id, from_stage, to_stage)
       VALUES ($1, 'advance', $2, $3, 'delivered')`,
      [req.user.id, id, from]
    );
    await client.query(
      `INSERT INTO notifications (user_id, type, title_ar, body_ar, link)
       VALUES ($1, 'status_change', $2, $3, '/')`,
      [order.user_id, 'تم تسليم طلبك',
       method === 'delivery' ? 'تم تسليم طلبك عبر التوصيل' : 'تم تسليم طلبك من المحل']
    );
    return rows[0];
  });
  emitOrderChanged(id, updated.status);
  emitPresence(id, null, null);
  res.json({ data: updated });
}

// ---------- Revert an order one step back ----------
async function revert(req, res) {
  const { id } = req.params;
  const cur = await query(
    `SELECT o.id, o.status, o.design_id, o.has_embroidery, o.needs_pressing, s.user_id, s.wholesaler_id,
            p.type::text AS product_type
     FROM orders o JOIN students s ON s.id = o.student_id JOIN products p ON p.id = o.product_id
     WHERE o.id = $1`,
    [id]
  );
  if (!cur.rows.length) {
    // A شال امريكي piece — one step back on its own little ladder. It never visited
    // التصميم/التطريز, so `revertTargetFor` stops at الكوي rather than inventing a stage
    // the garment was never at (the same reasoning `resolveRevertTarget` applies to a
    // plain piece).
    const piece = await shawlPiece.loadPiece(id);
    if (!piece) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
    if (!staffScopeAllows(req.user, piece.wholesaler_id == null)) {
      return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
    }
    const back = shawlPiece.revertTargetFor(piece);
    if (!back) return res.status(409).json({ error: 'لا يمكن التراجع عن هذه الحالة', code: 'ERR_INVALID_TRANSITION' });
    if (!canStaffTransition(req.user, piece.status, back)) {
      return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
    }
    const moved = await tx(async (client) => {
      const { rows } = await client.query(
        `UPDATE sash_shawl_pieces
            SET status = $1, working_staff_id = NULL, working_since = NULL, updated_at = NOW()
          WHERE id = $2 RETURNING id, status::text AS status`,
        [back, piece.id]
      );
      await client.query(
        `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
         VALUES ($1, 'status_revert', 'shawl_piece', $2, $3)`,
        [req.user.id, piece.id,
         JSON.stringify({ from: piece.status, to: back, carrier_order_id: piece.carrier_order_id })]
      );
      return rows[0];
    });
    emitOrderChanged(piece.carrier_order_id, moved.status);
    return res.json({ data: moved });
  }
  const order = cur.rows[0];
  if (!staffScopeAllows(req.user, order.wholesaler_id == null)) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
  }
  const from = order.status;
  const to = resolveRevertTarget(order);
  if (!to) {
    return res.status(409).json({ error: 'لا يمكن التراجع عن هذه الحالة', code: 'ERR_INVALID_TRANSITION' });
  }
  if (!canStaffTransition(req.user, from, to)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const updated = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE orders SET status = $1, working_staff_id = NULL, working_since = NULL
       WHERE id = $2 RETURNING id, status`,
      [to, id]
    );
    // Leaving التجهيز means the piece is no longer on the shelf — free its خانة, else the
    // bin stays "occupied" by a piece that has physically gone back up the line.
    if (from === 'preparing') {
      await releaseForOrder(id, client);
    }
    // Reverting to designing resets the design to pending so the student/staff
    // can submit a new design and the approve→advance flow works again.
    if (to === 'designing' && order.design_id) {
      await client.query(
        `UPDATE designs SET approval_status = 'pending', rejection_reason = NULL
         WHERE id = $1`,
        [order.design_id]
      );
    }
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'status_revert', 'order', $2, $3)`,
      [req.user.id, id, JSON.stringify({ from, to, by: req.user.staff_type || req.user.role })]
    );
    await client.query(
      `INSERT INTO staff_activity_log (user_id, action, order_id, from_stage, to_stage)
       VALUES ($1, 'revert', $2, $3, $4)`,
      [req.user.id, id, from, to]
    );
    // Paused — and a revert is the one the student least needs to hear: it announces the
    // shop walking its own work backwards. See lib/studentOrderNotices.js.
    await notifyStageChange(client, { userId: order.user_id, status: to });
    // A revert out of ready is exactly the case this re-arms: the student was told the طقم was
    // finished and it no longer is, so the next completion must announce again.
    await notifySetReady(client, id);
    return rows[0];
  });
  emitOrderChanged(id, updated.status);
  emitPresence(id, null, null);
  res.json({ data: updated });
}

// ---------- «إرجاع للطالب» — return a RETAIL order to the student to edit + resubmit ----------
// Admin or scoped staff can hand back an early-stage retail order. It is flagged
// returned_to_customer = TRUE → leaves the production queue + orders list → the student edits it
// in /returned-orders and resubmits (POST /orders/configure), which clears the flag.
async function returnToCustomer(req, res) {
  const { id } = req.params;
  const reason = (req.body && typeof req.body.reason === 'string') ? req.body.reason.trim() : '';
  const cur = await query(
    `SELECT o.id, o.status, o.design_id, o.has_embroidery, o.returned_to_customer, o.checkout_group_id,
            s.user_id, s.wholesaler_id
     FROM orders o JOIN students s ON s.id = o.student_id WHERE o.id = $1`,
    [id]
  );
  if (!cur.rows.length) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  const order = cur.rows[0];

  // Scope guard — manager/admin bypass inside staffScopeAllows. Retail AND wholesaler orders can
  // be returned to the student to edit + resubmit (wholesaler resubmit re-enters rep approval).
  if (!staffScopeAllows(req.user, order.wholesaler_id == null)) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
  }
  if (order.returned_to_customer) {
    return res.status(409).json({ error: 'الطلب مُرجَع للطالب بالفعل', code: 'ERR_ALREADY_RETURNED' });
  }
  // Only while nothing has been produced yet — same gate the button reads from getOrder.
  if (!isFirstProductionStage(order)) {
    return res.status(409).json({ error: 'لا يمكن إرجاع طلب بدأ تنفيذه', code: 'ERR_NOT_FIRST_STAGE' });
  }

  const updated = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE orders
          SET returned_to_customer = TRUE,
              returned_reason       = $2,
              returned_at           = NOW(),
              returned_by           = $3,
              working_staff_id      = NULL,
              working_since         = NULL
        WHERE id = $1
        RETURNING id, status, returned_to_customer`,
      [id, reason || null, req.user.id]
    );
    // Wholesaler طقم: return the WHOLE bundle to the student and re-open rep approval, so the
    // student can edit at /my-order — an 'approved' order would otherwise be locked from edits.
    if (order.wholesaler_id != null && order.checkout_group_id) {
      await client.query(
        `UPDATE orders
            SET returned_to_customer = TRUE, returned_reason = $2, returned_at = NOW(),
                returned_by = $3, working_staff_id = NULL, working_since = NULL,
                wholesaler_approval = 'pending', wholesaler_reject_reason = NULL
          WHERE checkout_group_id = $1`,
        [order.checkout_group_id, reason || null, req.user.id]
      );
    }
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'return_to_customer', 'order', $2, $3)`,
      [req.user.id, id, JSON.stringify({ reason: reason || null, by: req.user.staff_type || req.user.role })]
    );
    await client.query(
      `INSERT INTO notifications (user_id, type, title_ar, body_ar, link)
       VALUES ($1, 'order_returned', $2, $3, $4)`,
      [
        order.user_id,
        'تم إرجاع طلبك للتعديل',
        reason ? `يرجى تعديل الطلب وإعادة إرساله. السبب: ${reason}` : 'يرجى تعديل الطلب وإعادة إرساله.',
        order.wholesaler_id != null ? '/my-order' : '/returned-orders',
      ]
    );
    return rows[0];
  });
  emitOrderChanged(id, updated.status);
  emitPresence(id, null, null);
  res.json({ data: updated });
}

// ---------- Claim an order (mark working_staff) — presence on tab open ----------
async function claim(req, res) {
  const { id } = req.params;
  const cur = await query(
    `SELECT o.id, o.working_staff_id, s.wholesaler_id,
            EXTRACT(EPOCH FROM (NOW() - o.working_since)) AS age_seconds,
            wk.name AS working_staff_name
     FROM orders o
     JOIN students s ON s.id = o.student_id
     LEFT JOIN users wk ON wk.id = o.working_staff_id
     WHERE o.id = $1`,
    [id]
  );
  if (!cur.rows.length) {
    // A شال امريكي piece. Presence works the same way for it — two workers must not both
    // think they have the garment — but it is stored on `sash_shawl_pieces`, and its claim
    // is NOT written to `staff_activity_log`: that table's order_id is FK'd to `orders`, and
    // logging the claim against the CARRIER would make «who is on this وشاح» name someone
    // who is holding the shawl instead. The heartbeat is enough; the audit of a shawl's
    // MOVES lives in audit_log (performShawlAdvance).
    const piece = await shawlPiece.loadPiece(id);
    if (!piece) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
    if (!staffScopeAllows(req.user, piece.wholesaler_id == null)) {
      return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
    }
    const ageSeconds = piece.working_since
      ? (Date.now() - new Date(piece.working_since).getTime()) / 1000
      : null;
    const takenByOther =
      piece.working_staff_id &&
      piece.working_staff_id !== req.user.id &&
      ageSeconds != null && ageSeconds < PRESENCE_TTL_SECONDS;
    if (takenByOther) {
      return res.json({
        data: {
          claimed: false,
          working_staff_id: piece.working_staff_id,
          working_staff_name: piece.working_staff_name_raw,
        },
      });
    }
    await query(
      `UPDATE sash_shawl_pieces SET working_staff_id = $1, working_since = NOW() WHERE id = $2`,
      [req.user.id, id]
    );
    return res.json({ data: { claimed: true, working_staff_id: req.user.id, working_staff_name: req.user.name } });
  }
  const row = cur.rows[0];
  if (!staffScopeAllows(req.user, row.wholesaler_id == null)) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاقك', code: 'ERR_FORBIDDEN' });
  }

  // Someone else is actively in the tab (fresh heartbeat) → don't steal it.
  // Report the current owner so the UI can warn the second viewer.
  const heldByOther =
    row.working_staff_id &&
    row.working_staff_id !== req.user.id &&
    row.age_seconds != null &&
    Number(row.age_seconds) < PRESENCE_TTL_SECONDS;
  if (heldByOther) {
    return res.json({
      data: {
        claimed: false,
        working_staff_id: row.working_staff_id,
        working_staff_name: row.working_staff_name,
      },
    });
  }

  // Free, stale, or already mine → take it / refresh the heartbeat.
  const isFreshClaim = row.working_staff_id !== req.user.id;
  await query(
    `UPDATE orders SET working_staff_id = $1, working_since = NOW() WHERE id = $2`,
    [req.user.id, id]
  );
  if (isFreshClaim) {
    await query(
      `INSERT INTO staff_activity_log (user_id, action, order_id)
       VALUES ($1, 'claim', $2)`,
      [req.user.id, id]
    );
    // Broadcast only on a fresh claim — heartbeat refreshes are silent.
    emitPresence(id, req.user.id, req.user.name);
  }
  res.json({
    data: {
      claimed: true,
      working_staff_id: req.user.id,
      working_staff_name: req.user.name,
      working_since: new Date(),
    },
  });
}

// ---------- Release an order (clear working_staff) ----------
async function release(req, res) {
  const { id } = req.params;
  const cur = await query(
    `SELECT o.id, o.working_staff_id, s.wholesaler_id
     FROM orders o JOIN students s ON s.id = o.student_id WHERE o.id = $1`,
    [id]
  );
  if (!cur.rows.length) {
    // A شال امريكي piece — same rule, its own table. See claim()'s fallback.
    const piece = await shawlPiece.loadPiece(id);
    if (!piece) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
    if (!isManager(req.user) && piece.working_staff_id !== req.user.id) {
      return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
    }
    await query(
      `UPDATE sash_shawl_pieces SET working_staff_id = NULL, working_since = NULL WHERE id = $1`,
      [id]
    );
    return res.json({ data: { released: true } });
  }
  const order = cur.rows[0];
  // Only the claimer or a manager/admin may release
  if (!isManager(req.user) && order.working_staff_id !== req.user.id) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  await query(
    `UPDATE orders SET working_staff_id = NULL, working_since = NULL WHERE id = $1`,
    [id]
  );
  emitPresence(id, null, null);
  res.json({ data: { released: true } });
}

// ---------- GET /completed — orders in ready/delivered for staff ----------
async function completed(req, res) {
  const u = req.user;
  const srcClause = sourceClause(resolveSourceFilter(u, req.query.source));
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const { rows } = await query(
    `SELECT o.id, o.status, o.created_at, o.checkout_group_id,
            o.working_staff_id,
            u.name AS student_name, s.university_name,
            p.name_ar AS product_name, p.type AS product_type,
            b.name_ar AS batch_name,
            CASE WHEN s.wholesaler_id IS NULL THEN 'retail' ELSE 'wholesaler' END AS source,
            wu.name AS wholesaler_name,
            CASE WHEN o.working_since > NOW() - INTERVAL '${PRESENCE_TTL_SECONDS} seconds'
                 THEN wk.name END AS working_staff_name
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     JOIN products p ON p.id = o.product_id
     LEFT JOIN batches b ON b.id = o.batch_id
     LEFT JOIN wholesalers w ON w.id = s.wholesaler_id
     LEFT JOIN users wu ON wu.id = w.user_id
     LEFT JOIN users wk ON wk.id = o.working_staff_id
     WHERE o.status IN ('ready', 'delivered')
       ${srcClause}
     ORDER BY o.created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset]
  );
  res.json({ data: rows });
}

// ---------- Upload final design file for an order ----------
async function uploadFinalDesign(req, res) {
  const { id } = req.params;
  const u = req.user;
  // Any staff member (or admin) may upload the final design photo.
  // The route guard (requireRole 'admin','staff') already gates non-staff out.
  if (!req.file) return res.status(400).json({ error: 'لم يتم رفع ملف', code: 'ERR_VALIDATION' });
  const url = publicUrl(req, 'images', req.file.filename);
  const cur = await query(
    `UPDATE orders SET final_design_url = $1 WHERE id = $2 RETURNING id`,
    [url, id]
  );
  if (!cur.rows.length) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  await query(
    `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
     VALUES ($1, 'final_design', 'order', $2, $3)`,
    [u.id, id, JSON.stringify({ url })]
  );
  res.json({ data: { url } });
}

// ══════════════════════════════════════════════════════════════════════════════
// «الفصال» (tailor) — a PARALLEL, fully-independent track over RETAIL orders.
// ابو عبدو works a retail order's tailoring at the SAME TIME the designer pipeline
// runs. Marking tailoring done writes ONLY orders.tailor_status (+ done_at/by) — it
// never touches orders.status, and advancing the pipeline never touches the tailor
// track. Retail-only everywhere (students.wholesaler_id IS NULL).
// ══════════════════════════════════════════════════════════════════════════════

// Who may work the tailor track: the مفصل (tailor) staff_type, or a manager/admin.
function canTailor(u) {
  return isManager(u) || staffTypesOf(u).includes('tailor');
}

// ---------- GET /tailor-queue?done=0|1 — ابو عبدو's parallel to-do ----------
async function tailorQueue(req, res) {
  if (!canTailor(req.user)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  // Default (absent / '0') = pending; '1' = done.
  const wantDone = String(req.query.done || '') === '1';
  const tailorStatus = wantDone ? 'done' : 'pending';
  const { rows } = await query(
    `SELECT o.id, o.status, o.created_at,
            o.tailor_status, o.tailor_done_at, o.student_id,
            u.name AS student_name,
            p.name_ar AS product_name, p.type AS product_type,
            b.name_ar AS batch_name, b.deadline
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     JOIN products p ON p.id = o.product_id
     LEFT JOIN batches b ON b.id = o.batch_id
     WHERE s.wholesaler_id IS NULL
       AND o.status::text <> 'cancelled'
       AND p.type <> 'cap'
       AND o.tailor_status::text = $1
     ORDER BY b.deadline ASC NULLS LAST, o.created_at ASC`,
    [tailorStatus]
  );
  // status_label: pipeline status is DISPLAY-ONLY context here (never an action).
  const data = rows.map((r) => ({ ...r, status_label: STATUS_LABEL_AR[r.status] ?? r.status }));
  res.json({ data });
}

// Load the row needed to guard + apply a tailor mutation (shared by single + bulk).
async function loadTailorRow(id) {
  const cur = await query(
    `SELECT o.id, o.tailor_status, s.wholesaler_id
     FROM orders o JOIN students s ON s.id = o.student_id
     WHERE o.id = $1`,
    [id]
  );
  return cur.rows[0] || null;
}

// Apply ONE tailor mark (guards checked by caller). done=true → mark done; false → reopen.
// Writes tailor_status + audit row in a tx. Idempotent. Returns the updated row.
async function performTailorMark(orderId, user, done) {
  return tx(async (client) => {
    const { rows } = await client.query(
      done
        ? `UPDATE orders SET tailor_status = 'done', tailor_done_at = NOW(), tailor_done_by = $1
           WHERE id = $2 RETURNING id, tailor_status, tailor_done_at`
        : `UPDATE orders SET tailor_status = 'pending', tailor_done_at = NULL, tailor_done_by = NULL
           WHERE id = $1 RETURNING id, tailor_status, tailor_done_at`,
      done ? [user.id, orderId] : [orderId]
    );
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, $2, 'order', $3, $4)`,
      [user.id, done ? 'tailor_complete' : 'tailor_reopen', orderId,
       JSON.stringify({ tailor_status: done ? 'done' : 'pending' })]
    );
    return rows[0];
  });
}

// ---------- POST /orders/:id/tailor-complete — mark tailoring done (idempotent) ----------
async function tailorComplete(req, res) {
  if (!canTailor(req.user)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const { id } = req.params;
  const order = await loadTailorRow(id);
  if (!order) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  // Tailor track is retail-only — a wholesaler order is out of scope.
  if (order.wholesaler_id != null) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاق الفصال', code: 'ERR_FORBIDDEN' });
  }
  if (order.tailor_status === 'done') {
    return res.json({ data: { id: order.id, tailor_status: 'done' } }); // idempotent
  }
  const updated = await performTailorMark(id, req.user, true);
  res.json({ data: updated });
}

// ---------- POST /orders/:id/tailor-reopen — undo a mistaken completion ----------
async function tailorReopen(req, res) {
  if (!canTailor(req.user)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const { id } = req.params;
  const order = await loadTailorRow(id);
  if (!order) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  if (order.wholesaler_id != null) {
    return res.status(403).json({ error: 'هذا الطلب خارج نطاق الفصال', code: 'ERR_FORBIDDEN' });
  }
  if (order.tailor_status === 'pending') {
    return res.json({ data: { id: order.id, tailor_status: 'pending' } }); // idempotent
  }
  const updated = await performTailorMark(id, req.user, false);
  res.json({ data: updated });
}

// ---------- POST /tailor-complete-bulk { ids:[] } — mirror advanceBulk ----------
// Each order guarded INDEPENDENTLY (retail + permission); the rest are skipped + reported.
async function tailorCompleteBulk(req, res) {
  if (!canTailor(req.user)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const ids = Array.isArray(req.body.ids)
    ? [...new Set(req.body.ids.filter((x) => typeof x === 'string' && x))].slice(0, 200)
    : [];
  if (!ids.length) {
    return res.status(400).json({ error: 'لم تُحدد أي طلبات', code: 'ERR_VALIDATION' });
  }
  const results = [];
  let done = 0;
  for (const id of ids) {
    const order = await loadTailorRow(id);
    if (!order) { results.push({ id, ok: false, reason: 'not_found' }); continue; }
    if (order.wholesaler_id != null) {
      results.push({ id, ok: false, reason: 'not_retail' }); continue;
    }
    if (order.tailor_status === 'done') {
      // Already done → count as success (idempotent), no extra write/audit.
      done++; results.push({ id, ok: true }); continue;
    }
    try {
      await performTailorMark(id, req.user, true);
      done++;
      results.push({ id, ok: true });
    } catch {
      results.push({ id, ok: false, reason: 'error' });
    }
  }
  res.json({ data: { done, skipped: ids.length - done, results } });
}

// ---------- GET /tailor-summary — parallel-progress counts over RETAIL orders ----------
async function tailorSummary(req, res) {
  if (!canTailor(req.user)) {
    return res.status(403).json({ error: 'ممنوع', code: 'ERR_FORBIDDEN' });
  }
  const { rows } = await query(
    `SELECT
       COUNT(*) FILTER (WHERE o.tailor_status::text = 'pending')::int AS pending,
       COUNT(*) FILTER (WHERE o.tailor_status::text = 'done')::int    AS done,
       COUNT(*)::int AS total
     FROM orders o JOIN students s ON s.id = o.student_id
     WHERE s.wholesaler_id IS NULL AND o.status::text <> 'cancelled'`
  );
  const r = rows[0] || { pending: 0, done: 0, total: 0 };
  res.json({ data: { pending: r.pending, done: r.done, total: r.total } });
}

// ---------- «يعمل الآن» — who is on what, right now ----------
// ONE definition, shared by monitor() (the manager console) and presence() (the admin
// dashboard). They used to be the same query only by accident; two readers of the same
// question must not be able to drift apart about what "working" means.
//
// The 30-minute window is the definition of "now": `working_staff_id` is cleared on
// release, but a staff member who claims an order and walks away would otherwise sit in
// the list forever. Rows are ORDERed newest-claim-first so the panel reads as a feed.
async function workingNow(sourceFilter) {
  const sc = sourceClause(sourceFilter);
  const { rows } = await query(
    `SELECT o.id, o.status,
            u.name AS student_name,
            p.name_ar AS product_name,
            wk.name AS working_staff_name,
            o.working_since
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     JOIN products p ON p.id = o.product_id
     JOIN users wk ON wk.id = o.working_staff_id
     WHERE o.working_staff_id IS NOT NULL
       AND o.working_since > NOW() - INTERVAL '30 minutes'
       ${sc}
     ORDER BY o.working_since DESC`
  );
  return rows;
}

/**
 * GET /production/presence — «يعمل الآن» on its own.
 *
 * Same guard, same rows and the same source resolution as monitor(), but ONE query
 * instead of five. The admin dashboard polls this every 30s AND on every production
 * event, and monitor()'s 30-day audit_log aggregation has no business running at that
 * rate just so the dashboard can print four names.
 */
async function presence(req, res) {
  const working = await workingNow(resolveSourceFilter(req.user, req.query.source));
  res.json({ data: { working } });
}

// ---------- Manager / admin: staff performance + pipeline health ----------
async function monitor(req, res) {
  const sourceFilter = resolveSourceFilter(req.user, req.query.source);
  const sc = sourceClause(sourceFilter);
  const wip = await query(
    `SELECT o.status AS status, COUNT(*)::int AS count
     FROM orders o JOIN students s ON s.id = o.student_id
     WHERE o.status::text = ANY($1) ${sc}
     GROUP BY o.status`,
    [MANAGER_STAGES]
  );
  const throughput = await query(
    `SELECT a.actor_id, us.name, us.staff_type, COUNT(*)::int AS actions,
            MAX(a.created_at) AS last_action
     FROM audit_log a
     JOIN users us ON us.id = a.actor_id
     WHERE a.action IN ('status_change', 'approve_design', 'reject_design')
       AND us.role = 'staff'
       AND a.created_at > NOW() - INTERVAL '30 days'
     GROUP BY a.actor_id, us.name, us.staff_type
     ORDER BY actions DESC`
  );
  const overdue = await query(
    `SELECT o.id, u.name AS student_name, p.name_ar AS product_name, o.status,
            b.name_ar AS batch_name, b.deadline
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     JOIN products p ON p.id = o.product_id
     JOIN batches b ON b.id = o.batch_id
     WHERE b.deadline < NOW() AND o.status NOT IN ('ready', 'delivered', 'cancelled') ${sc}
     ORDER BY b.deadline ASC LIMIT 50`
  );
  const stale = await query(
    `SELECT o.id, u.name AS student_name, o.status, o.updated_at,
            ROUND(EXTRACT(EPOCH FROM (NOW() - o.updated_at)) / 3600)::int AS hours_in_stage
     FROM orders o
     JOIN students s ON s.id = o.student_id
     JOIN users u ON u.id = s.user_id
     WHERE o.status IN ('design_complete', 'converting', 'embroidery', 'assembly', 'pressing', 'preparing') ${sc}
     ORDER BY o.updated_at ASC LIMIT 20`
  );
  // Currently claimed orders (within last 30 min) — shared with GET /production/presence.
  const working = await workingNow(sourceFilter);
  const byStage = {};
  wip.rows.forEach((r) => (byStage[r.status] = r.count));
  res.json({
    data: {
      wip: byStage,
      throughput: throughput.rows,
      overdue: overdue.rows,
      stale: stale.rows,
      working,
    },
  });
}

// Permanent PIECE deletion from the staff workspace. Managers/admin only.
// Deletes ONLY the given order row (its order_items cascade); sibling pieces of the
// bundle survive. The empty checkout_group is removed when the last piece goes.
async function deleteOrder(req, res) {
  const id = String(req.params.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'طلب غير صحيح', code: 'ERR_VALIDATION' });
  const result = await tx(async (client) => {
    const found = await client.query(`SELECT id,checkout_group_id,student_id,price,cost FROM orders WHERE id=$1 FOR UPDATE`, [id]);
    if (!found.rows.length) return null;
    const order = found.rows[0];

    // Lock every row in the bundle BEFORE counting/reassigning siblings so two concurrent
    // piece-deletes in the same checkout_group serialize instead of racing each other.
    if (order.checkout_group_id) {
      await client.query(`SELECT id FROM orders WHERE checkout_group_id=$1 FOR UPDATE`, [order.checkout_group_id]);
    }

    // Re-anchor the deleted piece's price/cost onto a surviving sibling in the SAME bundle
    // so settled revenue doesn't vanish when the SASH (which carries the whole طقم price)
    // is the piece being deleted while robe/cap siblings survive. Prefer robe, then cap,
    // then any surviving live sibling (deterministic tie-break by created_at).
    let priceReanchoredTo = null;
    if (order.checkout_group_id && (Number(order.price) > 0 || Number(order.cost) > 0)) {
      const survivor = await client.query(
        `SELECT o2.id
           FROM orders o2
           JOIN products p2 ON p2.id = o2.product_id
          WHERE o2.checkout_group_id = $1
            AND o2.design_id IS NULL
            AND o2.status <> 'cancelled'
            AND o2.id <> $2
          ORDER BY CASE p2.type WHEN 'robe' THEN 0 WHEN 'cap' THEN 1 ELSE 2 END ASC, o2.created_at ASC
          LIMIT 1`,
        [order.checkout_group_id, id]
      );
      if (survivor.rows.length) {
        priceReanchoredTo = survivor.rows[0].id;
        await client.query(
          `UPDATE orders SET price = price + $1, cost = cost + $2 WHERE id = $3`,
          [Number(order.price) || 0, Number(order.cost) || 0, priceReanchoredTo]
        );
      }
    }

    await client.query(`DELETE FROM staff_activity_log WHERE order_id=$1`, [id]);
    // The placement row cascades with the order, but the BIN would stay open holding
    // nothing — release first so an emptied خانة is properly closed and reusable.
    await releaseForOrder(id, client);
    await client.query(`DELETE FROM orders WHERE id=$1`, [id]);
    let remaining = [];
    let groupDeleted = false;
    if (order.checkout_group_id) {
      const sib = await client.query(`SELECT id FROM orders WHERE checkout_group_id=$1`, [order.checkout_group_id]);
      remaining = sib.rows.map((row) => row.id);
      if (!remaining.length) {
        await client.query(`DELETE FROM checkout_groups WHERE id=$1`, [order.checkout_group_id]);
        groupDeleted = true;
      }
    }
    await client.query(
      `INSERT INTO audit_log(actor_id,action,entity,entity_id,details) VALUES($1,'delete_order','order',$2,$3)`,
      [req.user.id, order.id, JSON.stringify({ piece_only: true, remaining_order_ids: remaining, checkout_group_id: order.checkout_group_id, student_id: order.student_id, source: 'staff_workspace', price_reanchored_to: priceReanchoredTo })]
    );
    return { remaining, groupDeleted };
  });
  if (!result) return res.status(404).json({ error: 'الطلب غير موجود', code: 'ERR_NOT_FOUND' });
  publish({ type: 'order_deleted', orderId: id });
  res.json({ data: { deleted: 1, remaining: result.remaining.length, checkout_group_deleted: result.groupDeleted } });
}

module.exports = {
  searchLine,
  getQueue, getQueueView, getAssemblyBoard, getOrder, advance, advanceBulk, deliver, revert, returnToCustomer, claim, release, completed, uploadFinalDesign, monitor, presence,
  issueEventsTicket, streamEvents, nextStageFor, markEmbroideryZone, markEmbroideryZoneBulk,
  tailorQueue, tailorComplete, tailorReopen, tailorCompleteBulk, tailorSummary,
  deleteOrder,
  // Shared with the calligraphy workbench («تحويل للتطريز» reuses the real state machine).
  loadAdvanceRow, performAdvance, advanceBlockReason, ADVANCE_LABEL_AR, detectZonesWithImages,
  QUEUE_STAGES, LINE_VIEW_STAGES, isAssemblyPiece,
  // Exported for tests: the التجهيز spec partitioning is pure, so it is asserted directly
  // rather than through an HTTP round trip. See test/prepSpec.test.js.
  buildPieceSpec,
  // Same reason: «رجّع خطوة» is pure over the four order columns it reads, and الكوي being
  // skipped on the way back was invisible until it was asserted. See test/revertTarget.test.js.
  resolveRevertTarget,
  // «الملاحظات» on the station console — asserted against a real DB in test/workNotes.test.js.
  detectNotesForOrders,
};
