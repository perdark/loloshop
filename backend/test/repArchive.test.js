'use strict';
// «أرشفة الممثل» (migration 119, lib/repArchive.js). Owner, 2026-12-14: «ارشف … لاتمسح».
// An archived rep is hidden and locked out, and NOTHING of theirs is deleted: students stay
// linked, orders and their profit stay, so «ربح الممثلين» keeps the rep's history.
// Bundles still waiting for the rep's own approval must not be stranded: archiving refuses
// until the admin picks «وافق عليها كلها» or «اتركها للإدارة».
require('dotenv').config();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { query } = require('../lib/db');
const admin = require('../controllers/adminController');
const staff = require('../controllers/staffController');
const join = require('../controllers/joinController');
const auth = require('../controllers/authController');
const { sessionValid } = require('../middleware/auth');
const memoCache = require('../lib/memoCache');

const TAG = `ZZTEST-arch-${crypto.randomUUID().slice(0, 8)}`;
const fx = { users: [], students: [], wholesalers: [], orders: [], products: [] };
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
  await handler({ query: {}, params: {}, body: {}, headers: {}, ...req }, res);
  return res;
}
const phone = () => `077${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}`;

async function makeOrder({ approval, status = 'design_complete', group = crypto.randomUUID(), profit = 5000 }) {
  const p = await query(
    `INSERT INTO products (name_ar, type, base_price, active) VALUES ($1,'sash',1000,TRUE) RETURNING id`,
    [`${TAG}-p${fx.products.length}`]
  );
  fx.products.push(p.rows[0].id);
  const o = await query(
    `INSERT INTO orders (student_id, product_id, price, cost, status, wholesaler_approval, checkout_group_id)
     VALUES ($1,$2,50000,$3,$4,$5,$6) RETURNING id`,
    [ctx.studentId, p.rows[0].id, 50000 - profit, status, approval, group]
  );
  fx.orders.push(o.rows[0].id);
  return { id: o.rows[0].id, group };
}

test('setup', async () => {
  // Born deleted_at-stamped like repApprovalAdvanceGate.test.js, so pushBroadcast.test.js's live
  // audience count is unaffected. login() looks up by phone and never reads deleted_at, so the
  // archive check is still reached; sessionValid is unit-tested below.
  ctx.password = 'Archive-Test-123';
  ctx.repPhone = phone();
  const hash = await bcrypt.hash(ctx.password, 4);
  const repUser = await query(
    `INSERT INTO users (name, phone, password_hash, role, deleted_at)
     VALUES ($1,$2,$3,'wholesaler',NOW()) RETURNING id, token_version`,
    [`${TAG}-rep`, ctx.repPhone, hash]
  );
  ctx.repUserId = repUser.rows[0].id;
  ctx.tokenVersion = repUser.rows[0].token_version;
  fx.users.push(ctx.repUserId);
  ctx.code = `${TAG}`.slice(0, 20);
  const w = await query(
    `INSERT INTO wholesalers (user_id, university_name, department, referral_code, approved_by_admin)
     VALUES ($1,$2,'dept',$3,TRUE) RETURNING id`,
    [ctx.repUserId, `${TAG}-uni`, ctx.code]
  );
  ctx.wholesalerId = w.rows[0].id;
  fx.wholesalers.push(ctx.wholesalerId);

  const adminUser = await query(
    `INSERT INTO users (name, phone, password_hash, role, deleted_at)
     VALUES ($1,$2,'x','admin',NOW()) RETURNING id`,
    [`${TAG}-admin`, phone()]
  );
  ctx.admin = { id: adminUser.rows[0].id, role: 'admin' };
  fx.users.push(ctx.admin.id);

  const stuUser = await query(
    `INSERT INTO users (name, phone, password_hash, role, deleted_at)
     VALUES ($1,$2,'x','retail',NOW()) RETURNING id`,
    [`${TAG}-student`, phone()]
  );
  ctx.studentUserId = stuUser.rows[0].id;
  fx.users.push(ctx.studentUserId);
  const s = await query(
    `INSERT INTO students (user_id, wholesaler_id, full_name_third, status)
     VALUES ($1,$2,$3,'approved') RETURNING id`,
    [ctx.studentUserId, ctx.wholesalerId, `${TAG}-student`]
  );
  ctx.studentId = s.rows[0].id;
  fx.students.push(ctx.studentId);

  ctx.delivered = await makeOrder({ approval: 'approved', status: 'delivered', profit: 7000 });
  ctx.pendingA = await makeOrder({ approval: 'pending' });
  ctx.pendingB = await makeOrder({ approval: 'pending' });
});

