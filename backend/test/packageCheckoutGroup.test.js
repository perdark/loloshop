'use strict';
// A retail باقة is ONE order in three pieces, and must be ONE bundle — 2026-09-27.
//
// `configurePackage` wrote three `orders` rows (وشاح · روب · قبعة) and never stamped them with a
// `checkout_group_id`. Everything that asks "which pieces are one order" keys on that column and
// falls back to the row's own id when it is NULL (`counts.bundleKey`), so each piece of a package
// counted as its own set:
//   · /admin/costs — the «باقات التجزئة» row divides income and materials by SETS; August 2026
//     read 38 sets where the real number (student + package) was 14, so income-per-set and
//     material-per-set were understated ~2.7×.
//   · «طلباتي» and the ready notification key the SET on the same column — a package's قبعة
//     (born at التجهيز) could read «جاهز للاستلام» on its own while the وشاح was still in design.
// The rep path (lib/fullSetOrder.js) and the retail طقم path (`configureFullSet`) both create or
// reuse a `checkout_groups` row and stamp every piece; this file pins the same for packages, and
// that migration 114's backfill groups the legacy rows the same way.
require('dotenv').config();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { configurePackage } = require('../controllers/orderController');
const { computePnl } = require('../lib/trueProfit');
const { query, tx } = require('../lib/db');

const TAG = `ZZTEST-pkgcg-${crypto.randomUUID().slice(0, 8)}`;
const MIGRATION = path.join(__dirname, '../../db/migrations/114_retail_package_checkout_groups.sql');
const fx = { users: [], students: [], packages: [], products: [] };
const ctx = {};

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { res.statusCode = code; return res; },
    json(body) { res.body = body; return res; },
  };
  return res;
}
async function call(handler, req) {
  const res = mockRes();
  await handler(req, res);
  return res;
}

