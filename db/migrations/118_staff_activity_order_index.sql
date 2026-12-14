-- 118 — index `staff_activity_log` by order (owner 2026-12-14: «التطبيق بطيء»).
--
-- The table had ONE index, (user_id, created_at), yet its hottest readers look it up by
-- ORDER: every order page runs «منو نقلها؟» (getOrder's stage_history: `WHERE order_id = $1`
-- plus a NOT EXISTS per audit row), and the shelf board scans `to_stage = 'preparing'` since
-- its epoch. Both were sequential scans of the whole log — and the log grows by a «claim» row
-- every time anyone opens an order (~29k claims in the 30 days to 2026-12-12, ~75% of rows).
-- محمد عماد alone opened ~4,700 order pages in those 30 days; each one paid that scan.
--
-- Plain CREATE INDEX (not CONCURRENTLY): migrate.js applies schema.sql as one batch, and the
-- table is small enough that the write lock lasts about a second. Repeated in db/schema.sql;
-- IF NOT EXISTS makes the repeat free.
CREATE INDEX IF NOT EXISTS idx_staff_activity_order
  ON staff_activity_log(order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_staff_activity_to_stage
  ON staff_activity_log(to_stage, created_at) WHERE to_stage IS NOT NULL;
