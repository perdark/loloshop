'use strict';
// «الملاحظات» (owner 2026-12-14: «محمد عماد ماتطلعله الملاحظات»). See lib/workNotes.js.
//
// The pure half runs with no DB. The second half needs the dev DB (like every other suite)
// and proves the two places the embroiderer reads from now carry the note:
//   · getOrder's `work_notes` for a sole embroiderer, whose allow-list still drops `intake`
//   · the station console's per-row `notes` (detectNotesForOrders)

const test = require('node:test');
const assert = require('node:assert');
const { collectWorkNotes, isNoteLine } = require('../lib/workNotes');

test('order + group + design notes merge, and the same words print once', () => {
  const out = collectWorkNotes({
    groupNotes: 'خيط ذهبي للاسم',
    orderNotes: '  خيط ذهبي   للاسم ', // a full set copies the group note onto every piece
    designNotes: 'نفس الصورة بالضبط',
  });
  assert.deepStrictEqual(out, [
    { kind: 'order', label: 'ملاحظة الطلب', text: 'خيط ذهبي للاسم' },
    { kind: 'design', label: 'ملاحظة الطالب على التصميم', text: 'نفس الصورة بالضبط' },
  ]);
});

test('the cart quantity note is kept — the embroiderer stitches it twice', () => {
  const out = collectWorkNotes({ orderNotes: 'الكمية المطلوبة: 2' });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].text, 'الكمية المطلوبة: 2');
});

test('empty and whitespace-only notes produce nothing', () => {
  assert.deepStrictEqual(collectWorkNotes({ groupNotes: '   ', orderNotes: null, designNotes: '' }), []);
  assert.deepStrictEqual(collectWorkNotes(), []);
});

test('the «ملاحظة» option line is a note; an embroidery line is not', () => {
  const items = [
    { label_snapshot: 'تطريز يمين: اسم', customer_text: 'علي حسين', group_ar: 'تطريز يمين' },
    { label_snapshot: 'ملاحظة: اكتب ملاحظتك', customer_text: 'الاسم اصغر شوية', group_ar: 'ملاحظة' },
    // group deleted later → group_id SET NULL; the label prefix still identifies it
    { label_snapshot: 'ملاحظة: اكتب ملاحظتك', customer_text: 'لون فضي', group_ar: null },
    { label_snapshot: 'ملاحظة: اكتب ملاحظتك', customer_text: '   ', group_ar: 'ملاحظة' },
  ];
  assert.strictEqual(isNoteLine(items[0]), false);
  assert.strictEqual(isNoteLine(items[1]), true);
  assert.strictEqual(isNoteLine(items[2]), true);
  assert.strictEqual(isNoteLine(items[3]), false);
  const out = collectWorkNotes({ items });
  assert.deepStrictEqual(out.map((n) => n.text), ['الاسم اصغر شوية', 'لون فضي']);
  assert.ok(out.every((n) => n.kind === 'customer'));
});

test('includeItemNotes:false leaves the option line to the page that already lists items', () => {
  const items = [{ label_snapshot: 'ملاحظة: x', customer_text: 'ملاحظة', group_ar: 'ملاحظة' }];
  assert.deepStrictEqual(collectWorkNotes({ items, includeItemNotes: false }), []);
});

// ─── DB half ────────────────────────────────────────────────────────────────────────────
// Skipped cleanly when the dev DB is not reachable, so the pure half above always runs.
let db = null;
try { db = require('../lib/db'); } catch { db = null; }

async function dbReachable() {
  if (!db) return false;
  try { await db.query('SELECT 1'); return true; } catch { return false; }
}

