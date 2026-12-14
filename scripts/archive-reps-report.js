// archive-reps-report.js — READ-ONLY report for archiving 19 LoloShop representatives (ممثلين),
// plus a before/after speed baseline. It changes NOTHING: every database connection it opens is
// forced read-only (default_transaction_read_only=on), so even a bug here cannot write.
// Files are only stat()ed (size read), never opened for writing, moved or deleted.
//
// Run on the server, from the backend folder (it reuses the app's own code to time the screens):
//   scp scripts/archive-reps-report.js revo:/tmp/archive-reps-report.js   (from the repo root)
//   ssh revo 'cd /var/www/loloshop/backend && NODE_PATH=$PWD/node_modules node /tmp/archive-reps-report.js before'
// After the cleanup, run the same thing with "after", then compare the two saved files:
//   ssh revo 'cd /var/www/loloshop/backend && NODE_PATH=$PWD/node_modules node /tmp/archive-reps-report.js after'
//   ssh revo 'node /tmp/archive-reps-report.js compare /tmp/archive-reps-before.json /tmp/archive-reps-after.json'
// Each run prints a readable report and saves /tmp/archive-reps-<label>.json.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------------------------------------------------------------- compare mode (no DB)
if (process.argv[2] === 'compare') {
  const [a, b] = [process.argv[3], process.argv[4]].map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  const pct = (x, y) => (x ? (((y - x) / x) * 100).toFixed(0) + '%' : '—');
  console.log(`\nBefore: ${a.taken_at}   After: ${b.taken_at}\n`);
  console.log('== Database');
  console.log(`  total size: ${mb(a.db.size)} -> ${mb(b.db.size)} (${pct(a.db.size, b.db.size)})`);
  for (const t of a.db.tables) {
    const t2 = b.db.tables.find((x) => x.table === t.table);
    if (t2) console.log(`  ${t.table.padEnd(28)} ${mb(t.total_bytes).padStart(10)} -> ${mb(t2.total_bytes).padStart(10)}  rows ${t.est_rows} -> ${t2.est_rows}`);
  }
  console.log('== Uploads folder');
  console.log(`  ${mb(a.uploads.total_bytes)} -> ${mb(b.uploads.total_bytes)} (${pct(a.uploads.total_bytes, b.uploads.total_bytes)})`);
  console.log('== Screens (median of runs)');
  for (const s of a.timings) {
    const s2 = b.timings.find((x) => x.screen === s.screen);
    if (!s2 || s.error || s2.error) { console.log(`  ${s.screen}: ${s.error || ''} ${s2 && s2.error ? s2.error : ''}`); continue; }
    console.log(`  ${s.screen.padEnd(34)} ${s.ms} ms -> ${s2.ms} ms | rows ${s.rows} -> ${s2.rows} | raw ${mb(s.raw_bytes)} -> ${mb(s2.raw_bytes)} | gzip ${mb(s.gzip_bytes)} -> ${mb(s2.gzip_bytes)}`);
  }
  console.log('== Station line rows that belong to the 19');
  console.log(`  ${a.station_share.rows_of_19} of ${a.station_share.rows_total} -> ${b.station_share.rows_of_19} of ${b.station_share.rows_total}`);
  process.exit(0);
}

// ---------------------------------------------------------------- setup
const LABEL = (process.argv[2] || 'before').replace(/[^a-z0-9_-]/gi, '');
const BACKEND = process.cwd();
if (!fs.existsSync(path.join(BACKEND, 'lib', 'db.js'))) {
  console.error('Run this from the backend folder: cd /var/www/loloshop/backend'); process.exit(1);
}
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL missing'); process.exit(1); }

// Force EVERY connection this process opens to be read-only, before the app's db module loads.
{
  const u = new URL(process.env.DATABASE_URL);
  u.searchParams.set('options', '-c default_transaction_read_only=on');
  process.env.DATABASE_URL = u.toString();
}
const db = require(path.join(BACKEND, 'lib', 'db'));
const UPLOADS = path.resolve(BACKEND, '..', 'uploads');

