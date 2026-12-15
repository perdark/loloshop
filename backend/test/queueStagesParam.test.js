'use strict';
// GET /production/queue?stages= — a station console downloads only part of the line and gets
// counts for the rest (owner 2026-12-14: «التطبيق بطيء»; 90 days of تم التسليم was ~80% of
// every station load). The parameter may only NARROW what a person sees, never widen it, and
// without it the response must be exactly what it always was.
require('dotenv').config();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { getQueue } = require('../controllers/productionController');
const { query } = require('../lib/db');

const TAG = `ZZTEST-qstages-${crypto.randomUUID().slice(0, 8)}`;
const fx = { users: [], students: [], orders: [], products: [] };
const ctx = {};

async function call(user, q) {
  const res = {
    statusCode: 200, body: null,
    status(c) { res.statusCode = c; return res; },
    json(b) { res.body = b; return res; },
  };
  await getQueue({ user, query: { station: '1', ...q }, params: {}, headers: {} }, res);
  return res;
}
const phone = () => `077${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}`;

test('setup', async () => {
  // deleted_at-stamped: see repApprovalAdvanceGate.test.js (pushBroadcast counts live users).
  const su = await query(
    `INSERT INTO users (name, phone, password_hash, role, deleted_at) VALUES ($1,$2,'x','retail',NOW()) RETURNING id`,
    [`${TAG}-student`, phone()]
  );
  fx.users.push(su.rows[0].id);
  const s = await query(
    `INSERT INTO students (user_id, full_name_third, status) VALUES ($1,$2,'approved') RETURNING id`,
    [su.rows[0].id, `${TAG}-student`]
  );
  fx.students.push(s.rows[0].id);
  for (const status of ['embroidery', 'delivered', 'delivered_old']) {
    const p = await query(
      `INSERT INTO products (name_ar, type, base_price, active) VALUES ($1,'cap',1000,TRUE) RETURNING id`,
      [`${TAG}-${status}`]
    );
    fx.products.push(p.rows[0].id);
    const o = await query(
      `INSERT INTO orders (student_id, product_id, price, status, has_embroidery, needs_pressing, delivered_at)
       VALUES ($1,$2,1000,$3,TRUE,TRUE,$4) RETURNING id`,
      [s.rows[0].id, p.rows[0].id, status === 'delivered_old' ? 'delivered' : status,
       status === 'delivered' ? new Date() : status === 'delivered_old' ? new Date(Date.now() - 30 * 864e5) : null]
    );
    fx.orders.push(o.rows[0].id);
    ctx[status] = o.rows[0].id;
  }
  ctx.embroiderer = { id: fx.users[0], role: 'staff', staff_type: 'embroiderer', staff_types: ['embroiderer'], order_scope: 'both' };
  // مفصل: a read-only viewer whose stages do NOT include تم التسليم (QUEUE_STAGES.tailor).
  ctx.tailor = { id: fx.users[0], role: 'staff', staff_type: 'tailor', staff_types: ['tailor'], order_scope: 'both' };
});

test('without ?stages= the whole line comes back, as before, and no stage_counts', async () => {
  const r = await call(ctx.embroiderer, {});
  const ids = new Set(r.body.data.map((x) => x.id));
  assert.ok(ids.has(ctx.embroidery));
  assert.ok(ids.has(ctx.delivered));
  assert.equal(r.body.stage_counts, undefined);
  assert.ok(r.body.view_stages.includes('delivered'));
});

test('?stages= leaves تم التسليم out of the rows and counts it instead', async () => {
  const live = 'converting,embroidery,assembly,pressing,preparing,ready';
  const r = await call(ctx.embroiderer, { stages: live });
  const ids = new Set(r.body.data.map((x) => x.id));
  assert.ok(ids.has(ctx.embroidery), 'live work still there');
  assert.ok(!ids.has(ctx.delivered), 'delivered not downloaded');
  assert.ok(r.body.data.every((x) => x.status !== 'delivered'));
  assert.ok(r.body.stage_counts.delivered >= 1, 'the chip still has its count');
  assert.equal(Object.keys(r.body.stage_counts).join(), 'delivered');
  // The full set of stages this person may see is unchanged — chips are built from it.
  assert.ok(r.body.view_stages.includes('delivered'));
  const row = r.body.data.find((x) => x.id === ctx.embroidery);
  assert.ok(Array.isArray(row.zones), 'station enrichment still runs');
});

test('?stages=delivered fetches the delivered list on its own', async () => {
  const r = await call(ctx.embroiderer, { stages: 'delivered' });
  assert.ok(r.body.data.some((x) => x.id === ctx.delivered));
  assert.ok(r.body.data.every((x) => x.status === 'delivered'));
  assert.ok(r.body.stage_counts.embroidery >= 1);
});

test('?delivered_days= shortens the تم التسليم window, and the default stays 90 days', async () => {
  const full = await call(ctx.embroiderer, { stages: 'delivered' });
  assert.ok(full.body.data.some((x) => x.id === ctx.delivered_old), '30 days old is inside 90');
  const short = await call(ctx.embroiderer, { stages: 'delivered', delivered_days: '14' });
  assert.ok(short.body.data.some((x) => x.id === ctx.delivered));
  assert.ok(!short.body.data.some((x) => x.id === ctx.delivered_old), '30 days old is outside 14');
  // Junk falls back to the 90-day window rather than reaching the SQL.
  const junk = await call(ctx.embroiderer, { stages: 'delivered', delivered_days: "1; DROP TABLE orders" });
  assert.ok(junk.body.data.some((x) => x.id === ctx.delivered_old));
});

test('?stages= can never widen what a person may see', async () => {
  // The مفصل's view has no تم التسليم — asking for it returns nothing, not the list.
  const r = await call(ctx.tailor, { stages: 'delivered,embroidery' });
  assert.ok(r.body.data.some((x) => x.id === ctx.embroidery));
  assert.ok(r.body.data.every((x) => x.status !== 'delivered'));
  assert.ok(!('delivered' in r.body.stage_counts));
});

test('cleanup', async () => {
  await query(`DELETE FROM order_items WHERE order_id = ANY($1)`, [fx.orders]);
  await query(`DELETE FROM orders WHERE id = ANY($1)`, [fx.orders]);
  await query(`DELETE FROM students WHERE id = ANY($1)`, [fx.students]);
  await query(`DELETE FROM users WHERE id = ANY($1)`, [fx.users]);
  await query(`DELETE FROM products WHERE id = ANY($1)`, [fx.products]);
});