/** One embroidery-stage order carrying a group note, an order note and a «ملاحظة» line. */
async function makeFixture(client) {
  const q = (sql, p) => client.query(sql, p);
  const tag = `wn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const u = await q(
    `INSERT INTO users (name, phone, role, password_hash) VALUES ($1, NULL, 'retail', 'x') RETURNING id`,
    [`طالب ${tag}`]
  );
  const s = await q(
    `INSERT INTO students (user_id, full_name_third, university_name, department, status)
     VALUES ($1, $2, 'جامعة', 'قسم', 'approved') RETURNING id`,
    [u.rows[0].id, `طالب ${tag}`]
  );
  const p = await q(
    `INSERT INTO products (name_ar, type, base_price, active) VALUES ($1, 'cap', 1000, TRUE) RETURNING id`,
    [`قبعة ${tag}`]
  );
  const cg = await q(
    `INSERT INTO checkout_groups (customer_name, phone_primary, notes) VALUES ($1, '07700000000', $2) RETURNING id`,
    [`طالب ${tag}`, `ملاحظة الكاونتر ${tag}`]
  );
  const o = await q(
    `INSERT INTO orders (student_id, product_id, price, status, notes, checkout_group_id, has_embroidery, needs_pressing)
     VALUES ($1, $2, 1000, 'embroidery', 'الكمية المطلوبة: 2', $3, TRUE, FALSE) RETURNING id`,
    [s.rows[0].id, p.rows[0].id, cg.rows[0].id]
  );
  await q(
    `INSERT INTO order_items (order_id, label_snapshot, price_snapshot, qty, customer_text)
     VALUES ($1, 'تطريز جانبي: اسم', 0, 1, 'علي'), ($1, 'ملاحظة: اكتب ملاحظتك', 0, 1, $2)`,
    [o.rows[0].id, `الاسم اصغر ${tag}`]
  );
  return { orderId: o.rows[0].id, tag, userId: u.rows[0].id, cgId: cg.rows[0].id, productId: p.rows[0].id };
}

async function dropFixture(f) {
  await db.query(`DELETE FROM order_items WHERE order_id = $1`, [f.orderId]);
  await db.query(`DELETE FROM orders WHERE id = $1`, [f.orderId]);
  await db.query(`DELETE FROM checkout_groups WHERE id = $1`, [f.cgId]);
  await db.query(`DELETE FROM users WHERE id = $1`, [f.userId]); // students cascade
  await db.query(`DELETE FROM products WHERE id = $1`, [f.productId]);
}

function fakeRes() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

test('a sole embroiderer gets every note on the order page, still without intake/contact', async (t) => {
  if (!(await dbReachable())) return t.skip('dev DB not reachable');
  const { getOrder } = require('../controllers/productionController');
  const f = await makeFixture({ query: (s, p) => db.query(s, p) });
  t.after(() => dropFixture(f));
  const req = {
    params: { id: f.orderId },
    query: {},
    user: { id: f.userId, role: 'staff', name: 'محمد عماد', staff_type: 'embroiderer', staff_types: ['embroiderer'], order_scope: 'both' },
  };
  const res = fakeRes();
  await getOrder(req, res);
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  const d = res.body.data;
  // The allow-list is untouched: no intake (phones/deposit), no notes column on the order.
  assert.strictEqual(d.order.intake, undefined);
  assert.strictEqual(d.order.student_phone, undefined);
  assert.strictEqual(d.view?.layout, 'embroidery');
  const texts = d.work_notes.map((n) => n.text);
  assert.ok(texts.includes(`ملاحظة الكاونتر ${f.tag}`), texts.join(' | '));
  assert.ok(texts.includes('الكمية المطلوبة: 2'), texts.join(' | '));
  // The option line is NOT duplicated here — the embroidery layout prints it from `items`.
  assert.ok(!texts.includes(`الاسم اصغر ${f.tag}`));
  assert.ok(d.items.some((i) => i.customer_text === `الاسم اصغر ${f.tag}`));
});

test('the station console row carries the notes, the «ملاحظة» line included', async (t) => {
  if (!(await dbReachable())) return t.skip('dev DB not reachable');
  const { detectNotesForOrders } = require('../controllers/productionController');
  const f = await makeFixture({ query: (s, p) => db.query(s, p) });
  t.after(() => dropFixture(f));
  const byId = await detectNotesForOrders([f.orderId]);
  const texts = (byId.get(f.orderId) || []).map((n) => n.text);
  assert.deepStrictEqual(texts, [`ملاحظة الكاونتر ${f.tag}`, 'الكمية المطلوبة: 2', `الاسم اصغر ${f.tag}`]);
});