// The 19 picked on 2026-12-09 in «أرشفة الممثلين» (wholesalers.id from that sheet).
const REPS = [
  ['01f9c11f-6a71-4592-b636-a54a76fcbd4b', 'محمد مازن طارق'],
  ['02c232e7-ab18-47b8-96b4-f41782d4fc01', 'محمد ناظم عربي يرموك'],
  ['27eb655d-c280-4b12-8a25-e0e852e4dfb6', 'حسن علي كاظم'],
  ['2f37bbc9-53b3-48a4-8564-05061a55879b', 'حذيفة صباح عجيل'],
  ['4493690b-d465-4773-b363-31bb030cfc59', 'مصطفى هيثم هادي'],
  ['5179fc93-8f5f-46ac-80ed-bab9c630a742', 'طارق زيد علي'],
  ['52c29acf-9c75-4316-b48d-005aae016b74', 'عبدالعزيز رعد خضير'],
  ['5380097f-004a-402f-ae8d-fa1a532d31ae', 'محمد ناظم 2'],
  ['68509288-d882-41ed-9e17-cfd1ae757688', 'عماد اياد جاسم'],
  ['75466ef7-b54e-41e9-9a8a-b85dbcba8807', 'علي حسين علي'],
  ['7a229664-6aca-4398-ac8d-3c1b29fca97c', 'اسراء سعدون قاسم'],
  ['8c7a73ad-b3fa-4f05-b572-7eb5a4d042f5', 'جواد عباس سامي'],
  ['9894178e-2e15-42a6-b3c8-35663f6a0eb9', 'ابو بكر قاسم خضير'],
  ['a028eb15-1507-4f0d-9eec-1132fb73b384', 'احمد عياس ثامر'],
  ['baef99cd-6e5e-4b42-bad9-9454c7e6aed8', 'أنس صباح صبري حسن'],
  ['ef09a5f7-d43d-48fe-91da-5d5c63953fba', 'عبدالله محسن محمد'],
  ['f7a2ec68-4918-4ee4-982a-166d70bddff9', 'محمد باقر'],
  ['fc31270e-52c4-4793-91e0-8491714d69f7', 'محمد باقر عباس هاشم'],
  ['fe73eb8b-4269-4484-a180-0a47c22d69e6', 'محمد ناظم مصطفى'],
];
const IDS = REPS.map((r) => r[0]);
const OPEN = `o.status::text NOT IN ('ready','delivered','cancelled')`;
const mb = (n) => (Number(n || 0) / 1048576).toFixed(1) + ' MB';
const q = async (sql, p) => (await db.query(sql, p)).rows;

function fileSize(url) {
  if (!url) return null;
  try {
    const p = new URL(String(url), 'http://x.invalid').pathname;
    if (!p.startsWith('/uploads/')) return null;
    const abs = path.resolve(UPLOADS, decodeURIComponent(p.slice(9)));
    if (!abs.startsWith(UPLOADS + path.sep)) return null;
    return fs.statSync(abs).size;
  } catch { return 0; } // listed in the database but missing on disk
}

function walk(dir) {
  const out = { total_bytes: 0, files: 0, by_folder: {} };
  const rec = (d, top) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) rec(p, top || e.name);
      else if (e.isFile()) {
        const s = fs.statSync(p).size; const k = top || '(root)';
        out.total_bytes += s; out.files++;
        out.by_folder[k] = (out.by_folder[k] || 0) + s;
      }
    }
  };
  rec(dir, null);
  return out;
}