test('archive-preview lists the bundles waiting for the rep', async () => {
  const r = await call(admin.wholesalerArchivePreview, { params: { id: ctx.wholesalerId }, user: ctx.admin });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.data.pending_bundles.length, 2);
  assert.equal(r.body.data.delivered_orders, 1);
  assert.equal(r.body.data.students, 1);
  assert.equal(r.body.data.archived_at, null);
});

test('archive REFUSES while bundles wait for the rep and no choice was made', async () => {
  const r = await call(admin.archiveWholesaler, { params: { id: ctx.wholesalerId }, user: ctx.admin });
  assert.equal(r.statusCode, 409);
  assert.equal(r.body.code, 'ERR_REP_HAS_PENDING');
  assert.equal(r.body.data.pending_bundles.length, 2);
  const w = await query(`SELECT archived_at FROM wholesalers WHERE id = $1`, [ctx.wholesalerId]);
  assert.equal(w.rows[0].archived_at, null, 'nothing changed');
});

test('archive refuses an unknown choice', async () => {
  await assert.rejects(
    call(admin.archiveWholesaler, { params: { id: ctx.wholesalerId }, body: { pending: 'delete_them' }, user: ctx.admin }),
    (e) => e.status === 400
  );
});

test('approve_all approves every waiting bundle, then archives', async () => {
  const before = await query(`SELECT COUNT(*)::int AS n FROM orders WHERE student_id = $1`, [ctx.studentId]);
  const r = await call(admin.archiveWholesaler, {
    params: { id: ctx.wholesalerId }, body: { pending: 'approve_all' }, user: ctx.admin,
  });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.data.approved, 2);
  assert.ok(r.body.data.archived_at);

  const o = await query(`SELECT wholesaler_approval::text AS a FROM orders WHERE id = ANY($1)`,
    [[ctx.pendingA.id, ctx.pendingB.id]]);
  assert.deepEqual(o.rows.map((x) => x.a), ['approved', 'approved']);

  // Nothing deleted: the student is still linked, every order is still there with its profit.
  const after = await query(`SELECT COUNT(*)::int AS n FROM orders WHERE student_id = $1`, [ctx.studentId]);
  assert.equal(after.rows[0].n, before.rows[0].n);
  const st = await query(`SELECT wholesaler_id FROM students WHERE id = $1`, [ctx.studentId]);
  assert.equal(st.rows[0].wholesaler_id, ctx.wholesalerId);
  const u = await query(`SELECT token_version FROM users WHERE id = $1`, [ctx.repUserId]);
  assert.equal(u.rows[0].token_version, ctx.tokenVersion + 1, 'every issued token dies');
  const a = await query(`SELECT 1 FROM audit_log WHERE action = 'archive_wholesaler' AND entity_id = $1`, [ctx.wholesalerId]);
  assert.equal(a.rows.length, 1);
});

test('archiving again is a no-op', async () => {
  const r = await call(admin.archiveWholesaler, { params: { id: ctx.wholesalerId }, user: ctx.admin });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.data.already, true);
});

