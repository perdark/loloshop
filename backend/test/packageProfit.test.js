// «الربح لكل بكج» — owner decision 2026-09-27, migration 115, lib/packageProfit.js.
//
// Profit is no longer income minus the estimated cost model. It is the number of packages the
// shop sold × a fixed net per package the admin sets on /admin/costs:
//   retail «المفرد» 12,000 · rep «عادي» full set 5,000 · rep «ملكي» full set 7,000
//   rep orders that are NOT a full set → 0, but COUNTED so they never vanish.
//
// Every order fixture here lives inside a transaction that is ROLLED BACK. `node --test` runs
// files in parallel and adminNumbers.test.js compares two live COUNT queries — a committed row
// that appears between them fails it by one (HANDOFF). Uncommitted rows are invisible to it.
require('dotenv').config();

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('fs');
const path = require('path');
const { query, tx } = require('../lib/db');
const pp = require('../lib/packageProfit');
const costs = require('../controllers/costController');
const { METRICS } = require('../lib/adminMetrics');
const { build: buildSuggestions } = require('../lib/adminSuggestions');

const MIGRATION = path.join(__dirname, '../../db/migrations/115_package_profit.sql');
const SCHEMA = path.join(__dirname, '../../db/schema.sql');
const TAG = `ZZTEST-pkg-${crypto.randomUUID().slice(0, 8)}`;

function mockRes() {
  const res = {
    statusCode: 200, body: null,
    status(c) { res.statusCode = c; return res; },
    json(b) { res.body = b; return res; },
  };
  return res;
}
const call = async (handler, req) => { const res = mockRes(); await handler(req, res); return res; };

/** Run `fn(client)` in a transaction that is always rolled back. */
async function rolledBack(fn) {
  const ROLLBACK = Symbol('rollback');
  await tx(async (client) => {
    await fn(client);
    throw ROLLBACK;
  }).catch((e) => { if (e !== ROLLBACK) throw e; });
}

// ── fixture helpers (all take the transaction client) ───────────────────────

let seq = 0;
const phone = () => `077${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}`;

async function mkUser(c, role) {
  const r = await c.query(
    `INSERT INTO users (name, phone, password_hash, role, deleted_at) VALUES ($1,$2,'x',$3,NOW()) RETURNING id`,
    [`${TAG}-${role}-${++seq}`, phone(), role]
  );
  return r.rows[0].id;
}

async function mkRep(c) {
  const u = await mkUser(c, 'wholesaler');
  const w = await c.query(
    `INSERT INTO wholesalers (user_id, university_name, referral_code) VALUES ($1,$2,$3) RETURNING id`,
    [u, `${TAG}-uni`, `${TAG}-${++seq}`.slice(0, 30)]
  );
  return w.rows[0].id;
}

async function mkStudent(c, wholesalerId = null) {
  const u = await mkUser(c, 'retail');
  const s = await c.query(
    `INSERT INTO students (user_id, wholesaler_id, full_name_third, status) VALUES ($1,$2,$3,'approved') RETURNING id`,
    [u, wholesalerId, `${TAG}-student-${++seq}`]
  );
  return s.rows[0].id;
}

/**
 * One order row. A FRESH product every time: `uq_orders_student_product_nodesign` is unique on
 * (student, product) for live orders with no design, which is not the thing under test.
 */
async function mkPiece(c, { student, type, approval = null, status = 'pressing', group = null, at, items = [] }) {
  const p = await c.query(
    `INSERT INTO products (name_ar, type, base_price, active) VALUES ($1,$2,1000,TRUE) RETURNING id`,
    [`${TAG}-${type}-${++seq}`, type]
  );
  const o = await c.query(
    `INSERT INTO orders (student_id, product_id, price, status, wholesaler_approval, checkout_group_id, created_at)
     VALUES ($1,$2,1000,$3,$4,$5,$6) RETURNING id`,
    [student, p.rows[0].id, status, approval, group, at]
  );
  for (const [label, text] of items) {
    await c.query(
      `INSERT INTO order_items (order_id, label_snapshot, customer_text) VALUES ($1,$2,$3)`,
      [o.rows[0].id, label, text]
    );
  }
  return o.rows[0].id;
}

/** A rep «طقم كامل» exactly as lib/fullSetOrder.js writes it: the set lives on the sash row. */
async function mkRepFullSet(c, { student, kind, approval = 'approved', status = 'pressing', sashAt, restAt = sashAt, label = 'طقم كامل' }) {
  const group = crypto.randomUUID();
  await mkPiece(c, {
    student, type: 'sash', approval, status, group, at: sashAt,
    items: [[label, null], ['نوع الوشاح', kind], ['لون التطريز', 'ذهبي']],
  });
  await mkPiece(c, { student, type: 'robe', approval, status, group, at: restAt, items: [['كسرة الكتف', 'لا']] });
  await mkPiece(c, { student, type: 'cap', approval, status, group, at: restAt, items: [['نوع القبعة', kind]] });
  return group;
}

