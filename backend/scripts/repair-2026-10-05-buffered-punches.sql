-- One-time repair, 2026-10-05. NOT part of db/schema.sql on purpose (deploy.sh re-runs that file
-- on every deploy; a one-time correction there is how the 101 incident happened).
--
-- Why: the K40 came back from a ~28h outage and uploaded its whole buffer at 17:40:38. The old
-- rule stamped every punch with ARRIVAL, so six people who walked in at 09:08–09:15 were filed
-- at 17:40 = 505 min late = 505,000 IQD each. This restores each day-1 check-in to the finger
-- time on the punch (`device_ts`, Baghdad wall clock) and re-derives the lateness with the
-- shop's own rule: late = max(0, minute_of_day − start − grace).
--
-- Scope: the 10-05 records only + the punch_raw rows of that one batch. Nothing in
-- staff_salary_transactions is touched (deduction_transaction_id is NULL on all six).
--
-- DRY RUN (default — shows the result, then ROLLS BACK):
--   psql "$DATABASE_URL" -f scripts/repair-2026-10-05-buffered-punches.sql
-- APPLY:
--   psql "$DATABASE_URL" -v commit=1 -f scripts/repair-2026-10-05-buffered-punches.sql
-- Back up first:  sudo -u postgres pg_dump -d loloshop -Fc -t punch_raw -t staff_attendance_records -f /tmp/x.dump
\set ON_ERROR_STOP on
BEGIN;

-- 1. The batch's punches keep their finger time. Guarded on received_at so nothing else moves.
UPDATE punch_raw
   SET punched_at = device_ts AT TIME ZONE 'Asia/Baghdad'
 WHERE received_at >= '2026-10-05 14:40:00+00' AND received_at < '2026-10-05 14:41:00+00'
   AND punched_at >= received_at - interval '1 second';  -- i.e. still carries the arrival stamp

-- 2. Each 10-05 record's check-in = that person's earliest 09:00–10:00 punch (Baghdad).
WITH first_punch AS (
  SELECT r.id AS rec_id,
         min(p.device_ts AT TIME ZONE 'Asia/Baghdad') AS at
    FROM staff_attendance_records r
    JOIN punch_raw p ON p.attendance_id = r.id
   WHERE r.work_date = '2026-10-05'
     AND r.check_in_at = '2026-10-05 14:40:38.208+00'
     AND p.device_ts >= '2026-10-05 09:00' AND p.device_ts < '2026-10-05 10:00'
   GROUP BY r.id
)
UPDATE staff_attendance_records r
   SET check_in_at = f.at,
       late_minutes = GREATEST(0,
         (EXTRACT(HOUR FROM f.at AT TIME ZONE 'Asia/Baghdad')::int * 60
          + EXTRACT(MINUTE FROM f.at AT TIME ZONE 'Asia/Baghdad')::int)
         - (EXTRACT(HOUR FROM r.expected_start_time)::int * 60 + EXTRACT(MINUTE FROM r.expected_start_time)::int)
         - COALESCE(r.grace_minutes, 0)),
       updated_at = now()
  FROM first_punch f
 WHERE r.id = f.rec_id;

-- Lateness came out 0 for all six (the latest real arrival is 09:15:36 vs 09:00 + 15 grace), so
-- the charge is simply cleared. If any row ever came out > 0 this would be the wrong rate to
-- guess, so it refuses instead of inventing one.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM staff_attendance_records
              WHERE work_date = '2026-10-05' AND check_in_at < '2026-10-05 12:00:00+00' AND late_minutes > 0) THEN
    RAISE EXCEPTION 'a repaired row is still late — fix its deduction by hand';
  END IF;
END $$;
UPDATE staff_attendance_records
   SET deduction_amount = 0, status = 'present'
 WHERE work_date = '2026-10-05' AND deduction_transaction_id IS NULL
   AND check_in_at < '2026-10-05 12:00:00+00';

-- Result — every row must read a 09:xx check-in and 0 late, except possibly عماد by rule.
SELECT u.name, r.check_in_at AT TIME ZONE 'Asia/Baghdad' AS check_in_baghdad,
       r.late_minutes, r.deduction_amount, r.status
  FROM staff_attendance_records r JOIN users u ON u.id = r.user_id
 WHERE r.work_date = '2026-10-05' ORDER BY u.name;

\if :{?commit}
  \echo COMMITTING
  COMMIT;
\else
  \echo DRY RUN — rolled back. Re-run with -v commit=1 to apply.
  ROLLBACK;
\endif
