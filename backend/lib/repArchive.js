// «أرشفة الممثل» — archive / restore a representative without deleting anything.
//
// Archived means: hidden from the rep lists and the join directory, the referral link stops
// resolving, and the rep cannot sign in. Students, orders, profit («ربح الممثلين»), designs,
// calligraphy plates and uploaded files are all left exactly as they are, and open orders keep
// moving through production. See db/migrations/119_rep_archive.sql.
//
// ⚠️ The one thing an archive would break: bundles still waiting for THIS rep's approval
// (orders.wholesaler_approval = 'pending'). A locked-out rep can never approve them, so
// archiveRep refuses until the admin chooses: approve them all now, or leave them for the
// admin's own approve/reject buttons (the admin override has no ownership check).
const { query, tx } = require('./db');
const { setBundleApproval, notifyUser } = require('./orderApproval');

const PENDING_CHOICES = ['approve_all', 'leave_for_admin'];

function httpError(status, code, message, extra) {
  const e = new Error(message);
  e.status = status; e.code = code; e.expose = true;
  if (extra) e.extra = extra;
  return e;
}

async function loadRep(wholesalerId) {
  const { rows } = await query(
    `SELECT w.id, w.user_id, w.archived_at, u.name
       FROM wholesalers w JOIN users u ON u.id = w.user_id
      WHERE w.id = $1`,
    [wholesalerId]
  );
  if (!rows.length) throw httpError(404, 'ERR_NOT_FOUND', 'الممثل غير موجود');
  return rows[0];
}

/** What archiving this rep would leave behind — shown to the admin before they confirm. */
async function archivePreview(wholesalerId) {
  const rep = await loadRep(wholesalerId);
  const [counts, pending] = await Promise.all([
    query(
      `SELECT COUNT(*) FILTER (WHERE o.status::text NOT IN ('ready','delivered','cancelled'))::int AS open_orders,
              COUNT(*) FILTER (WHERE o.status::text = 'delivered')::int AS delivered_orders,
              (SELECT COUNT(*)::int FROM students s2
                WHERE s2.wholesaler_id = $1 AND s2.status = 'pending_approval') AS pending_students,
              (SELECT COUNT(*)::int FROM students s3 WHERE s3.wholesaler_id = $1) AS students
         FROM orders o JOIN students s ON s.id = o.student_id
        WHERE s.wholesaler_id = $1`,
      [wholesalerId]
    ),
    query(
      `SELECT o.checkout_group_id, u.name AS student_name,
              MIN(o.created_at) AS submitted_at, COUNT(*)::int AS pieces
         FROM orders o
         JOIN students s ON s.id = o.student_id
         JOIN users u ON u.id = s.user_id
        WHERE s.wholesaler_id = $1 AND o.wholesaler_approval = 'pending'
          AND o.status <> 'cancelled' AND o.checkout_group_id IS NOT NULL
        GROUP BY o.checkout_group_id, u.name
        ORDER BY submitted_at`,
      [wholesalerId]
    ),
  ]);
  return {
    id: rep.id,
    name: rep.name,
    archived_at: rep.archived_at,
    ...counts.rows[0],
    pending_bundles: pending.rows,
  };
}

/**
 * Archive a rep. `pending` is required when bundles wait for the rep's approval:
 *   'approve_all'     — approve each one now as the admin (students are notified, as with
 *                       the admin's own approve button), then archive;
 *   'leave_for_admin' — archive and leave them pending for the admin to decide one by one.
 * Idempotent: archiving an archived rep returns it unchanged.
 */
async function archiveRep({ wholesalerId, actorUserId, pending = null }) {
  const preview = await archivePreview(wholesalerId);
  if (preview.archived_at) return { ...preview, approved: 0, already: true };
  if (pending != null && !PENDING_CHOICES.includes(pending)) {
    throw httpError(400, 'ERR_VALIDATION', 'اختيار غير صالح للطلبات المعلّقة');
  }
  const bundles = preview.pending_bundles;
  if (bundles.length && !pending) {
    throw httpError(409, 'ERR_REP_HAS_PENDING',
      `عند هذا الممثل ${bundles.length} طلب ينتظر موافقته. اختر: الموافقة عليها الآن أو تركها للإدارة.`,
      { pending_bundles: bundles });
  }

  let approved = 0;
  if (pending === 'approve_all') {
    for (const b of bundles) {
      const r = await setBundleApproval({
        checkoutGroupId: b.checkout_group_id,
        decision: 'approved',
        actorUserId,
        repWholesalerId: wholesalerId,
      });
      approved++;
      await notifyUser(r.studentUserId, 'order_approved', 'تمت الموافقة على طلبك', 'طلبك الآن قيد الإنتاج', '/my-order');
    }
  }

  const archivedAt = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE wholesalers SET archived_at = NOW(), archived_by = $2
        WHERE id = $1 AND archived_at IS NULL
        RETURNING archived_at, user_id`,
      [wholesalerId, actorUserId]
    );
    if (!rows.length) return null; // archived concurrently — nothing more to do
    // Kill every token the rep already holds; login() refuses new ones.
    await client.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [rows[0].user_id]);
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'archive_wholesaler', 'wholesaler', $2, $3)`,
      [actorUserId, wholesalerId, JSON.stringify({
        pending_choice: pending, pending_bundles: bundles.length, approved,
        open_orders: preview.open_orders, students: preview.students,
      })]
    );
    return rows[0].archived_at;
  });
  return { ...preview, archived_at: archivedAt || preview.archived_at, approved, already: !archivedAt };
}

/** Bring an archived rep back: visible again, link works, can sign in again. */
async function restoreRep({ wholesalerId, actorUserId }) {
  const rep = await loadRep(wholesalerId);
  if (!rep.archived_at) return { id: rep.id, name: rep.name, archived_at: null, already: true };
  await tx(async (client) => {
    await client.query(`UPDATE wholesalers SET archived_at = NULL, archived_by = NULL WHERE id = $1`, [wholesalerId]);
    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
       VALUES ($1, 'restore_wholesaler', 'wholesaler', $2, $3)`,
      [actorUserId, wholesalerId, JSON.stringify({ archived_at: rep.archived_at })]
    );
  });
  return { id: rep.id, name: rep.name, archived_at: null, already: false };
}

module.exports = { archivePreview, archiveRep, restoreRep, PENDING_CHOICES };