test('an archived rep is hidden from the lists and the join pages, but kept in the archived list', async () => {
  memoCache.del('join:');
  const list = await call(admin.listWholesalers, { user: ctx.admin });
  assert.ok(!list.body.data.some((w) => w.id === ctx.wholesalerId));
  const archived = await call(admin.listWholesalers, { query: { archived: '1' }, user: ctx.admin });
  const row = archived.body.data.find((w) => w.id === ctx.wholesalerId);
  assert.ok(row, 'listed under المؤرشفون');
  assert.ok(row.archived_at);
  assert.equal(Number(row.earned_commission), 7000 + 5000 + 5000, 'profit history intact');

  const st = await call(staff.listWholesalers, { user: { ...ctx.admin, role: 'admin' } });
  assert.ok(!(st.body.data || []).some((w) => w.id === ctx.wholesalerId));

  const reps = await call(join.getRepresentatives, {});
  assert.ok(!reps.body.representatives.some((x) => x.referral_code === ctx.code));
  const ref = await call(join.getReferral, { params: { code: ctx.code } });
  assert.equal(ref.statusCode, 404, 'the referral link stops resolving');
});

test('an archived rep cannot sign in, and their session is invalid', async () => {
  const r = await call(auth.login, { body: { phone: ctx.repPhone, password: ctx.password } });
  assert.equal(r.statusCode, 403);
  assert.equal(r.body.code, 'ERR_ACCOUNT_ARCHIVED');
  // A wrong password still says «بيانات خاطئة» — the archive is never disclosed to a stranger.
  const wrong = await call(auth.login, { body: { phone: ctx.repPhone, password: 'nope-nope-nope' } });
  assert.equal(wrong.statusCode, 401);

  const user = { deleted_at: null, token_version: 3, rep_archived_at: new Date() };
  assert.equal(sessionValid({ ver: 3 }, user), false);
  assert.equal(sessionValid({ ver: 3 }, { ...user, rep_archived_at: null }), true);
});

test('restore brings the rep back', async () => {
  const r = await call(admin.restoreWholesaler, { params: { id: ctx.wholesalerId }, user: ctx.admin });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.data.archived_at, null);
  const list = await call(admin.listWholesalers, { user: ctx.admin });
  assert.ok(list.body.data.some((w) => w.id === ctx.wholesalerId));
  const ref = await call(join.getReferral, { params: { code: ctx.code } });
  assert.equal(ref.statusCode, 200);
  const login = await call(auth.login, { body: { phone: ctx.repPhone, password: ctx.password } });
  assert.notEqual(login.body?.code, 'ERR_ACCOUNT_ARCHIVED');
});

test('leave_for_admin archives and leaves the bundle pending for the admin', async () => {
  const p = await makeOrder({ approval: 'pending' });
  const r = await call(admin.archiveWholesaler, {
    params: { id: ctx.wholesalerId }, body: { pending: 'leave_for_admin' }, user: ctx.admin,
  });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.data.approved, 0);
  const o = await query(`SELECT wholesaler_approval::text AS a FROM orders WHERE id = $1`, [p.id]);
  assert.equal(o.rows[0].a, 'pending');
  // The admin's own approve button (no ownership check) still works on it.
  const ok = await call(admin.approveOrderAdmin, { params: { checkoutGroupId: p.group }, user: ctx.admin });
  assert.equal(ok.statusCode, 200);
});

test('cleanup', async () => {
  memoCache.del('join:');
  await query(`DELETE FROM notifications WHERE user_id = ANY($1)`, [fx.users]);
  await query(`DELETE FROM audit_log WHERE entity_id = ANY($1) OR entity_id = ANY($2)`, [fx.orders, fx.wholesalers]);
  await query(`DELETE FROM order_items WHERE order_id = ANY($1)`, [fx.orders]);
  await query(`DELETE FROM orders WHERE id = ANY($1)`, [fx.orders]);
  await query(`DELETE FROM students WHERE id = ANY($1)`, [fx.students]);
  await query(`DELETE FROM wholesalers WHERE id = ANY($1)`, [fx.wholesalers]);
  await query(`DELETE FROM users WHERE id = ANY($1)`, [fx.users]);
  await query(`DELETE FROM products WHERE id = ANY($1)`, [fx.products]);
});