// Fake Express response: captures what a screen would send, so we can time and size it.
function fakeRes() {
  const r = { statusCode: 200, body: null, headers: {} };
  r.status = (c) => { r.statusCode = c; return r; };
  r.set = (k, v) => { if (typeof k === 'object') Object.assign(r.headers, k); else r.headers[k] = v; return r; };
  r.setHeader = r.set; r.vary = () => r; r.type = () => r;
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

async function timeScreen(screen, fn, user, query = {}, params = {}) {
  if (!user) return { screen, error: 'no matching staff user found' };
  const runs = [];
  let last = null;
  try {
    for (let i = 0; i < 3; i++) {
      const res = fakeRes();
      const t0 = process.hrtime.bigint();
      await fn({ user, query, params, headers: {}, get: () => undefined }, res);
      runs.push(Number(process.hrtime.bigint() - t0) / 1e6);
      last = res;
    }
  } catch (e) { return { screen, user: user.name, error: e.message }; }
  const raw = Buffer.from(JSON.stringify(last.body ?? null));
  const rows = Array.isArray(last.body?.data) ? last.body.data.length : (Array.isArray(last.body?.rows) ? last.body.rows.length : null);
  runs.sort((a, b) => a - b);
  return { screen, user: user.name, status: last.statusCode, ms: Math.round(runs[1]), rows,
           raw_bytes: raw.length, gzip_bytes: zlib.gzipSync(raw, { level: 6 }).length };
}

(async () => {
  const report = { label: LABEL, taken_at: new Date().toISOString() };
  const ro = await q('SHOW default_transaction_read_only');
  if (ro[0].default_transaction_read_only !== 'on') { console.error('Could not force read-only. Stopping.'); process.exit(1); }

  // ------------------------------------------------------------ 1. the 19 reps
  const reps = await q(
    `SELECT w.id, w.user_id, u.name, u.deleted_at, w.deadline,
            (SELECT COUNT(*) FROM students s WHERE s.wholesaler_id = w.id)::int AS students
       FROM wholesalers w JOIN users u ON u.id = w.user_id
      WHERE w.id = ANY($1::uuid[]) OR w.user_id = ANY($1::uuid[])`, [IDS]);
  const found = new Map(reps.map((r) => [r.id, r]));
  reps.forEach((r) => { if (!found.has(r.user_id)) found.set(r.user_id, r); });

  const orders = await q(
    `SELECT s.wholesaler_id AS wid,
            COUNT(*) FILTER (WHERE ${OPEN})::int AS open,
            COUNT(*) FILTER (WHERE o.wholesaler_approval = 'pending' AND o.status::text <> 'cancelled')::int AS pending_rep,
            COUNT(*) FILTER (WHERE o.status::text = 'ready')::int AS ready,
            COUNT(*) FILTER (WHERE o.status::text = 'delivered')::int AS delivered,
            COUNT(*) FILTER (WHERE o.status::text = 'cancelled')::int AS cancelled,
            MAX(o.created_at)::date::text AS last_order
       FROM orders o JOIN students s ON s.id = o.student_id
      WHERE s.wholesaler_id = ANY($1::uuid[])
      GROUP BY s.wholesaler_id`, [reps.map((r) => r.id)]);
  const ordBy = new Map(orders.map((r) => [r.wid, r]));

  // ------------------------------------------------------------ 2. heavy data per rep
  // Design canvases (JSONB): size, and how many carry embedded pictures (data:image base64).
  const canv = await q(
    `SELECT s.wholesaler_id AS wid, COUNT(d.*)::int AS designs,
            COALESCE(SUM(COALESCE(pg_column_size(d.left_canvas),0) + COALESCE(pg_column_size(d.right_canvas),0)),0)::bigint AS canvas_bytes,
            COUNT(*) FILTER (WHERE d.left_canvas::text LIKE '%data:image%' OR d.right_canvas::text LIKE '%data:image%')::int AS with_embedded_pics,
            COALESCE(SUM(COALESCE(pg_column_size(d.left_canvas),0) + COALESCE(pg_column_size(d.right_canvas),0))
              FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.student_id = s.id AND ${OPEN})),0)::bigint AS canvas_bytes_open
       FROM designs d JOIN students s ON s.id = d.student_id
      WHERE s.wholesaler_id = ANY($1::uuid[])
      GROUP BY s.wholesaler_id`, [reps.map((r) => r.id)]);
  const canvBy = new Map(canv.map((r) => [r.wid, r]));

  // Every file the database points at for these reps' students, tagged open/closed.
  const fileRows = await q(
    `WITH st AS (SELECT s.id, s.wholesaler_id AS wid,
                        EXISTS (SELECT 1 FROM orders o WHERE o.student_id = s.id AND ${OPEN}) AS has_open
                   FROM students s WHERE s.wholesaler_id = ANY($1::uuid[]))
     SELECT st.wid, st.has_open, 'design logo/extra' AS kind, x.url
       FROM designs d JOIN st ON st.id = d.student_id, LATERAL (VALUES (d.logo_url),(d.extra_image_url)) x(url)
      WHERE x.url IS NOT NULL
     UNION ALL
     SELECT st.wid, (o.status::text NOT IN ('ready','delivered','cancelled')), 'order final design', o.final_design_url
       FROM orders o JOIN st ON st.id = o.student_id WHERE o.final_design_url IS NOT NULL
     UNION ALL
     SELECT st.wid, (o.status::text NOT IN ('ready','delivered','cancelled')), 'order item picture', x.url
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN st ON st.id = o.student_id,
            LATERAL (VALUES (oi.customer_image_url),(oi.plate_image_url)) x(url)
      WHERE x.url IS NOT NULL
     UNION ALL
     SELECT COALESCE(st.wid, cp.wholesaler_id), COALESCE(st.has_open, false), 'calligraphy plate', x.url
       FROM calligraphy_plates cp LEFT JOIN st ON st.id = cp.student_id,
            LATERAL (VALUES (cp.plate_path),(cp.sheet_path),(cp.original_plate_path)) x(url)
      WHERE x.url IS NOT NULL AND (st.id IS NOT NULL OR cp.wholesaler_id = ANY($1::uuid[]))`,
    [reps.map((r) => r.id)]);

  // A file also used by someone outside the 19 must never be touched.
  const urls = [...new Set(fileRows.map((r) => r.url))];
  const sharedRows = urls.length ? await q(
    `SELECT DISTINCT x.url FROM (
       SELECT d.logo_url AS url, s.wholesaler_id AS wid FROM designs d JOIN students s ON s.id = d.student_id
       UNION ALL SELECT d.extra_image_url, s.wholesaler_id FROM designs d JOIN students s ON s.id = d.student_id
       UNION ALL SELECT oi.customer_image_url, s.wholesaler_id FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN students s ON s.id = o.student_id
       UNION ALL SELECT oi.plate_image_url, s.wholesaler_id FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN students s ON s.id = o.student_id
     ) x WHERE x.url = ANY($1::text[]) AND (x.wid IS NULL OR NOT (x.wid = ANY($2::uuid[])))`,
    [urls, reps.map((r) => r.id)]) : [];
  const shared = new Set(sharedRows.map((r) => r.url));

  const seen = new Set();
  const filesBy = new Map();
  for (const r of fileRows) {
    const k = `${r.wid}|${r.url}`;
    if (seen.has(k)) continue; seen.add(k);
    const f = filesBy.get(r.wid) || { files: 0, bytes: 0, open_files: 0, open_bytes: 0, closed_bytes: 0, missing: 0, shared: 0, by_kind: {} };
    const size = fileSize(r.url);
    f.files++;
    if (size === 0) f.missing++;
    if (shared.has(r.url)) f.shared++;
    f.bytes += size || 0;
    if (r.has_open) { f.open_files++; f.open_bytes += size || 0; }
    else if (!shared.has(r.url)) f.closed_bytes += size || 0;
    f.by_kind[r.kind] = (f.by_kind[r.kind] || 0) + (size || 0);
    filesBy.set(r.wid, f);
  }

  report.reps = REPS.map(([id, name]) => {
    const r = found.get(id);
    if (!r) return { id, name, error: 'not found in wholesalers' };
    const o = ordBy.get(r.id) || { open: 0, pending_rep: 0, ready: 0, delivered: 0, cancelled: 0, last_order: null };
    const c = canvBy.get(r.id) || { designs: 0, canvas_bytes: 0, with_embedded_pics: 0, canvas_bytes_open: 0 };
    const f = filesBy.get(r.id) || { files: 0, bytes: 0, open_files: 0, open_bytes: 0, closed_bytes: 0, missing: 0, shared: 0, by_kind: {} };
    const plan = o.open > 0
      ? `archive (hide + lock login); KEEP all pictures and designs, ${o.open} open order(s) still in production` +
        (o.pending_rep ? `; ${o.pending_rep} order(s) wait for THIS rep's approval, an admin must approve or cancel them first` : '')
      : 'archive (hide + lock login); keep pictures too, nothing is deleted in this step';
    return { id: r.id, name, account_deleted: !!r.deleted_at, students: r.students, ...o,
             designs: c.designs, canvas_bytes: Number(c.canvas_bytes), canvas_bytes_open: Number(c.canvas_bytes_open),
             designs_with_embedded_pics: c.with_embedded_pics, ...f, plan };
  });

  // ------------------------------------------------------------ 3. speed baseline
  const size = await q(`SELECT pg_database_size(current_database())::bigint AS size`);
  const tables = await q(
    `SELECT c.relname AS table, pg_total_relation_size(c.oid)::bigint AS total_bytes,
            pg_relation_size(c.oid)::bigint AS heap_bytes, c.reltuples::bigint AS est_rows
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND n.nspname = 'public'
      ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 20`);
  report.db = { size: Number(size[0].size), tables: tables.map((t) => ({ ...t, total_bytes: Number(t.total_bytes), heap_bytes: Number(t.heap_bytes), est_rows: Number(t.est_rows) })) };
  report.uploads = walk(UPLOADS);

  const share = await q(
    `SELECT COUNT(*)::int AS rows_total,
            COUNT(*) FILTER (WHERE s.wholesaler_id = ANY($1::uuid[]))::int AS rows_of_19,
            COUNT(*) FILTER (WHERE o.status::text = 'delivered')::int AS delivered_rows
       FROM orders o JOIN students s ON s.id = o.student_id
      WHERE o.status::text IN ('converting','embroidery','assembly','pressing','preparing','ready','delivered')
        AND (o.status::text <> 'delivered' OR o.delivered_at IS NULL OR o.delivered_at > NOW() - INTERVAL '90 days')`,
    [reps.map((r) => r.id)]);
  report.station_share = share[0];

  const pc = require(path.join(BACKEND, 'controllers', 'productionController'));
  const staff = await q(
    `SELECT id, name, phone, email, role, staff_type, staff_types, order_scope, phone_verified, token_version, deleted_at
       FROM users WHERE role IN ('staff','admin') AND deleted_at IS NULL ORDER BY created_at`);
  const has = (u, t) => Array.isArray(u.staff_types) && u.staff_types.includes(t);
  const embroiderer = staff.find((u) => /محمد عماد/.test(u.name) && has(u, 'embroiderer')) || staff.find((u) => has(u, 'embroiderer'));
  const presser = staff.find((u) => has(u, 'presser'));
  const preparer = staff.find((u) => has(u, 'preparer'));
  const manager = staff.find((u) => has(u, 'manager')) || staff.find((u) => u.role === 'admin');
  const sample = await q(`SELECT id FROM orders WHERE status::text = 'embroidery' ORDER BY created_at DESC LIMIT 1`);
  report.timings = [
    await timeScreen('station (embroiderer) /queue?station=1', pc.getQueue, embroiderer, { station: '1' }),
    await timeScreen('station (presser) /queue?station=1', pc.getQueue, presser, { station: '1' }),
    await timeScreen('prep (preparer) /queue', pc.getQueue, preparer, {}),
    await timeScreen('queue page (manager) /queue/view', pc.getQueueView, manager, {}),
    await timeScreen('monitor (manager)', pc.monitor, manager, {}),
    sample[0] ? await timeScreen('order page (embroiderer)', pc.getOrder, embroiderer, {}, { id: sample[0].id })
              : { screen: 'order page (embroiderer)', error: 'no embroidery order to sample' },
  ];

  // ------------------------------------------------------------ print
  console.log(`\nLoloShop — archive-reps report (${LABEL}) ${report.taken_at}\n`);
  console.log('== The 19 representatives');
  let tot = { open: 0, pending: 0, delivered: 0, files: 0, bytes: 0, closed: 0, canvas: 0 };
  for (const r of report.reps) {
    if (r.error) { console.log(`  ✗ ${r.name}: ${r.error}`); continue; }
    tot.open += r.open; tot.pending += r.pending_rep; tot.delivered += r.delivered;
    tot.files += r.files; tot.bytes += r.bytes; tot.closed += r.closed_bytes; tot.canvas += r.canvas_bytes - r.canvas_bytes_open;
    console.log(`  ${r.name}${r.account_deleted ? ' (account deleted)' : ''}: students ${r.students} | open ${r.open} (waiting rep ${r.pending_rep}) | ready ${r.ready} | delivered ${r.delivered} | last order ${r.last_order || '—'}`);
    console.log(`      files ${r.files} = ${mb(r.bytes)} (open ${mb(r.open_bytes)}, closed-only ${mb(r.closed_bytes)}, missing ${r.missing}, shared ${r.shared}) | canvases ${r.designs} = ${mb(r.canvas_bytes)}, ${r.designs_with_embedded_pics} with embedded pictures`);
    console.log(`      plan: ${r.plan}`);
  }
  console.log(`\n  TOTAL: open ${tot.open}, waiting rep ${tot.pending}, delivered ${tot.delivered}`);
  console.log(`  files ${tot.files} = ${mb(tot.bytes)}; could later move off the server (closed orders only, not shared): ${mb(tot.closed)}`);
  console.log(`  design canvases of students with no open order: ${mb(tot.canvas)}`);
  console.log('\n== Database'); console.log(`  total ${mb(report.db.size)}`);
  for (const t of report.db.tables) console.log(`  ${t.table.padEnd(28)} ${mb(t.total_bytes).padStart(10)}  ~${t.est_rows} rows`);
  console.log('\n== Uploads folder'); console.log(`  ${mb(report.uploads.total_bytes)} in ${report.uploads.files} files`);
  for (const [k, v] of Object.entries(report.uploads.by_folder).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(20)} ${mb(v)}`);
  console.log('\n== Station line'); console.log(`  rows ${report.station_share.rows_total} (delivered ${report.station_share.delivered_rows}); of the 19: ${report.station_share.rows_of_19}`);
  console.log('\n== Screens (server side, median of 3)');
  for (const s of report.timings) {
    if (s.error) console.log(`  ${s.screen}: ${s.error}`);
    else console.log(`  ${s.screen.padEnd(40)} ${String(s.ms).padStart(6)} ms | rows ${s.rows ?? '—'} | raw ${mb(s.raw_bytes)} | gzip ${mb(s.gzip_bytes)} | ${s.user}`);
  }
  const out = `/tmp/archive-reps-${LABEL}.json`;
  fs.writeFileSync(out, JSON.stringify(report, null, 1));
  console.log(`\nSaved ${out}\n`);
  process.exit(0);
})().catch((e) => { console.error('Stopped:', e.message); process.exit(1); });
