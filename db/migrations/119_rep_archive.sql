-- Migration 119 — «أرشفة الممثل» (archive a representative). NOTHING is deleted.
--
-- Why a flag and not the existing DELETE /admin/wholesalers/:id: that endpoint deletes the
-- rep's users row, which cascades the wholesalers row away and sets every student's
-- wholesaler_id to NULL — the students silently become retail and «ربح الممثلين» loses the
-- rep's history. An archived rep keeps every row: students, orders, profit, designs, files.
-- Archived = hidden from the rep lists and the join directory, referral link stops
-- resolving, and the rep can no longer sign in (sessionValid + login refuse it).
-- Owner request 2026-12-14 («ارشف … لاتمسح»). Repeated at the end of db/schema.sql.
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_wholesalers_archived ON wholesalers(archived_at) WHERE archived_at IS NOT NULL;