const JULY = '2026-07-15 12:00:00+03';
const AUGUST = '2026-08-12 12:00:00+03';

const monthRow = (r, m) => r.months.find((x) => x.month === m);
const delta = (after, before) => Object.fromEntries(
  Object.keys(after.counts).map((k) => [k, after.counts[k] - before.counts[k]])
);

// ── The unit definitions ────────────────────────────────────────────────────

test('retail: a billable sash row is one package; a robe alone or a cancelled sash is none', async () => {
  await rolledBack(async (c) => {
    const before = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    const s = await mkStudent(c);
    await mkPiece(c, { student: s, type: 'sash', at: JULY });
    await mkPiece(c, { student: s, type: 'robe', at: JULY });
    await mkPiece(c, { student: s, type: 'sash', status: 'cancelled', at: JULY });
    const s2 = await mkStudent(c); // robe only — no sash row, no package
    await mkPiece(c, { student: s2, type: 'robe', at: JULY });

    const after = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    assert.deepEqual(delta(after, before), { retail: 1, rep_normal: 0, rep_royal: 0, rep_partial: 0 });
  });
});

test('rep «عادي» and «ملكي» full sets each count once — and never ALSO as partial', async () => {
  await rolledBack(async (c) => {
    const before = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    const w = await mkRep(c);
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'عادي', sashAt: JULY });
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'ملكي', sashAt: JULY });
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'ملكي', sashAt: JULY });

    const after = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    assert.deepEqual(delta(after, before), { retail: 0, rep_normal: 1, rep_royal: 2, rep_partial: 0 });
  });
});

test('the June-2026 legacy label «طقم: طقم التخرج» is a full set too', async () => {
  // Measured on the prod restore: 4 approved rep sets from 2026-06-25..28 carry this label
  // instead of «طقم كامل» (robe + cap + sash, set price on the sash). Counting them as partial
  // would print four real full sets at zero profit.
  await rolledBack(async (c) => {
    const before = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    const w = await mkRep(c);
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'ملكي', sashAt: JULY, label: 'طقم: طقم التخرج' });
    const after = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    assert.deepEqual(delta(after, before), { retail: 0, rep_normal: 0, rep_royal: 1, rep_partial: 0 });
  });
});

test('rep orders that are not a full set are counted as partial, one per bundle, at zero profit', async () => {
  await rolledBack(async (c) => {
    const before = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    const w = await mkRep(c);
    // a sash bought as a single piece («قطعة: وشاح ملكي») — has a نوع الوشاح but is no set
    const s1 = await mkStudent(c, w);
    await mkPiece(c, {
      student: s1, type: 'sash', approval: 'approved', group: crypto.randomUUID(), at: JULY,
      items: [['قطعة: وشاح ملكي', null], ['نوع الوشاح', 'ملكي']],
    });
    // robe + cap with no sash at all — ONE bundle, so ONE partial, not two
    const s2 = await mkStudent(c, w);
    const g = crypto.randomUUID();
    await mkPiece(c, { student: s2, type: 'robe', approval: 'approved', group: g, at: JULY });
    await mkPiece(c, { student: s2, type: 'cap', approval: 'approved', group: g, at: JULY });

    const after = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    assert.deepEqual(delta(after, before), { retail: 0, rep_normal: 0, rep_royal: 0, rep_partial: 2 });
    assert.equal(after.total, before.total, 'a partial rep order adds nothing to the profit');
  });
});

test('pending, rejected and cancelled rep sets are excluded entirely', async () => {
  await rolledBack(async (c) => {
    const before = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    const w = await mkRep(c);
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'ملكي', approval: 'pending', sashAt: JULY });
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'عادي', approval: 'rejected', sashAt: JULY });
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'ملكي', status: 'cancelled', sashAt: JULY });
    // a retail-linked-looking row on a REP student with no approval yet is not billable either
    await mkPiece(c, { student: await mkStudent(c, w), type: 'sash', approval: null, at: JULY });

    const after = monthRow(await pp.computePackageProfit({ from: '2026-07', to: '2026-07', db: c }), '2026-07');
    assert.deepEqual(delta(after, before), { retail: 0, rep_normal: 0, rep_royal: 0, rep_partial: 0 });
  });
});

