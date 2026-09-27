-- 115 — «الربح لكل بكج»: the net the shop keeps per package, set by the admin.
-- (owner decision 2026-09-27)
--
-- Profit is no longer shop income minus the estimated cost model of migration 113. It is
--     number of packages sold × a fixed net per package
-- with the nets below, editable on /admin/costs. Rep orders that are not a full set earn 0 but
-- are counted and shown. The units and their SQL live in backend/lib/packageProfit.js.
--
--   retail      «المفرد» — the owner's AVERAGE retail profit     12,000 IQD
--   rep_normal  طقم كامل عن طريق ممثل — وشاح «عادي»               5,000 IQD
--   rep_royal   طقم كامل عن طريق ممثل — وشاح «ملكي»               7,000 IQD
--
-- ⚠️ ON CONFLICT DO NOTHING IS LOAD-BEARING. db/schema.sql repeats this statement and
-- scripts/deploy.sh applies schema.sql on EVERY deploy; DO UPDATE would put the owner's
-- defaults back over whatever the admin typed, silently, on the next merge. There is no delete
-- path for this key in the app, so — unlike 113's seed — no marker row is needed.
--
-- ⚠️ In schema.sql this must sit OUTSIDE 113's `cost_model_seeded` DO block: that block RETURNs
-- early on any database that already has the marker (prod does), so a seed inside it would
-- never run on the deploy that ships this.

INSERT INTO site_settings (key, value)
VALUES ('package_profit', '{"retail": 12000, "rep_normal": 5000, "rep_royal": 7000}'::jsonb)
ON CONFLICT (key) DO NOTHING;
