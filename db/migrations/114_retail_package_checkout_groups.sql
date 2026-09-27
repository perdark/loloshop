-- 114 — كل باقة تجزئة طلب واحد: اربط قطعها القديمة بمجموعة checkout واحدة
--
-- THE DEFECT (fixed in code the same day, pinned by backend/test/packageCheckoutGroup.test.js).
-- `orderController.configurePackage` wrote a retail package's three pieces (وشاح · روب · قبعة)
-- with `checkout_group_id` NULL. `counts.bundleKey` falls back to the row's own id, so every piece
-- was its own "set": the «باقات التجزئة» row on /admin/costs divided income and materials by
-- pieces, and «طلباتي» / the ready notification judged the قبعة alone.
--
-- THE MEASUREMENT (local prod restore, orders up to 2026-09-14). 63 live retail package pieces;
-- 11 were already grouped (they came through `configureFullSet`), 52 were not — 21 وشاح, 16 روب,
-- 15 قبعة. Per (student, package) the 52 form exactly 22 clusters, ONE per student, and every
-- cluster's pieces carry the SAME created_at to the microsecond (one transaction, one NOW()).
-- Six clusters are a single piece — those students' other pieces live in later, separate cart
-- checkouts, so a group of one is the truth for them, not a gap. August: 38 "sets" → 14.
-- 0 cancelled rows, 0 half-grouped clusters, 0 rep-linked students among them.
--
-- THE RULE. A candidate is a live retail (`wholesaler_approval IS NULL`) design-less piece with a
-- package_id and no group. Candidates of one (student, package) are chained by created_at; a gap
-- over 10 minutes starts a new order. Measured spread is 0s, so the window only matters for a
-- student who bought the same package twice — which the code's self-heal makes impossible while
-- both are live, but the rule should not need that to be true. Each island gets a NEW
-- `checkout_groups` row named after the student, dated to the order, and every row it touched is
-- logged under one `batch_id`.
--
-- ⚠️ THIS FILE IS **NOT** REPEATED IN db/schema.sql, deliberately — the 109 rule, not the
-- 077/080 one. `scripts/deploy.sh` applies schema.sql on EVERY deploy, and a package piece can
-- legitimately LOSE its group afterwards (a single-item cart checkout of the same product writes
-- `checkout_group_id = NULL` onto it). A copy in schema.sql would then silently split that
-- piece off into a group of its own on the next deploy, forever. Run it ONCE, after the code:
--     npm run migrate:file ../db/migrations/114_retail_package_checkout_groups.sql
-- Re-running it is harmless (every candidate it grouped now has a group) but it is not a tool.
--
-- No BEGIN/COMMIT: `migrate.js` sends the file as one simple query, which Postgres already runs
-- as one implicit transaction — and a bare COMMIT here would commit a test's rollback-only tx.

CREATE TABLE IF NOT EXISTS retail_package_group_backfill_log (
  batch_id          uuid        NOT NULL,
  order_id          uuid        NOT NULL,
  checkout_group_id uuid        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, order_id)
);

DO $pkg114$
DECLARE
  v_batch  uuid := gen_random_uuid();
  v_cg     uuid;
  v_groups int  := 0;
  v_pieces int  := 0;
  r        record;
BEGIN
  FOR r IN
    WITH cand AS (
      SELECT o.id, o.student_id, o.package_id, o.created_at,
             CASE WHEN o.created_at - lag(o.created_at) OVER w <= interval '10 minutes'
                  THEN 0 ELSE 1 END AS starts_island
        FROM orders o
       WHERE o.package_id IS NOT NULL
         AND o.wholesaler_approval IS NULL
         AND o.checkout_group_id IS NULL
         AND o.design_id IS NULL
         AND o.status <> 'cancelled'
      WINDOW w AS (PARTITION BY o.student_id, o.package_id ORDER BY o.created_at, o.id)
    ), islands AS (
      SELECT c.*, SUM(c.starts_island) OVER (PARTITION BY c.student_id, c.package_id
                                             ORDER BY c.created_at, c.id) AS island
        FROM cand c
    )
    SELECT i.student_id, i.package_id, i.island,
           array_agg(i.id ORDER BY i.created_at, i.id) AS ids,
           min(i.created_at) AS first_at
      FROM islands i
     GROUP BY i.student_id, i.package_id, i.island
     ORDER BY first_at
  LOOP
    INSERT INTO checkout_groups (customer_name, phone_primary, created_at)
    SELECT COALESCE(NULLIF(u.name, ''), s.full_name_third, ''), COALESCE(u.phone, ''), r.first_at
      FROM students s JOIN users u ON u.id = s.user_id
     WHERE s.id = r.student_id
    RETURNING id INTO v_cg;

    UPDATE orders SET checkout_group_id = v_cg
     WHERE id = ANY (r.ids) AND checkout_group_id IS NULL;

    INSERT INTO retail_package_group_backfill_log (batch_id, order_id, checkout_group_id)
    SELECT v_batch, unnest(r.ids), v_cg;

    v_groups := v_groups + 1;
    v_pieces := v_pieces + cardinality(r.ids);
  END LOOP;

  IF v_groups = 0 THEN
    RAISE NOTICE '114: nothing to group — already applied, or no legacy package pieces';
  ELSE
    RAISE NOTICE '114: grouped % piece(s) into % package order(s) — undo batch %', v_pieces, v_groups, v_batch;
  END IF;
END
$pkg114$;

-- UNDO — keyed on the batch the NOTICE printed. Only rows still carrying the group this run gave
-- them are reset, and a group is deleted only once nothing points at it any more:
--
--   UPDATE orders o SET checkout_group_id = NULL
--     FROM retail_package_group_backfill_log l
--    WHERE l.batch_id = '<batch>' AND o.id = l.order_id AND o.checkout_group_id = l.checkout_group_id;
--   DELETE FROM checkout_groups cg USING retail_package_group_backfill_log l
--    WHERE l.batch_id = '<batch>' AND cg.id = l.checkout_group_id
--      AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.checkout_group_id = cg.id);