test('a full set whose robe and cap land next month is not a partial in that month', async () => {
  // Real shape on the prod restore: 3 sets have the sash in July and robe/cap in August.
  // Counting bundles per month would turn each into a July set AND an August partial.
  await rolledBack(async (c) => {
    const before = await pp.computePackageProfit({ from: '2026-07', to: '2026-08', db: c });
    const w = await mkRep(c);
    await mkRepFullSet(c, { student: await mkStudent(c, w), kind: 'ملكي', sashAt: JULY, restAt: AUGUST });
    const after = await pp.computePackageProfit({ from: '2026-07', to: '2026-08', db: c });
    assert.deepEqual(delta(monthRow(after, '2026-07'), monthRow(before, '2026-07')),
      { retail: 0, rep_normal: 0, rep_royal: 1, rep_partial: 0 }, 'dated by its sash row');
    assert.deepEqual(delta(monthRow(after, '2026-08'), monthRow(before, '2026-08')),
      { retail: 0, rep_normal: 0, rep_royal: 0, rep_partial: 0 }, 'and nothing leaks into August');
  });
});

// ── The arithmetic ──────────────────────────────────────────────────────────

test('profit = Σ count × net per package; the months sum to the total', async () => {
  await rolledBack(async (c) => {
    // Rates are read through the same client, so an edit inside this transaction is honoured.
    await c.query(
      `INSERT INTO site_settings (key, value) VALUES ('package_profit', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ retail: 11000, rep_normal: 3000, rep_royal: 9000 })]
    );
    const r = await pp.computePackageProfit({ from: '2026-06', to: '2026-09', db: c });
    assert.deepEqual(r.rates, { retail: 11000, rep_normal: 3000, rep_royal: 9000 });
    for (const m of [...r.months, r.total]) {
      assert.equal(m.profit.retail, m.counts.retail * 11000, `${m.month} retail`);
      assert.equal(m.profit.rep_normal, m.counts.rep_normal * 3000, `${m.month} عادي`);
      assert.equal(m.profit.rep_royal, m.counts.rep_royal * 9000, `${m.month} ملكي`);
      assert.equal(m.total, m.profit.retail + m.profit.rep_normal + m.profit.rep_royal, `${m.month} total`);
    }
    for (const k of Object.keys(r.total.counts)) {
      assert.equal(r.total.counts[k], r.months.reduce((a, m) => a + m.counts[k], 0), `Σ months ${k}`);
    }
    assert.equal(r.total.total, r.months.reduce((a, m) => a + m.total, 0));
  });
});

test('a missing or broken setting falls back to the owner defaults, key by key', async () => {
  await rolledBack(async (c) => {
    await c.query(`DELETE FROM site_settings WHERE key = 'package_profit'`);
    assert.deepEqual(await pp.loadRates(c), { retail: 12000, rep_normal: 5000, rep_royal: 7000 });
    await c.query(
      `INSERT INTO site_settings (key, value) VALUES ('package_profit', $1)`,
      [JSON.stringify({ retail: 9000, rep_normal: -1, rep_royal: 'x' })]
    );
    assert.deepEqual(await pp.loadRates(c), { retail: 9000, rep_normal: 5000, rep_royal: 7000 });
  });
});

// ── The setting: validation + persistence ───────────────────────────────────

test('saving the nets refuses negative, non-integer, non-numeric and missing values', async () => {
  const user = { id: (await query(`SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1`)).rows[0].id, role: 'admin' };
  const good = { retail: 12000, rep_normal: 5000, rep_royal: 7000 };
  const bad = [
    { ...good, retail: -1 },
    { ...good, rep_normal: 5000.5 },
    { ...good, rep_royal: 'abc' },
    { ...good, rep_royal: null },
    { ...good, retail: true },
    { ...good, retail: '' },
    { ...good, retail: Number.MAX_SAFE_INTEGER + 2 },
    { retail: 12000, rep_normal: 5000 },           // missing key
    {},
  ];
  const before = await query(`SELECT value FROM site_settings WHERE key = 'package_profit'`);
  for (const body of bad) {
    const res = await call(costs.updatePackageProfit, { body, user });
    assert.equal(res.statusCode, 400, `refused: ${JSON.stringify(body)}`);
    assert.equal(res.body.code, 'ERR_VALIDATION');
    assert.ok(/[؀-ۿ]/.test(res.body.error), 'the error is Arabic');
  }
  const after = await query(`SELECT value FROM site_settings WHERE key = 'package_profit'`);
  assert.deepEqual(after.rows, before.rows, 'a refused save writes nothing');
});

test('a valid save persists and the report uses it at once', async () => {
  const user = { id: (await query(`SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1`)).rows[0].id, role: 'admin' };
  const original = (await query(`SELECT value FROM site_settings WHERE key = 'package_profit'`)).rows[0]?.value;
  try {
    const res = await call(costs.updatePackageProfit, { body: { retail: '13000', rep_normal: 0, rep_royal: 8000 }, user });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.rates, { retail: 13000, rep_normal: 0, rep_royal: 8000 });
    assert.deepEqual(await pp.loadRates(), { retail: 13000, rep_normal: 0, rep_royal: 8000 });
    const report = await call(costs.pnl, { query: { from: '2026-08', to: '2026-08' }, user });
    assert.deepEqual(report.body.rates, { retail: 13000, rep_normal: 0, rep_royal: 8000 });
  } finally {
    if (original) {
      await query(`UPDATE site_settings SET value = $1 WHERE key = 'package_profit'`, [JSON.stringify(original)]);
    } else {
      await query(`DELETE FROM site_settings WHERE key = 'package_profit'`);
    }
  }
});

// ── The seed ────────────────────────────────────────────────────────────────

test('re-running migration 115 never overwrites a value the admin edited', async () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  await rolledBack(async (c) => {
    await c.query(
      `INSERT INTO site_settings (key, value) VALUES ('package_profit', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify({ retail: 1, rep_normal: 2, rep_royal: 3 })]
    );
    await c.query(sql); // what every deploy does via schema.sql
    const kept = await c.query(`SELECT value FROM site_settings WHERE key = 'package_profit'`);
    assert.deepEqual(kept.rows[0].value, { retail: 1, rep_normal: 2, rep_royal: 3 });

    await c.query(`DELETE FROM site_settings WHERE key = 'package_profit'`);
    await c.query(sql);
    const seeded = await c.query(`SELECT value FROM site_settings WHERE key = 'package_profit'`);
    assert.deepEqual(seeded.rows[0].value, { retail: 12000, rep_normal: 5000, rep_royal: 7000 });
  });
});