const newPhone = () => `079${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

async function insertRetailStudent(name, exec = query) {
  const u = await exec(
    `INSERT INTO users (name, phone, password_hash, role) VALUES ($1, $2, 'x', 'retail') RETURNING id, phone`,
    [`${TAG} ${name}`, newPhone()]
  );
  const s = await exec(
    `INSERT INTO students (user_id, full_name_third, status, wholesaler_id, gender)
     VALUES ($1, $2, 'approved', NULL, 'female') RETURNING id`,
    [u.rows[0].id, `${TAG} ${name}`]
  );
  if (exec === query) { fx.users.push(u.rows[0].id); fx.students.push(s.rows[0].id); }
  return { studentId: s.rows[0].id, userId: u.rows[0].id, phone: u.rows[0].phone, name: `${TAG} ${name}` };
}

async function packagePieces(studentId, exec = query) {
  const { rows } = await exec(
    `SELECT o.id, o.checkout_group_id, p.type::text AS type
       FROM orders o JOIN products p ON p.id = o.product_id
      WHERE o.student_id = $1 AND o.package_id IS NOT NULL AND o.status <> 'cancelled'
      ORDER BY p.type::text`,
    [studentId]
  );
  return rows;
}

test.before(async () => {
  const pkg = await query(
    `INSERT INTO packages (name_ar, role, price, active) VALUES ($1, 'retail', 340000, TRUE) RETURNING id`,
    [`${TAG} باقة VIP`]
  );
  ctx.packageId = pkg.rows[0].id;
  fx.packages.push(ctx.packageId);
  ctx.student = await insertRetailStudent('طالبة باقة');
  ctx.req = { id: ctx.student.userId, role: 'retail' };
});

test.after(async () => {
  const cg = await query(
    `SELECT DISTINCT checkout_group_id AS id FROM orders
      WHERE student_id = ANY($1::uuid[]) AND checkout_group_id IS NOT NULL`,
    [fx.students]
  );
  await query(`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE student_id = ANY($1::uuid[]))`, [fx.students]);
  await query(`DELETE FROM orders WHERE student_id = ANY($1::uuid[])`, [fx.students]);
  if (cg.rows.length) {
    await query(`DELETE FROM checkout_groups WHERE id = ANY($1::uuid[])`, [cg.rows.map((r) => r.id)]);
  }
  await query(`DELETE FROM students WHERE id = ANY($1::uuid[])`, [fx.students]);
  await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [fx.users]);
  await query(`DELETE FROM packages WHERE id = ANY($1::uuid[])`, [fx.packages]);
  await query(`DELETE FROM product_price_roles WHERE product_id = ANY($1::uuid[])`, [fx.products]);
  await query(`DELETE FROM products WHERE id = ANY($1::uuid[])`, [fx.products]);

  const left = await query(`SELECT count(*)::int n FROM students WHERE full_name_third LIKE $1`, [`${TAG}%`]);
  assert.strictEqual(left.rows[0].n, 0, 'fixture rows left behind');
});

// ─────────────────────────── the controller ───────────────────────────

test('configurePackage: all three pieces share ONE checkout group that really exists', async () => {
  const res = await call(configurePackage, { body: { package_id: ctx.packageId }, user: ctx.req });
  assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));

  const pieces = await packagePieces(ctx.student.studentId);
  assert.deepStrictEqual(pieces.map((p) => p.type), ['sash', 'robe', 'cap'].sort());
  const groups = new Set(pieces.map((p) => p.checkout_group_id));
  assert.strictEqual(groups.size, 1, `one package = one group, got ${[...groups].join(', ')}`);
  const [cgId] = groups;
  assert.ok(cgId, 'the group id must not be NULL — NULL is what counted each piece as a set');

  const cg = await query(`SELECT customer_name, phone_primary FROM checkout_groups WHERE id = $1`, [cgId]);
  assert.strictEqual(cg.rows.length, 1, 'the id must be a real checkout_groups row, not a loose uuid');
  assert.strictEqual(cg.rows[0].customer_name, ctx.student.name);
  assert.strictEqual(cg.rows[0].phone_primary, ctx.student.phone);
  ctx.cgId = cgId;
  ctx.orderIds = pieces.map((p) => p.id).sort();
});

test('configurePackage re-submit: same orders, same group, no second group, plate survives', async () => {
  const sash = (await packagePieces(ctx.student.studentId)).find((p) => p.type === 'sash');
  const PLATE = 'http://localhost:4000/uploads/calligraphy/plates/zztest-pkg-plate.png';
  const linked = await query(
    `UPDATE order_items SET plate_image_url = $1 WHERE order_id = $2 AND label_snapshot LIKE 'باقة: %'`,
    [PLATE, sash.id]
  );
  assert.strictEqual(linked.rowCount, 1, 'fixture: the package line should take the plate');

  const res = await call(configurePackage, { body: { package_id: ctx.packageId }, user: ctx.req });
  assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));

  const pieces = await packagePieces(ctx.student.studentId);
  assert.deepStrictEqual(pieces.map((p) => p.id).sort(), ctx.orderIds, 're-submit must update in place');
  assert.deepStrictEqual([...new Set(pieces.map((p) => p.checkout_group_id))], [ctx.cgId]);

  const plate = await query(`SELECT plate_image_url FROM order_items WHERE order_id = $1`, [sash.id]);
  assert.strictEqual(plate.rows[0].plate_image_url, PLATE, 'the DELETE + re-INSERT must not drop the plate');
});

test('configurePackage heals a half-grouped package onto the group it already has', async () => {
  // A legacy piece with no group (or one a single-item cart checkout nulled) rejoins its set.
  await query(
    `UPDATE orders o SET checkout_group_id = NULL FROM products p
      WHERE p.id = o.product_id AND o.student_id = $1 AND p.type = 'robe' AND o.package_id IS NOT NULL`,
    [ctx.student.studentId]
  );
  const res = await call(configurePackage, { body: { package_id: ctx.packageId }, user: ctx.req });
  assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));
  const pieces = await packagePieces(ctx.student.studentId);
  assert.deepStrictEqual([...new Set(pieces.map((p) => p.checkout_group_id))], [ctx.cgId]);
});

test('configurePackage never folds the package into the student\'s OTHER checkout group', async () => {
  // A retail student can also hold an admin custom order / a طقم intake group on a design-less
  // piece. fullSetOrder's "latest group on any design-less order" rule would adopt it; a package
  // must only ever reuse a group its OWN pieces carry.
  const other = await insertRetailStudent('طالبة عندها طلب ثاني');
  const shawl = await query(
    `INSERT INTO products (name_ar, type, base_price, sort, active) VALUES ($1, 'shawl', 20000, 999, TRUE) RETURNING id`,
    [`${TAG} شال`]
  );
  fx.products.push(shawl.rows[0].id);
  const foreign = await query(
    `INSERT INTO checkout_groups (customer_name, phone_primary) VALUES ($1, $2) RETURNING id`,
    [other.name, other.phone]
  );
  await query(
    `INSERT INTO orders (student_id, product_id, price, status, checkout_group_id)
     VALUES ($1, $2, 20000, 'pressing', $3)`,
    [other.studentId, shawl.rows[0].id, foreign.rows[0].id]
  );

  const res = await call(configurePackage, {
    body: { package_id: ctx.packageId }, user: { id: other.userId, role: 'retail' },
  });
  assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));
  const groups = new Set((await packagePieces(other.studentId)).map((p) => p.checkout_group_id));
  assert.strictEqual(groups.size, 1);
  assert.notStrictEqual([...groups][0], foreign.rows[0].id, 'the package adopted an unrelated order\'s group');
  assert.ok([...groups][0]);
});

// ─────────────────────────── /admin/costs ───────────────────────────

test('trueProfit counts a package as ONE set, and still as three pieces', async () => {
  // Backdate the fixture into FIRST_MONTH so the delta is ours alone — nothing else in the suite
  // writes orders into a past month. `per_product` is where the «باقات التجزئة» row divides by sets.
  const MONTH = '2026-06';
  const pkgRow = (r) => r.per_product.find((p) => p.product_id === 'package') || { pieces: 0 };
  const before = await computePnl({ from: MONTH, to: MONTH });

  await query(
    `UPDATE orders SET created_at = '2026-06-15T12:00:00+03:00' WHERE id = ANY($1::uuid[])`,
    [ctx.orderIds]
  );
  const after = await computePnl({ from: MONTH, to: MONTH });

  assert.strictEqual(pkgRow(after).pieces - pkgRow(before).pieces, 1, 'one package bought = one set');
  assert.strictEqual(after.months[0].income.pieces - before.months[0].income.pieces, 3, 'pieces stay pieces');
});

// ─────────────────────────── migration 114 ───────────────────────────

test('migration 114 groups legacy package pieces by student + package + time, logs a batch, is re-runnable, and undoes', async () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  await tx(async (client) => {
    const exec = (text, params) => client.query(text, params);
    const pkg = await exec(`INSERT INTO packages (name_ar, role, price, active) VALUES ($1,'retail',340000,TRUE) RETURNING id`, [`${TAG} legacy`]);
    const P = pkg.rows[0].id;
    const prod = await exec(
      `SELECT DISTINCT ON (type) type::text, id FROM products
        WHERE type IN ('sash','robe','cap') AND active ORDER BY type, featured DESC, sort, created_at`
    );
    const byType = Object.fromEntries(prod.rows.map((r) => [r.type, r.id]));
    const T = '2026-07-30T09:03:51+03:00';
    const legacy = async (studentId, type, at, extra = {}) => {
      const r = await exec(
        `INSERT INTO orders (student_id, product_id, package_id, price, status, created_at, wholesaler_approval)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [studentId, byType[type], P, type === 'sash' ? 340000 : 0, extra.status || 'pressing', at, extra.approval || null]
      );
      return r.rows[0].id;
    };

    // A: the normal legacy shape — three pieces written in one transaction.
    const A = await insertRetailStudent('legacy A', exec);
    const aIds = [await legacy(A.studentId, 'sash', T), await legacy(A.studentId, 'robe', T), await legacy(A.studentId, 'cap', T)];
    // B: two islands far apart in time are two orders, not one.
    const B = await insertRetailStudent('legacy B', exec);
    const b1 = await legacy(B.studentId, 'sash', T);
    const b2 = await legacy(B.studentId, 'robe', '2026-08-20T21:17:52+03:00');
    // C: never touched — a cancelled piece and a rep-approved piece.
    const C = await insertRetailStudent('legacy C', exec);
    const cCancelled = await legacy(C.studentId, 'sash', T, { status: 'cancelled' });
    const cRep = await legacy(C.studentId, 'robe', T, { approval: 'approved' });

    await client.query(sql);

    const cgOf = async (ids) => (await exec(
      `SELECT id, checkout_group_id FROM orders WHERE id = ANY($1::uuid[])`, [ids]
    )).rows;
    const aRows = await cgOf(aIds);
    const aGroups = new Set(aRows.map((r) => r.checkout_group_id));
    assert.strictEqual(aGroups.size, 1, 'A: one package = one group');
    const [aCg] = aGroups;
    assert.ok(aCg);
    const aGroup = await exec(`SELECT customer_name, phone_primary, created_at FROM checkout_groups WHERE id = $1`, [aCg]);
    assert.strictEqual(aGroup.rows[0].customer_name, A.name);
    assert.strictEqual(aGroup.rows[0].phone_primary, A.phone);
    assert.strictEqual(new Date(aGroup.rows[0].created_at).toISOString(), new Date(T).toISOString(),
      'the group is dated to the order, so «latest group» ordering stays true');

    const bRows = await cgOf([b1, b2]);
    assert.ok(bRows.every((r) => r.checkout_group_id), 'B: both islands grouped');
    assert.notStrictEqual(bRows[0].checkout_group_id, bRows[1].checkout_group_id, 'B: two islands, two groups');

    const cRows = await cgOf([cCancelled, cRep]);
    assert.ok(cRows.every((r) => r.checkout_group_id === null), 'C: cancelled and rep rows are not ours');

    const log = await exec(
      `SELECT batch_id, order_id, checkout_group_id FROM retail_package_group_backfill_log
        WHERE order_id = ANY($1::uuid[])`,
      [[...aIds, b1, b2, cCancelled, cRep]]
    );
    assert.strictEqual(log.rows.length, 5, 'every order the run grouped is logged, and only those');
    const batches = new Set(log.rows.map((r) => r.batch_id));
    assert.strictEqual(batches.size, 1, 'one run = one batch_id');
    const [batch] = batches;

    // Re-running changes nothing: every candidate now has a group.
    const logBefore = (await exec(`SELECT count(*)::int n FROM retail_package_group_backfill_log`)).rows[0].n;
    await client.query(sql);
    const logAfter = (await exec(`SELECT count(*)::int n FROM retail_package_group_backfill_log`)).rows[0].n;
    assert.strictEqual(logAfter, logBefore, 'a second run must be a no-op');

    // The undo printed in the migration header, keyed on the batch.
    await exec(
      `UPDATE orders o SET checkout_group_id = NULL
         FROM retail_package_group_backfill_log l
        WHERE l.batch_id = $1 AND o.id = l.order_id AND o.checkout_group_id = l.checkout_group_id`,
      [batch]
    );
    await exec(
      `DELETE FROM checkout_groups cg USING retail_package_group_backfill_log l
        WHERE l.batch_id = $1 AND cg.id = l.checkout_group_id
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.checkout_group_id = cg.id)`,
      [batch]
    );
    const undone = await cgOf([...aIds, b1, b2]);
    assert.ok(undone.every((r) => r.checkout_group_id === null), 'undo restores NULL');
    const gone = await exec(`SELECT count(*)::int n FROM checkout_groups WHERE id = $1`, [aCg]);
    assert.strictEqual(gone.rows[0].n, 0, 'undo removes the groups the run created');

    throw Object.assign(new Error('rollback'), { rollback: true });
  }).catch((e) => { if (!e.rollback) throw e; });
});