test('schema.sql carries the same seed, OUTSIDE the cost-model block that returns early on prod', () => {
  // The 113 block starts with `IF EXISTS (… 'cost_model_seeded') THEN RETURN` — prod already has
  // that marker, so a seed placed inside it would never run on the deploy that ships this.
  const schema = fs.readFileSync(SCHEMA, 'utf8');
  const seed = schema.indexOf(`VALUES ('package_profit'`);
  assert.ok(seed > 0, 'schema.sql seeds package_profit');
  assert.match(schema.slice(seed, seed + 200), /ON CONFLICT \(key\) DO NOTHING/);
  const marker = schema.indexOf(`'cost_model_seeded') THEN`);
  const blockEnd = schema.indexOf('END $$;', marker);
  assert.ok(marker > 0 && blockEnd > marker);
  assert.ok(seed > blockEnd, 'the seed sits after the guarded block, not inside it');
});

// ── The consumers ───────────────────────────────────────────────────────────

test('GET /admin/costs/pnl returns the package breakdown and 400s a bad month', async () => {
  const ok = await call(costs.pnl, { query: { from: '2026-08', to: '2026-08' } });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(Object.keys(ok.body.total.counts).sort(), ['rep_normal', 'rep_partial', 'rep_royal', 'retail']);
  assert.equal(ok.body.months.length, 1);
  assert.equal(ok.body.months[0].month, '2026-08');
  const bad = await call(costs.pnl, { query: { from: '2026-13', to: '2026-08' } });
  assert.equal(bad.statusCode, 400);
});

test('the console metric answers with the package numbers and calls nothing per-product «صافي»', async () => {
  const out = await METRICS.true_profit.run({ days: 90 });
  const r = await pp.computePackageProfit({ from: out.range.from, to: out.range.to });
  const text = out.facts.join('\n');
  const fmt = (n) => Number(n).toLocaleString('en-US');
  assert.ok(text.includes(fmt(r.total.total)), 'the total profit is stated');
  assert.ok(text.includes(`${r.total.counts.retail} `), 'the retail count is stated');
  assert.ok(text.includes(fmt(r.rates.retail)), 'the retail net is stated');
  if (r.total.counts.rep_partial > 0) {
    assert.ok(out.facts.some((f) => f.includes('ناقصة') && f.includes(String(r.total.counts.rep_partial))));
  }
  assert.ok(!/التقريبي/.test(text), 'profit is no longer «تقريبي»');
  for (const f of out.facts.filter((x) => /منتج|هامش|مواد/.test(x))) {
    assert.ok(!f.includes('صافي'), `a material-estimate line must not be called صافي: ${f}`);
  }
});

test('the suggestion feed no longer raises month_losing or costs_unconfirmed', async () => {
  const { suggestions } = await buildSuggestions();
  const ids = suggestions.map((s) => s.id);
  assert.ok(!ids.includes('month_losing'));
  assert.ok(!ids.includes('costs_unconfirmed'));
});
