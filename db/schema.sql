-- LoloShop — PostgreSQL Schema
-- Currency: IQD | Timezone: stored UTC, displayed UTC+3
-- All prices and costs in Iraqi Dinar (BIGINT, no decimals — batch totals can exceed INT4).
-- Idempotent: safe to re-run `npm run migrate` against an existing DB.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================
-- ENUMS (guarded so re-running migrate does not error)
-- =====================================================
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('admin', 'staff', 'wholesaler', 'retail');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE gender AS ENUM ('male', 'female');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE price_role AS ENUM ('wholesaler', 'retail');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE option_input AS ENUM ('single_select', 'toggle', 'counter');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE student_status AS ENUM ('pending_approval', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE product_type AS ENUM ('sash', 'robe', 'cap', 'shawl');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE order_status AS ENUM (
    'pending_approval', 'designing', 'design_complete', 'staff_review',
    'printing', 'embroidery', 'pressing', 'preparing', 'ready', 'delivered', 'cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Production-pipeline stages (Migration 010). Idempotent upgrade for existing DBs;
-- no-op on a fresh DB where CREATE TYPE above already lists them. Adding a value is
-- transaction-safe here because schema.sql never USES these values as data.
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'embroidery';
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'pressing';
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'preparing';

-- Migration 012: digitizing stage (تحويل التصميم لتطريز) sits between design_complete and embroidery.
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'converting';

-- Migration 106: «التجميع» — a rep SASH's two embroidered halves are sewn together here,
-- between embroidery and pressing. Rep sashes only; never robes, caps or تجزئة pieces.
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'assembly';

-- Staff job-types (Migration 010). Meaningful only when users.role = 'staff'.
-- Migration 012 adds 'digitizer' (محوّل التطريز) — owns the 'converting' stage.
-- Migration 028 adds 'tailor' (مفصل) — a read-only view role (student name + sash +
-- American-shawl info only), no production stage of its own.
DO $$ BEGIN
  CREATE TYPE staff_type AS ENUM ('designer', 'embroiderer', 'presser', 'preparer', 'manager', 'digitizer', 'tailor');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE staff_type ADD VALUE IF NOT EXISTS 'digitizer';
ALTER TYPE staff_type ADD VALUE IF NOT EXISTS 'tailor';
-- Migration 106 adds 'assembler' (مجمّع) — owns the 'assembly' stage.
ALTER TYPE staff_type ADD VALUE IF NOT EXISTS 'assembler';

-- Migration 013: student study schedule (صباحي/مسائي), now mandatory at signup.
DO $$ BEGIN
  CREATE TYPE study_type AS ENUM ('morning', 'evening');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Migration 013: staff payroll ledger entry kinds.
DO $$ BEGIN
  CREATE TYPE salary_txn_type AS ENUM ('salary_set', 'bonus', 'deduction');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Individual design approval verdict (Migration 010).
DO $$ BEGIN
  CREATE TYPE design_approval_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- =====================================================
-- USERS — all roles share this table
-- =====================================================
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  phone         TEXT UNIQUE,  -- nullable: phoneless staff log in via the private staff portal (see migration 042)
  email         TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  role          user_role NOT NULL,
  phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  -- Embedded in every JWT and checked on every authenticated request. Incrementing this
  -- value invalidates every previously-issued token for the account.
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 076: in-app account deletion (Apple 5.1.1(v)). A deleted account is ANONYMISED,
-- never row-deleted: orders.student_id is ON DELETE RESTRICT, so removing the row
-- is refused as soon as the student has one order — and would take the shop's sales
-- records with it. The account dies (phone/e-mail NULLed, password replaced,
-- token_version bumped so every issued JWT dies at once); the order survives on the
-- checkout_groups delivery snapshot so an in-flight sash still ships.
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- Migration 081 — who created this account at the shop counter (NULL for self-signup).
-- Repeated here because `npm run migrate` applies THIS file, and it must reach databases
-- that already exist. ON DELETE SET NULL so an employee leaving never deletes their
-- customers. Full reasoning in db/migrations/081_counter_signup.sql.
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_created_by ON users(created_by_user_id) WHERE created_by_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_deleted_at
  ON users(deleted_at) WHERE deleted_at IS NOT NULL;

-- =====================================================
-- OTP CODES — phone verification via Zentramsg WhatsApp
-- =====================================================
CREATE TABLE IF NOT EXISTS otp_codes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone        TEXT NOT NULL,
  code         TEXT NOT NULL,
  purpose      TEXT NOT NULL DEFAULT 'verify',
  -- Secret handed back only by a server flow that already proved something (correct
  -- password for 'login', a just-created account for 'verify'). Verification looks the
  -- row up BY THIS, never by phone, so a caller can't pick the target account/purpose.
  -- See migration 066 + security finding LS-01.
  challenge_id UUID NOT NULL DEFAULT gen_random_uuid(),
  -- Pins which account this code may authenticate.
  user_id      UUID REFERENCES users(id) ON DELETE CASCADE,
  expires_at   TIMESTAMPTZ NOT NULL,
  used         BOOLEAN NOT NULL DEFAULT FALSE,
  attempts     INTEGER NOT NULL DEFAULT 0,
  -- Lifetime telemetry for this challenge; the rolling rate limit uses otp_send_events.
  sends        INTEGER NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Brute-force guard column for pre-existing DBs (idempotent).
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
-- Challenge binding for pre-existing DBs (idempotent) — mirrors migration 066.
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS challenge_id UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS sends INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone, used);
CREATE INDEX IF NOT EXISTS idx_otp_phone_purpose ON otp_codes(phone, purpose, used);
CREATE UNIQUE INDEX IF NOT EXISTS idx_otp_challenge ON otp_codes(challenge_id);

-- One row per OTP delivery attempt. A separate event table makes the rolling one-hour
-- budget accurate even though resends retain the original challenge/created_at.
CREATE TABLE IF NOT EXISTS otp_send_events (
  id         BIGSERIAL PRIMARY KEY,
  phone      TEXT NOT NULL,
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_otp_send_events_phone_time
  ON otp_send_events(phone, sent_at DESC);

-- Migrate existing rows if column was added to a live DB:
-- ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'verify';

-- =====================================================
-- PASSWORD RESET TOKENS — email-based
-- =====================================================
CREATE TABLE IF NOT EXISTS password_resets (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token      TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- TRUSTED DEVICES — skip the login OTP on a known device (migration 048)
-- After a login/signup OTP we mint a random device token, store its sha-256 hash,
-- and hand the raw token to the client. A matching non-expired row lets the next
-- login skip the WhatsApp OTP (password still required). Cuts OTP volume → protects
-- the WhatsApp sender number from spam bans. Password reset deletes the user's rows.
-- =====================================================
CREATE TABLE IF NOT EXISTS trusted_devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_user ON trusted_devices(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_trusted_devices_token ON trusted_devices(token_hash);

-- =====================================================
-- WHOLESALERS — extends users for role=wholesaler
-- =====================================================
CREATE TABLE IF NOT EXISTS wholesalers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  referral_code     TEXT NOT NULL UNIQUE,
  deadline          TIMESTAMPTZ,
  commission_rate   NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 100),
  approved_by_admin BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,2) NOT NULL DEFAULT 0;
-- Migration 032: per-wholesaler «التسعيرة» (pricing) — admin-private base price, rep/student
-- base price, and editable add-on surcharges. Replaces commission as the rep's earning model.
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS admin_price      BIGINT NOT NULL DEFAULT 0 CHECK (admin_price >= 0);
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS wholesaler_price BIGINT NOT NULL DEFAULT 0 CHECK (wholesaler_price >= 0);
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS pricing_addons   JSONB  NOT NULL DEFAULT
  '{"royal_sash":{"admin":15000,"selling":15000},"royal_cap_when_normal_sash":{"admin":3000,"selling":3000},"extra_cap_embroidery":{"admin":3000,"selling":3000},"robe_sleeve_each":{"admin":5000,"selling":5000},"american_shawl":{"admin":20000,"selling":25000},"piece_sash_normal":{"admin":20000,"selling":20000},"piece_sash_royal":{"admin":25000,"selling":25000},"piece_cap_normal":{"admin":15000,"selling":15000},"piece_cap_royal":{"admin":20000,"selling":20000},"piece_robe_normal":{"admin":25000,"selling":25000},"piece_robe_royal":{"admin":25000,"selling":25000}}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_wholesalers_code ON wholesalers(referral_code);

-- =====================================================
-- STUDENTS — retail users; wholesaler_id NULL for independent retail
-- =====================================================
CREATE TABLE IF NOT EXISTS students (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  wholesaler_id     UUID REFERENCES wholesalers(id) ON DELETE SET NULL,
  university_name   TEXT,
  department        TEXT,
  full_name_third   TEXT NOT NULL,
  gender            gender,
  status            student_status NOT NULL DEFAULT 'pending_approval',
  edit_exception    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_students_wholesaler ON students(wholesaler_id);
CREATE INDEX IF NOT EXISTS idx_students_status ON students(status);

-- =====================================================
-- PRODUCTS — sashes + robes (admin-managed catalog)
-- =====================================================
CREATE TABLE IF NOT EXISTS products (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type               product_type NOT NULL,
  name_ar            TEXT NOT NULL,
  description        TEXT,
  base_price         BIGINT NOT NULL CHECK (base_price >= 0),
  customizable       BOOLEAN NOT NULL DEFAULT FALSE,
  gender_restriction gender,
  image_url          TEXT,
  featured           BOOLEAN NOT NULL DEFAULT FALSE,
  sort               INTEGER NOT NULL DEFAULT 0,
  active             BOOLEAN NOT NULL DEFAULT TRUE,
  wholesaler_only    BOOLEAN NOT NULL DEFAULT FALSE,
  parent_id          UUID REFERENCES products(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Migration 035: optional «السعر قبل الخصم» (compare-at / old price) for storefront discounts.
ALTER TABLE products ADD COLUMN IF NOT EXISTS compare_at_price BIGINT
  CHECK (compare_at_price IS NULL OR compare_at_price >= 0);

CREATE TABLE IF NOT EXISTS product_images (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id);

CREATE TABLE IF NOT EXISTS product_variants (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  color      TEXT,
  material   TEXT,
  size       TEXT,
  price      BIGINT NOT NULL CHECK (price >= 0),
  image_url  TEXT,
  active     BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);

-- =====================================================
-- DESIGNS — student-created sash designs (Fabric.js JSON)
-- Canvas JSON must reference uploaded images by /uploads URL, never inline base64.
-- =====================================================
CREATE TABLE IF NOT EXISTS designs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id            UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  variant_id            UUID REFERENCES product_variants(id) ON DELETE SET NULL,
  sash_color            TEXT,
  embroidery_color      TEXT,
  left_canvas           JSONB,
  right_canvas          JSONB,
  canvas_schema_version SMALLINT NOT NULL DEFAULT 1,
  fabric_version        TEXT,
  logo_url              TEXT,
  extra_image_url       TEXT,
  fonts_used            TEXT[],
  notes                 TEXT,
  completed             BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_designs_student ON designs(student_id);
CREATE INDEX IF NOT EXISTS idx_designs_completed ON designs(completed);

-- =====================================================
-- ORDERS — one active order per student per product (enforced below)
-- =====================================================
CREATE TABLE IF NOT EXISTS orders (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   UUID NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  product_id   UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  variant_id   UUID REFERENCES product_variants(id) ON DELETE SET NULL,
  design_id    UUID REFERENCES designs(id) ON DELETE SET NULL,
  price        BIGINT NOT NULL CHECK (price >= 0),
  -- ⚠️ cost IS NULLABLE AND HAS NO DEFAULT, and `profit` COALESCEs it. This file said
  -- `NOT NULL DEFAULT 0` and `price - cost` until 2026-08-14, while the live table
  -- (measured on prod 2026-08-13, re-measured 2026-08-14) has always been the shape
  -- below. `CREATE TABLE IF NOT EXISTS` never rewrites an existing table, so the drift
  -- was invisible on prod and would only have appeared in a NEW database — where it
  -- silently changes what money means:
  --
  --   · NULL vs 0 is the difference between «no production cost was ever entered» and
  --     «this order cost nothing to make». All 1,497 live retail pieces are the former.
  --     `settledMoney.retail_pieces_costed` counts `cost IS NOT NULL` to decide whether
  --     /admin may print a profit at all; under DEFAULT 0 every retail row looks costed
  --     and the «لم تُدخل تكلفة إنتاج» warning disappears while staying just as true.
  --   · Without the COALESCE, `price - cost` is NULL for every uncosted row, so those
  --     rows vanish from every SUM(profit) instead of contributing their revenue.
  --
  -- Do NOT "fix" this by making the live table match an older version of this file.
  -- (The live columns are INTEGER, not BIGINT — a legacy of the original tables. That
  -- one is benign: per-row values are ~25,000 IQD against an INT4 ceiling of 2.1bn, and
  -- Postgres promotes SUM(integer) to bigint, so no total can overflow either.)
  cost         BIGINT CHECK (cost >= 0),
  profit       BIGINT GENERATED ALWAYS AS (price - COALESCE(cost, 0)) STORED,
  currency     CHAR(3) NOT NULL DEFAULT 'IQD',
  status       order_status NOT NULL DEFAULT 'pending_approval',
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_orders_student ON orders(student_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
-- Serve the admin dashboard (filter by status, sort by date) and per-student lists.
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_student_created ON orders(student_id, created_at DESC);
-- One non-cancelled order per (student, product) when no design is attached.
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_student_product_nodesign
  ON orders(student_id, product_id)
  WHERE design_id IS NULL AND status <> 'cancelled';

-- =====================================================
-- AUDIT LOG
-- =====================================================
CREATE TABLE IF NOT EXISTS audit_log (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  UUID NOT NULL,
  details    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

-- =====================================================
-- NOTIFICATIONS — in-app rows AND the push outbox (migration 077)
-- =====================================================
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title_ar   TEXT NOT NULL,
  body_ar    TEXT,
  link       TEXT,
  read       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read);

-- Push delivery state for the row above. See db/migrations/077_push_notifications.sql for the
-- full reasoning; the short version is that thirteen call sites INSERT notifications and
-- several do it inside a transaction, so the ROW is the queue and backend/lib/pushOutbox.js
-- drains it after commit.
-- 'pending' → never attempted · 'sending' → claimed · 'sent' · 'failed' · 'skipped'.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_state TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS pushed_at  TIMESTAMPTZ;

-- ⚠️ KEEP THIS. This file is re-applied on every `npm run migrate`, against a database that
-- already holds every notification the shop has ever written. Those rows take the 'pending'
-- default from the ALTER above, and without this line the next drain would push all of them
-- to real phones at once. Idempotent and cheap after the first run.
UPDATE notifications SET push_state = 'skipped'
 WHERE push_state = 'pending' AND created_at < now() - INTERVAL '10 minutes';

-- Covers 'sending' too, not just 'pending': the drain's claim query also has to find rows a
-- crashed process left mid-flight, and an index that stops at 'pending' would make that
-- branch a full scan of every notification the shop has ever written.
CREATE INDEX IF NOT EXISTS idx_notifications_push_pending
  ON notifications (created_at) WHERE push_state IN ('pending', 'sending');

-- One row per device+install. `token` is UNIQUE table-wide on purpose: phones get handed on
-- and re-sold here, and the provider reissues the SAME token to the next person who signs in.
-- The upsert in notificationController.registerDevice therefore MOVES the device to its new
-- owner instead of leaving the previous account subscribed to it.
--
-- ⚠️ `user_id` IS NULLABLE SINCE MIGRATION 095: a NULL owner is an anonymous handset that
-- granted notification permission before it ever had an account. Do not restore NOT NULL —
-- see the migration's header for the measurement (165 tokens against 2,249 accounts, and
-- zero for everyone who installed the app without registering).
CREATE TABLE IF NOT EXISTS device_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID REFERENCES users(id) ON DELETE CASCADE,
  token        TEXT NOT NULL UNIQUE,
  platform     TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  -- The ANONYMOUS half of Apple 4.5.4. NOT a duplicate of users.notification_prefs.marketing
  -- (089): that one belongs to a person and follows them onto a new phone, this one belongs to
  -- a handset with no person behind it. lib/pushBroadcast.js applies exactly one per recipient.
  marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(user_id);

-- ⚠️ REPEATED FROM MIGRATION 095 ON PURPOSE, the 077/080 pattern: `CREATE TABLE IF NOT EXISTS`
-- does nothing to a database that already HAS device_tokens, and every deployed database does.
-- Without these two lines `npm run migrate` leaves prod on the old NOT NULL shape and every
-- anonymous registration 500s. Do not tidy them out.
ALTER TABLE device_tokens ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE device_tokens
  ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_device_tokens_anon
  ON device_tokens(last_seen_at) WHERE user_id IS NULL;

-- =====================================================
-- TEMPLATES — pre-made designs per university (P3, scaffold now)
-- =====================================================
CREATE TABLE IF NOT EXISTS design_templates (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  university_name TEXT,
  department      TEXT,
  preview_url     TEXT,
  left_canvas     JSONB,
  right_canvas    JSONB,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- AUTO-UPDATE updated_at trigger
-- =====================================================
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_updated ON users;
CREATE TRIGGER trg_users_updated   BEFORE UPDATE ON users   FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_designs_updated ON designs;
CREATE TRIGGER trg_designs_updated BEFORE UPDATE ON designs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_orders_updated ON orders;
CREATE TRIGGER trg_orders_updated  BEFORE UPDATE ON orders  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================
-- V2 — admin-managed options + role pricing + batches + packages
-- =====================================================
CREATE TABLE IF NOT EXISTS option_groups (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id         UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name_ar            TEXT NOT NULL,
  input_type         option_input NOT NULL DEFAULT 'single_select',
  sort               INTEGER NOT NULL DEFAULT 0,
  required           BOOLEAN NOT NULL DEFAULT FALSE,
  has_image          BOOLEAN NOT NULL DEFAULT FALSE,
  hint_ar            TEXT,
  image_url          TEXT,
  max_select         INTEGER NOT NULL DEFAULT 1,
  gender_restriction gender,
  requires_customer_image BOOLEAN NOT NULL DEFAULT FALSE,
  active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_option_groups_product ON option_groups(product_id);

CREATE TABLE IF NOT EXISTS options (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    UUID NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  label_ar    TEXT NOT NULL,
  price_delta BIGINT NOT NULL DEFAULT 0 CHECK (price_delta >= 0),
  image_url   TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  requires_customer_image BOOLEAN NOT NULL DEFAULT FALSE,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_options_group ON options(group_id);

CREATE TABLE IF NOT EXISTS option_price_roles (
  option_id   UUID NOT NULL REFERENCES options(id) ON DELETE CASCADE,
  role        price_role NOT NULL,
  price_delta BIGINT NOT NULL CHECK (price_delta >= 0),
  PRIMARY KEY (option_id, role)
);

CREATE TABLE IF NOT EXISTS product_price_roles (
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  role       price_role NOT NULL,
  base_price BIGINT NOT NULL CHECK (base_price >= 0),
  PRIMARY KEY (product_id, role)
);

-- Admin can lock a (child) product's option group to a single fixed option.
-- Keyed by the child product_id so inherited (parent) groups can be locked per-child.
CREATE TABLE IF NOT EXISTS product_locked_options (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  group_id   UUID NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  option_id  UUID NOT NULL REFERENCES options(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, group_id)
);
CREATE INDEX IF NOT EXISTS idx_product_locked_options_product ON product_locked_options(product_id);

CREATE TABLE IF NOT EXISTS batches (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar       TEXT NOT NULL,
  wholesaler_id UUID REFERENCES wholesalers(id) ON DELETE SET NULL,
  deadline      TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_batches_wholesaler ON batches(wholesaler_id);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES batches(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_batch ON orders(batch_id);

-- packages must exist BEFORE orders.package_id FK (C1 fix: moved up from below order_items)
CREATE TABLE IF NOT EXISTS packages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar    TEXT NOT NULL,
  role       price_role NOT NULL DEFAULT 'wholesaler',
  price      BIGINT NOT NULL CHECK (price >= 0),
  image_url  TEXT,
  sort       INTEGER NOT NULL DEFAULT 0,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS package_rules (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id          UUID NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  sash_type_option_id UUID NOT NULL REFERENCES options(id) ON DELETE CASCADE,
  UNIQUE (sash_type_option_id)
);

-- Migration 019: VIP package tier (retail premium graduation bundle).
-- VIP is a TIER of `packages`, not a new entity — reuses configurePackage()/listPackages/CRUD.
ALTER TABLE packages ADD COLUMN IF NOT EXISTS is_vip         BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE packages ADD COLUMN IF NOT EXISTS description    TEXT;
ALTER TABLE packages ADD COLUMN IF NOT EXISTS features       JSONB NOT NULL DEFAULT '[]'::jsonb;   -- ordered Arabic perks
ALTER TABLE packages ADD COLUMN IF NOT EXISTS included_items JSONB NOT NULL DEFAULT '[]'::jsonb;   -- "what's inside" checklist
ALTER TABLE packages ADD COLUMN IF NOT EXISTS badge_label    TEXT;                                  -- e.g. VIP / الأفخم
ALTER TABLE packages ADD COLUMN IF NOT EXISTS accent         TEXT;                                  -- hex for badge/halo ONLY
ALTER TABLE packages ADD COLUMN IF NOT EXISTS story_image_url TEXT;                                  -- editorial "story" photo on the VIP page (migration 020)
-- Migration 034: ordered list of photos that auto-rotate on the storefront package card.
ALTER TABLE packages ADD COLUMN IF NOT EXISTS gallery JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_packages_vip ON packages(role, is_vip, active, sort) WHERE active = TRUE;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS package_id UUID REFERENCES packages(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_package ON orders(package_id);

-- Migration 011: checkout_group_id links all orders from a single cart checkout.
-- Single-item checkouts leave this NULL. orders stay separate; we only link them.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS checkout_group_id UUID;
CREATE INDEX IF NOT EXISTS idx_orders_checkout_group ON orders(checkout_group_id);

CREATE TABLE IF NOT EXISTS order_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  group_id       UUID REFERENCES option_groups(id) ON DELETE SET NULL,
  option_id      UUID REFERENCES options(id) ON DELETE SET NULL,
  label_snapshot TEXT NOT NULL,
  price_snapshot BIGINT NOT NULL DEFAULT 0,
  admin_price_snapshot BIGINT NOT NULL DEFAULT 0 CHECK (admin_price_snapshot >= 0),
  qty            INTEGER NOT NULL DEFAULT 1,
  customer_image_url TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

-- Migration 005: product parent-child hierarchy
ALTER TABLE products ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES products(id) ON DELETE SET NULL;

-- Migration 008: wholesaler-only product visibility
ALTER TABLE products ADD COLUMN IF NOT EXISTS wholesaler_only BOOLEAN NOT NULL DEFAULT FALSE;

-- Migration 023: retail-only product visibility flag
ALTER TABLE products ADD COLUMN IF NOT EXISTS retail_only BOOLEAN NOT NULL DEFAULT FALSE;

-- Migration 026: per-product image fit ('cover' crop-to-fill, 'contain' zoom-out-whole)
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_fit TEXT NOT NULL DEFAULT 'cover'
  CHECK (image_fit IN ('cover', 'contain'));

-- Migration 009: per-wholesaler sash side lock.
-- Wholesaler-joined students design only one side; the other (locked) side
-- shows the admin/wholesaler's saved default Fabric JSON, read-only.
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS editable_sash_side TEXT;
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS locked_side_design JSONB;
DO $$ BEGIN
  ALTER TABLE wholesalers
    ADD CONSTRAINT chk_wholesalers_editable_side
    CHECK (editable_sash_side IS NULL OR editable_sash_side IN ('left', 'right'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- =====================================================
-- Migration 010 — multi-role staff + production pipeline + retail cart
-- =====================================================

-- Staff job-type (designer | embroiderer | presser | preparer | manager | digitizer | tailor); NULL for non-staff.
ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_type staff_type;
CREATE INDEX IF NOT EXISTS idx_users_staff_type ON users(staff_type) WHERE staff_type IS NOT NULL;

-- Migration 029: multi-role staff. staff_types[] is the authoritative set of roles a
-- staff member holds; staff_type above is kept in sync as the PRIMARY role (staff_types[1])
-- for backward-compatible single-role reads. Backfill one-element arrays for existing staff.
ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_types staff_type[];
UPDATE users
   SET staff_types = ARRAY[staff_type]::staff_type[]
 WHERE role = 'staff'
   AND staff_type IS NOT NULL
   AND (staff_types IS NULL OR cardinality(staff_types) = 0);

-- Staff order-scope (Migration 011): which order SOURCE a staff member handles —
-- 'retail' (independent students), 'wholesaler' (rep-linked students), or 'both'.
-- An order's source = its student's wholesaler_id (NULL = retail). Manager/admin = all.
DO $$ BEGIN
  CREATE TYPE staff_order_scope AS ENUM ('retail', 'wholesaler', 'both');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE users ADD COLUMN IF NOT EXISTS order_scope staff_order_scope NOT NULL DEFAULT 'both';

-- Individual design approval gate (set by the designer / manager / admin).
-- Migration 037: embroidery/thread color typed text (parallels sash_color).
ALTER TABLE designs ADD COLUMN IF NOT EXISTS embroidery_color TEXT;

ALTER TABLE designs ADD COLUMN IF NOT EXISTS approval_status design_approval_status NOT NULL DEFAULT 'pending';
ALTER TABLE designs ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE designs ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_designs_approval ON designs(approval_status);

-- Retail shopping cart — one active cart per user; items snapshot the configured selections + price.
CREATE TABLE IF NOT EXISTS carts (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id        UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id     UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  design_id      UUID REFERENCES designs(id) ON DELETE SET NULL,  -- set for a designed sash line
  selections     JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{group_id, option_id, qty, customer_image_url}]
  price_snapshot BIGINT NOT NULL CHECK (price_snapshot >= 0),
  qty            INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON cart_items(cart_id);
-- Idempotent upgrade for DBs created before the designed-sash cart line existed.
ALTER TABLE cart_items ADD COLUMN IF NOT EXISTS design_id UUID REFERENCES designs(id) ON DELETE SET NULL;
-- Robe tailoring measurements (فصال الروب) carried per cart line → copied to orders.measurements at checkout.
ALTER TABLE cart_items ADD COLUMN IF NOT EXISTS measurements JSONB;

DROP TRIGGER IF EXISTS trg_carts_updated ON carts;
CREATE TRIGGER trg_carts_updated BEFORE UPDATE ON carts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================
-- Migration 013 — batch: signup fields, embroidery text, robe measurements,
-- production routing flags, staff presence, final design, salary + activity
-- =====================================================

-- Signup: university_name + department already exist; add study schedule + Instagram.
ALTER TABLE students ADD COLUMN IF NOT EXISTS study_type study_type;
ALTER TABLE students ADD COLUMN IF NOT EXISTS instagram_username TEXT;

-- Embroidery options (cap "تطريز القبعة" side/top, robe "تطريز الأكمام"):
-- require a free-text instruction (what to embroider) in addition to an image.
ALTER TABLE option_groups ADD COLUMN IF NOT EXISTS requires_customer_text BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE options       ADD COLUMN IF NOT EXISTS requires_customer_text BOOLEAN NOT NULL DEFAULT FALSE;
-- Student's typed embroidery instruction, snapshotted onto the order line.
ALTER TABLE order_items   ADD COLUMN IF NOT EXISTS customer_text TEXT;

-- Robe tailoring measurements (فصال الروب) in cm — not priced.
-- {shoulder_cm, robe_length_cm, sleeve_length_cm}
ALTER TABLE orders ADD COLUMN IF NOT EXISTS measurements JSONB;

-- Production routing flags, computed at order creation (configureOrder).
--   has_embroidery: order passes through converting + embroidery stages.
--   needs_pressing: order also passes through the pressing stage (sash only).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS has_embroidery BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS needs_pressing BOOLEAN NOT NULL DEFAULT FALSE;
-- Migration 047: embroiderer per-zone checklist progress, keyed by zone key e.g. {"sash_right": true}.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS embroidery_zones JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Migration 036: parallel «الفصال» (tailor) track for retail orders — independent of status.
DO $$ BEGIN
  CREATE TYPE tailor_track_status AS ENUM ('pending', 'done');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tailor_status tailor_track_status NOT NULL DEFAULT 'pending';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tailor_done_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tailor_done_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_tailor_pending ON orders(tailor_status) WHERE tailor_status = 'pending';

-- Migration 044: wholesaler order-approval gate (orthogonal, mirrors tailor_status pattern).
-- NULL = retail / not applicable (always visible to staff).
-- 'pending' = waiting for rep approval. 'approved' = enters staff queue. 'rejected' = sent back.
DO $$ BEGIN
  CREATE TYPE wholesaler_approval_status AS ENUM ('pending','approved','rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wholesaler_approval     wholesaler_approval_status;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wholesaler_approved_at  TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wholesaler_approved_by  UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wholesaler_reject_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_wholesaler_approval ON orders(wholesaler_approval);

-- Migration 055: «إرجاع للطالب» — return a RETAIL order to the student for editing.
-- Orthogonal flag: while TRUE the order leaves the production queue + orders list and the
-- student edits it in /returned-orders; resubmitting via POST /orders/configure clears it.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS returned_to_customer BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS returned_reason      TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS returned_at          TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS returned_by          UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_orders_returned ON orders(returned_to_customer) WHERE returned_to_customer = TRUE;

-- Staff presence: who is actively working on an order (admin monitor + soft lock).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS working_staff_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS working_since TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_orders_working_staff ON orders(working_staff_id) WHERE working_staff_id IS NOT NULL;

-- Final design image uploaded by admin/designer when a design is finished
-- (works for all product types incl. cap/robe where design_id IS NULL).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS final_design_url TEXT;

-- Backfill routing flags for pre-existing orders (best effort):
-- designed sashes get the full embroidery+pressing route; everything else stays flat.
UPDATE orders SET has_embroidery = TRUE, needs_pressing = TRUE
  WHERE design_id IS NOT NULL AND has_embroidery = FALSE AND needs_pressing = FALSE;

-- =====================================================
-- STAFF PAYROLL — base salary + ledger of bonuses/deductions (IQD)
-- =====================================================
CREATE TABLE IF NOT EXISTS staff_salaries (
  user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  base_salary BIGINT NOT NULL DEFAULT 0 CHECK (base_salary >= 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS staff_salary_transactions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       salary_txn_type NOT NULL,
  amount     BIGINT NOT NULL CHECK (amount >= 0),
  reason_ar  TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_id   UUID,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  delete_reason_ar TEXT
);
ALTER TABLE staff_salary_transactions ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE staff_salary_transactions ADD COLUMN IF NOT EXISTS source_id UUID;
ALTER TABLE staff_salary_transactions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE staff_salary_transactions ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE staff_salary_transactions ADD COLUMN IF NOT EXISTS delete_reason_ar TEXT;
CREATE INDEX IF NOT EXISTS idx_salary_txn_user ON staff_salary_transactions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_salary_txn_active_user ON staff_salary_transactions(user_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- =====================================================
-- STAFF ACTIVITY LOG — auto-recorded production actions (advance/revert/claim)
-- =====================================================
-- ⚠️ `user_id` IS NULLABLE, AND NULL MEANS «THE SYSTEM, NOT A PERSON» (migration 101).
-- Every writer in the app passes `req.user.id`; the only NULLs are route corrections made by a
-- migration, which must not name a worker. Readers already cope: the stage-history query LEFT
-- JOINs `users`, and every per-person reader (payroll goals, the staff activity feed,
-- staffPresence) filters `WHERE user_id = $1`, which NULL can never match. Restoring NOT NULL
-- would force those rows to borrow somebody's name — the exact blame this table's own card
-- exists to prevent.
CREATE TABLE IF NOT EXISTS staff_activity_log (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  action     TEXT NOT NULL,
  order_id   UUID REFERENCES orders(id) ON DELETE SET NULL,
  from_stage TEXT,
  to_stage   TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- The table predates the rule above on every existing database, so relax it here too — CREATE
-- TABLE IF NOT EXISTS never touches a table that already exists.
ALTER TABLE staff_activity_log ALTER COLUMN user_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_staff_activity_user ON staff_activity_log(user_id, created_at DESC);

-- =====================================================
-- STAFF GOALS — incentive targets (e.g. "complete 15 orders before tomorrow").
-- Progress = completed production actions (advance/approve_design) within the window.
-- The bonus_amount is auto-awarded as a salary 'bonus' transaction once the target is hit.
-- =====================================================
CREATE TABLE IF NOT EXISTS staff_goals (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_ar     TEXT,
  target_count INTEGER NOT NULL CHECK (target_count > 0),
  bonus_amount BIGINT NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0),
  deadline     TIMESTAMPTZ NOT NULL,
  awarded      BOOLEAN NOT NULL DEFAULT FALSE,
  awarded_at   TIMESTAMPTZ,
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_goals_user ON staff_goals(user_id, created_at DESC);

-- =====================================================
-- PAYOUT DESTINATIONS — SuperQi Mastercard + manual admin transfer log
-- =====================================================
-- No banking API is used. Recipients save a 16-digit card number; an admin
-- transfers externally and records the completed manual transfer for audit.
CREATE TABLE IF NOT EXISTS payout_accounts (
  user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider         TEXT NOT NULL DEFAULT 'superqi_mastercard'
    CHECK (provider = 'superqi_mastercard'),
  card_number      TEXT NOT NULL CHECK (card_number ~ '^[0-9]{16}$'),
  account_number   TEXT CONSTRAINT payout_accounts_account_number_format
    CHECK (account_number IS NULL OR account_number ~ '^[0-9]{1,24}$'),
  cardholder_name  TEXT CHECK (cardholder_name IS NULL OR char_length(cardholder_name) <= 120),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by       UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS manual_payouts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recipient_kind        TEXT NOT NULL
    CHECK (recipient_kind IN ('staff', 'tailor', 'workshop')),
  source_id             UUID NOT NULL,
  amount                BIGINT NOT NULL CHECK (amount > 0),
  card_number_snapshot  TEXT NOT NULL CHECK (card_number_snapshot ~ '^[0-9]{16}$'),
  account_number_snapshot TEXT CONSTRAINT manual_payouts_account_number_snapshot_format
    CHECK (account_number_snapshot IS NULL OR account_number_snapshot ~ '^[0-9]{1,24}$'),
  note                  TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  paid_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_manual_payouts_recipient
  ON manual_payouts(recipient_kind, source_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_manual_payouts_user
  ON manual_payouts(user_id, paid_at DESC);

-- 073: SuperQi account number beside the 16-digit card. Nullable in the DB because
-- rows written before 073 hold only a card; "both required" is enforced on every
-- save by payoutController.validateAccountBody.
-- 074: no fixed length — real account numbers are 9, 10 and 12 digits. The 24 cap
-- is a storage guard, not a format rule.
ALTER TABLE payout_accounts ADD COLUMN IF NOT EXISTS account_number TEXT;
ALTER TABLE payout_accounts DROP CONSTRAINT IF EXISTS payout_accounts_account_number_format;
ALTER TABLE payout_accounts ADD CONSTRAINT payout_accounts_account_number_format
  CHECK (account_number IS NULL OR account_number ~ '^[0-9]{1,24}$');

ALTER TABLE manual_payouts ADD COLUMN IF NOT EXISTS account_number_snapshot TEXT;
ALTER TABLE manual_payouts DROP CONSTRAINT IF EXISTS manual_payouts_account_number_snapshot_format;
ALTER TABLE manual_payouts ADD CONSTRAINT manual_payouts_account_number_snapshot_format
  CHECK (account_number_snapshot IS NULL OR account_number_snapshot ~ '^[0-9]{1,24}$');

-- =====================================================
-- STAFF ATTENDANCE — بصمة الموظفين
-- Admin controls the required shift window, grace minutes, per-minute late
-- penalty marker, and shop verification requirements (network/GPS/both/none).
-- Attendance is intentionally separate from payroll; late markers do not create
-- salary transactions.
-- Times are stored UTC as timestamps on records and displayed in Asia/Baghdad.
-- =====================================================
CREATE TABLE IF NOT EXISTS staff_attendance_settings (
  id                         BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  start_time                 TIME NOT NULL DEFAULT '09:00',
  end_time                   TIME NOT NULL DEFAULT '18:00',
  grace_minutes              INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes >= 0),
  deduction_per_minute       BIGINT NOT NULL DEFAULT 0 CHECK (deduction_per_minute >= 0),
  verification_mode          TEXT NOT NULL DEFAULT 'none'
    CHECK (verification_mode IN ('none', 'network', 'location', 'both', 'network_or_location')),
  allowed_ip_ranges          TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  shop_latitude              DOUBLE PRECISION,
  shop_longitude             DOUBLE PRECISION,
  shop_radius_meters         INTEGER NOT NULL DEFAULT 120 CHECK (shop_radius_meters > 0),
  timezone                   TEXT NOT NULL DEFAULT 'Asia/Baghdad',
  -- migration 075: monthly الخروج المؤقت allowance (10 hours)
  break_monthly_minutes      INTEGER NOT NULL DEFAULT 600 CHECK (break_monthly_minutes >= 0),
  updated_by                 UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE staff_attendance_settings
  ADD COLUMN IF NOT EXISTS break_monthly_minutes INTEGER NOT NULL DEFAULT 600
    CHECK (break_monthly_minutes >= 0);
INSERT INTO staff_attendance_settings (id)
VALUES (TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS staff_attendance_user_settings (
  user_id                    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  start_time                 TIME NOT NULL,
  end_time                   TIME NOT NULL,
  grace_minutes              INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes >= 0),
  deduction_per_minute       BIGINT NOT NULL DEFAULT 0 CHECK (deduction_per_minute >= 0),
  attendance_required        BOOLEAN NOT NULL DEFAULT TRUE,
  -- migration 075: NULL = inherit the global الخروج المؤقت allowance
  break_monthly_minutes      INTEGER CHECK (break_monthly_minutes IS NULL OR break_monthly_minutes >= 0),
  updated_by                 UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE staff_attendance_user_settings
  ADD COLUMN IF NOT EXISTS break_monthly_minutes INTEGER
    CHECK (break_monthly_minutes IS NULL OR break_monthly_minutes >= 0);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_user_settings_updated
  ON staff_attendance_user_settings(updated_at DESC);

-- =====================================================
-- Migration 093 — دوام الأسبوع + الإجازات.
-- Before this, `staff_attendance_settings` held ONE start/end pair for all seven days and
-- `checkIn` computed lateness against it every day, so every Friday check-in (the shop opens
-- 3 م) was recorded ~6 hours late. Resolution order lives in ONE place, lib/staffSchedule.js.
-- ⚠️ `weekday` is POSTGRES EXTRACT(DOW) numbering — 0 = الأحد … 6 = السبت, so الجمعة is 5.
-- =====================================================
CREATE TABLE IF NOT EXISTS staff_schedule_days (
  weekday    SMALLINT PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  start_time TIME NOT NULL,
  end_time   TIME NOT NULL,
  is_off     BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- ⚠️ ON CONFLICT DO NOTHING is load-bearing. THIS file is what `npm run migrate` applies on
-- every deploy (scripts/deploy.sh), so without the guard every deploy would silently undo the
-- owner's edited hours. Do not "tidy" it out — same trap as 077's and 080's repeated backfill.
INSERT INTO staff_schedule_days (weekday, start_time, end_time, is_off) VALUES
  (0, '09:00', '22:00', FALSE),
  (1, '09:00', '22:00', FALSE),
  (2, '09:00', '22:00', FALSE),
  (3, '09:00', '22:00', FALSE),
  (4, '09:00', '22:00', FALSE),
  (5, '15:00', '00:00', FALSE),   -- الجمعة — crosses midnight
  (6, '09:00', '22:00', FALSE)
ON CONFLICT (weekday) DO NOTHING;

CREATE TABLE IF NOT EXISTS staff_holidays (
  work_date  DATE PRIMARY KEY,
  label_ar   TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_staff_holidays_date ON staff_holidays(work_date DESC);

CREATE TABLE IF NOT EXISTS staff_attendance_records (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date                  DATE NOT NULL,
  check_in_at                TIMESTAMPTZ,
  check_out_at               TIMESTAMPTZ,
  expected_start_time        TIME NOT NULL,
  expected_end_time          TIME NOT NULL,
  grace_minutes              INTEGER NOT NULL DEFAULT 15,
  late_minutes               INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  deduction_amount           BIGINT NOT NULL DEFAULT 0 CHECK (deduction_amount >= 0),
  deduction_transaction_id   UUID REFERENCES staff_salary_transactions(id) ON DELETE SET NULL,
  verification_mode          TEXT NOT NULL DEFAULT 'none',
  network_ok                 BOOLEAN NOT NULL DEFAULT FALSE,
  location_ok                BOOLEAN NOT NULL DEFAULT FALSE,
  verified                   BOOLEAN NOT NULL DEFAULT FALSE,
  check_in_ip                TEXT,
  check_out_ip               TEXT,
  latitude                   DOUBLE PRECISION,
  longitude                  DOUBLE PRECISION,
  location_accuracy_meters   DOUBLE PRECISION,
  distance_meters            DOUBLE PRECISION,
  status                     TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present', 'late', 'missing_checkout', 'overridden')),
  admin_note_ar              TEXT,
  overridden_by              UUID REFERENCES users(id) ON DELETE SET NULL,
  overridden_at              TIMESTAMPTZ,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_date ON staff_attendance_records(work_date DESC);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_user ON staff_attendance_records(user_id, work_date DESC);

-- =====================================================
-- Migration 075 — الخروج المؤقت (temporary leave during the shift)
-- Money rule lives in backend/lib/attendanceBreak.js:
--   the monthly balance always decrements by the FULL real minutes of a break
--   free     = approved ? min(minutes, remaining_before_this_break) : 0
--   deducted = minutes - free
--   amount   = deducted * deduction_per_minute  (frozen on the row at return time)
-- =====================================================
CREATE TABLE IF NOT EXISTS staff_attendance_breaks (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attendance_id             UUID NOT NULL REFERENCES staff_attendance_records(id) ON DELETE CASCADE,
  work_date                 DATE NOT NULL,
  month_key                 TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  reason_ar                 TEXT,
  requested_minutes         INTEGER CHECK (requested_minutes IS NULL OR requested_minutes > 0),
  requested_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at                   TIMESTAMPTZ,
  returned_at               TIMESTAMPTZ,
  minutes                   INTEGER NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  state                     TEXT NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested', 'out', 'returned', 'cancelled')),
  approval                  TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval IN ('pending', 'approved', 'rejected')),
  left_without_approval     BOOLEAN NOT NULL DEFAULT FALSE,
  decided_by                UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at                TIMESTAMPTZ,
  decision_note_ar          TEXT,
  free_minutes              INTEGER NOT NULL DEFAULT 0 CHECK (free_minutes >= 0),
  deducted_minutes          INTEGER NOT NULL DEFAULT 0 CHECK (deducted_minutes >= 0),
  deduction_per_minute      BIGINT NOT NULL DEFAULT 0 CHECK (deduction_per_minute >= 0),
  deduction_amount          BIGINT NOT NULL DEFAULT 0 CHECK (deduction_amount >= 0),
  deduction_transaction_id  UUID REFERENCES staff_salary_transactions(id) ON DELETE SET NULL,
  auto_closed               BOOLEAN NOT NULL DEFAULT FALSE,
  admin_note_ar             TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- One live break per worker, enforced by the DB and not just by a JS check.
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_break_open
  ON staff_attendance_breaks(user_id)
  WHERE state IN ('requested', 'out');
CREATE INDEX IF NOT EXISTS idx_attendance_break_month
  ON staff_attendance_breaks(user_id, month_key);
CREATE INDEX IF NOT EXISTS idx_attendance_break_date
  ON staff_attendance_breaks(work_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_break_record
  ON staff_attendance_breaks(attendance_id);
CREATE INDEX IF NOT EXISTS idx_attendance_break_pending
  ON staff_attendance_breaks(requested_at DESC)
  WHERE approval = 'pending' AND state <> 'cancelled';

-- =====================================================
-- Migration 021 — Full-set packages (طقم التخرج الكامل) + checkout intake groups
-- Full-set is a TIER of `packages` (like VIP): one retail price for روب + قبعة + وشاح,
-- ordered through the structured form wizard (the Instagram-form path).
-- =====================================================
ALTER TABLE packages ADD COLUMN IF NOT EXISTS is_full_set BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_packages_full_set ON packages(role, is_full_set, active, sort) WHERE active = TRUE;

-- Intake data per checkout BUNDLE (shared by the 3 linked orders): delivery address,
-- two phones, event date (حفلة), deposit (واصل). orders.checkout_group_id (plain UUID,
-- migration 011) points here only for full-set orders; legacy cart bundles have no row,
-- so there is no FK — always LEFT JOIN.
CREATE TABLE IF NOT EXISTS checkout_groups (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name      TEXT NOT NULL,            -- الاسم الكامل كما يُطرز/يُسلّم
  instagram_username TEXT,                     -- يوزر الانستا (بدون @)
  phone_primary      TEXT NOT NULL,            -- رقم أول (عراقي 07xxxxxxxxx)
  phone_secondary    TEXT,                     -- رقم ثاني
  governorate        TEXT,                     -- المحافظة
  area_details       TEXT,                     -- القضاء/الناحية + أقرب نقطة دالة
  event_date         DATE,                     -- تاريخ الحفلة — يحدد أولوية الإنتاج
  deposit            BIGINT NOT NULL DEFAULT 0 CHECK (deposit >= 0),  -- العربون المستلم
  notes              TEXT,                     -- ملاحظات عامة (مثل: عرض الوشاح ١٤-١٥ سم)
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS trg_checkout_groups_updated ON checkout_groups;
CREATE TRIGGER trg_checkout_groups_updated BEFORE UPDATE ON checkout_groups FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX IF NOT EXISTS idx_checkout_groups_event ON checkout_groups(event_date);

-- Migration 022 — package composition: admin picks the exact products a package bundles
-- (full-set طقم: one robe + one cap + one sash chosen from the catalog).
CREATE TABLE IF NOT EXISTS package_products (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id UUID NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  UNIQUE (package_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_package_products_pkg ON package_products(package_id);

-- Migration 024: admin-editable customer text prompt per group / option
-- When requires_customer_text is TRUE, this prompt is shown to the student
-- instead of the hardcoded "اكتب تفاصيل التطريز" label.
ALTER TABLE option_groups ADD COLUMN IF NOT EXISTS customer_text_prompt_ar TEXT;
ALTER TABLE options       ADD COLUMN IF NOT EXISTS customer_text_prompt_ar TEXT;

-- Migration 025: admin-editable placeholder (example) inside the customer text box.
ALTER TABLE option_groups ADD COLUMN IF NOT EXISTS customer_text_placeholder_ar TEXT;

-- Migration 092 — hide an option group from one price audience. NULL = everyone.
-- ⚠️ A rep-linked student's price role is 'wholesaler' (priceRoleForUser), so 'retail' here
-- means «الطلاب العاديين فقط». Enforced in TWO places on purpose — catalogController hides
-- it, orderController refuses it — because hiding alone still accepts a hand-posted group_id.
ALTER TABLE option_groups ADD COLUMN IF NOT EXISTS price_role_restriction price_role;

-- Migration 096 — «صورة الشال»/«صورة القبعة» are PRODUCT PICKERS, not embroidery.
-- FALSE keeps an order OFF التصميم/التطريز; NULL = unset = treated as TRUE, so no existing
-- group changes behaviour. ⚠️ The seed fills NULLs ONLY — this file is re-applied on every
-- deploy, and an unguarded UPDATE would silently revert an admin's later edit (the 093 trap).
-- Full reasoning, and the 468 shawl orders that were stranded by the old rule, in
-- db/migrations/096_option_group_is_embroidery.sql.
ALTER TABLE option_groups ADD COLUMN IF NOT EXISTS is_embroidery BOOLEAN;
UPDATE option_groups SET is_embroidery = FALSE
 WHERE is_embroidery IS NULL AND name_ar IN ('صورة الشال', 'صورة القبعة');
ALTER TABLE options       ADD COLUMN IF NOT EXISTS customer_text_placeholder_ar TEXT;

-- Migration 027: wholesaler carries جامعة/قسم; students inherit them on join.
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS university_name TEXT;
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS department      TEXT;

-- Migration 039: per-wholesaler «لون التطريز» (embroidery/thread color).
-- Null/empty = not set → full-set orders carry NO لون التطريز spec line.
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS embroidery_color TEXT;

-- Migration 033: delivery confirmation details captured at «تأكيد التسليم».
-- 'delivery' = توصيل بعنوان ورقم · 'pickup' = استلام من المحل.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_method TEXT
  CHECK (delivery_method IS NULL OR delivery_method IN ('delivery', 'pickup'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_name   TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_phone   TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_notes   TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_by     UUID REFERENCES users(id) ON DELETE SET NULL;

-- ── 111: «طلبك جاهز للاستلام» is sent ONCE per set ───────────────────────────────────────
-- ⚠️ THE BACKFILL LIVES INSIDE THE `IF NOT EXISTS` BRANCH ON PURPOSE. This file is applied on
-- EVERY deploy by scripts/deploy.sh, and NULL here means «this student has not been told yet».
-- A bare `UPDATE ... WHERE ready_notified_at IS NULL AND status IN ('ready','delivered')`
-- would read as idempotent and would instead silently SWALLOW the notification for every set
-- that reached ready between two deploys. Keyed on the column's own creation it runs once,
-- ever. Same shape of trap as the 2026-09-12 pressing-revert incident; see
-- db/migrations/111_order_ready_notified.sql for the full reasoning.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'orders' AND column_name = 'ready_notified_at'
  ) THEN
    ALTER TABLE orders ADD COLUMN ready_notified_at TIMESTAMPTZ;
    UPDATE orders SET ready_notified_at = now()
     WHERE status IN ('ready', 'delivered');
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_orders_delivered ON orders(delivered_at DESC) WHERE status = 'delivered';

-- Migration 038: generic key/value settings store for admin-controlled site config.
-- One well-known key: 'discount_popup' — see migration 038_site_settings.sql for shape.
CREATE TABLE IF NOT EXISTS site_settings (
  key        TEXT         PRIMARY KEY,
  value      JSONB        NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Migration 056: first-party storefront visit tracking (TV board «الزيارات الآن»).
-- No third-party analytics / no cookies; ≤1 row per session per 5 min, board counts
-- DISTINCT session_id in the last 30 min. See 056_site_visits.sql.
CREATE TABLE IF NOT EXISTS site_visits (
  id          BIGSERIAL PRIMARY KEY,
  session_id  TEXT NOT NULL,
  path        TEXT,
  -- 'android' | 'ios' | 'web'. NULL means «written before migration 110» and must never be
  -- read as 'web' — see that migration's header.
  platform    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- ⚠️ Migration 110, repeated here on purpose (the 077/080 pattern): CREATE TABLE IF NOT EXISTS
-- adds nothing to the table prod already has, so THIS is the statement that actually runs on a
-- deploy. Idempotent, and it invents no data.
ALTER TABLE site_visits ADD COLUMN IF NOT EXISTS platform TEXT;
CREATE INDEX IF NOT EXISTS site_visits_platform_idx ON site_visits (created_at DESC, platform);
CREATE INDEX IF NOT EXISTS idx_site_visits_created_at ON site_visits (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_visits_session_created ON site_visits (session_id, created_at DESC);

-- Migration 049: maintenance-mode flag — { active, message_ar }. active=true → home page "/" shows the message.
INSERT INTO site_settings (key, value)
VALUES (
  'maintenance_mode',
  jsonb_build_object('active', false, 'message_ar', 'الموقع قيد الصيانة')
)
ON CONFLICT (key) DO NOTHING;

-- Migration 043: admin calligraphy batch tool — one row per name-plate, grouped by job_id.
DO $$ BEGIN
  CREATE TYPE calligraphy_source AS ENUM ('typed','wholesaler','txt');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Migration 069: retail (تجزئة) plates — reviewed per student before generation.
DO $$ BEGIN
  ALTER TYPE calligraphy_source ADD VALUE IF NOT EXISTS 'retail';
EXCEPTION WHEN undefined_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE calligraphy_status AS ENUM ('pending','done','failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Migration 045: per-plate embroidery zone (front / back / cap).
-- Migration 065 adds 'cap_side' («تطريز القبعة من الجانب»).
DO $$ BEGIN
  CREATE TYPE calligraphy_variant AS ENUM ('front','back','cap','cap_side');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE calligraphy_variant ADD VALUE IF NOT EXISTS 'cap_side';

CREATE TABLE IF NOT EXISTS calligraphy_plates (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        UUID NOT NULL,
  wholesaler_id UUID REFERENCES wholesalers(id) ON DELETE SET NULL,
  student_id    UUID REFERENCES students(id)    ON DELETE SET NULL,
  order_item_id UUID REFERENCES order_items(id) ON DELETE SET NULL,
  source        calligraphy_source NOT NULL,
  render_text   TEXT NOT NULL,
  element_text  TEXT,
  variant       calligraphy_variant NOT NULL DEFAULT 'front',
  status        calligraphy_status NOT NULL DEFAULT 'pending',
  model         TEXT,
  cost_usd      NUMERIC(10,5) NOT NULL DEFAULT 0,
  sheet_path    TEXT,
  plate_path    TEXT,
  error         TEXT,
  linked_at     TIMESTAMPTZ,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_calligraphy_job     ON calligraphy_plates(job_id);
CREATE INDEX IF NOT EXISTS idx_calligraphy_student ON calligraphy_plates(student_id);
CREATE INDEX IF NOT EXISTS idx_calligraphy_status  ON calligraphy_plates(status);
CREATE INDEX IF NOT EXISTS idx_calligraphy_orderitem ON calligraphy_plates(order_item_id);

-- Migration 080: «إعادة التوليد» was uncapped — each press bought a fresh image on the same
-- plate row with nothing recording how many had been spent. cost_usd already accumulated;
-- this counts the presses so calligraphyController.reroll can refuse the eleventh.
ALTER TABLE calligraphy_plates ADD COLUMN IF NOT EXISTS reroll_count INTEGER NOT NULL DEFAULT 0;

-- Migration 082: the reroll geometry anchor. Rerolls used to match the plate they were about
-- to overwrite, so ink height was monotone non-increasing across presses (the "ratchet") —
-- this pins the FIRST generated plate as the permanent reference. The backfill is repeated
-- here on purpose, exactly like 077's and 080's: this is the file `npm run migrate` applies to
-- a database that already holds rerolled plates. Do not tidy it out.
ALTER TABLE calligraphy_plates ADD COLUMN IF NOT EXISTS original_plate_path TEXT;
UPDATE calligraphy_plates
   SET original_plate_path = plate_path
 WHERE original_plate_path IS NULL AND plate_path IS NOT NULL;

-- Migration 082: one row per paid calligraphy image ('sheet' | 'reroll' | 'element').
-- cost_usd on the plates cannot serve as a daily ledger (rerolls add money to rows created
-- weeks earlier; elements stored their cost nowhere), and the feature had no daily ceiling at
-- all — lib/calligraphySpend.js reads the last 24h of this table and refuses the next
-- generation past CALLIG_DAILY_USD_MAX.
CREATE TABLE IF NOT EXISTS calligraphy_spend_log (
  id         BIGSERIAL PRIMARY KEY,
  kind       TEXT NOT NULL,
  cost_usd   NUMERIC(10,5) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_callig_spend_created ON calligraphy_spend_log(created_at);

-- Migration 083: the per-plate style knob («مد الحروف» · «خط أعرض» · «بدون زخرفة»).
-- NULL = the shop default. Values are ids from backend/lib/calligraphyStyles.js, NEVER free
-- text — nothing a student typed may reach the image prompt. The column exists so the batcher
-- can group pending plates by (variant, style): one sheet is one style, which is what keeps ten
-- styled names on ONE $0.10 image instead of ten private ones, and what stops the cross-job
-- hitchhiker top-up from mixing styles into a single (ruined, already paid for) sheet.
ALTER TABLE calligraphy_plates ADD COLUMN IF NOT EXISTS style TEXT;
CREATE INDEX IF NOT EXISTS idx_callig_plates_pending_batch
  ON calligraphy_plates (variant, style, created_at)
  WHERE status = 'pending';

-- Migration 112: the ornament dial (none·light·medium·rich, NULL = zone default) and the
-- student's photo as a style reference. Nullable, no backfill — see the migration's header.
ALTER TABLE calligraphy_plates ADD COLUMN IF NOT EXISTS ornament TEXT;
ALTER TABLE calligraphy_plates ADD COLUMN IF NOT EXISTS ref_image_url TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calligraphy_plates_ornament_chk') THEN
    ALTER TABLE calligraphy_plates ADD CONSTRAINT calligraphy_plates_ornament_chk
      CHECK (ornament IS NULL OR ornament IN ('none', 'light', 'medium', 'rich'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------
-- Migration 080: the calligraphy plate gets its OWN column on order_items.
--
-- `customer_image_url` used to hold two different things under one name — the reference photo
-- the STUDENT uploaded, and the plate the generator produced — and autoLinkPlate wrote it
-- unconditionally, so every generate/reroll/compose deleted the photo. 459 prod lines were
-- overwritten across 628 link events before this landed. Full reasoning in
-- db/migrations/080_calligraphy_plate_column.sql.
--
-- ⚠️ THE BACKFILL BELOW IS REPEATED FROM THE MIGRATION ON PURPOSE, exactly like 077's
-- push_state backfill. `npm run migrate` applies THIS file to a production database that
-- already carries the damaged rows; without the UPDATE the ALTER lands, the new column stays
-- empty, and every reader keeps showing a machine plate labelled as the student's photo.
-- It fires only when the value is EXACTLY equal to a plate_path this line's own
-- calligraphy_plates row recorded, so a surviving photo can never match it. Do not tidy it out.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS plate_image_url TEXT;

UPDATE order_items oi
   SET plate_image_url    = oi.customer_image_url,
       customer_image_url = NULL
  FROM calligraphy_plates cp
 WHERE cp.order_item_id = oi.id
   AND cp.plate_path IS NOT NULL
   AND cp.plate_path = oi.customer_image_url
   AND oi.plate_image_url IS NULL;

-- =====================================================
-- WORKSHOP (الورشة / Team B) — direct piecework production + wage ledger.
-- Does NOT touch orders / the Team-A pipeline. See db/migrations/060_workshop.sql for the
-- full rationale. Workers reuse `users` with role 'worker' (secret-URL portal, no OTP).
-- =====================================================
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'worker';

CREATE TABLE IF NOT EXISTS workshop_workers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  is_lead    BOOLEAN NOT NULL DEFAULT FALSE,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workshop_piece_rates (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation  TEXT NOT NULL,
  product    TEXT NOT NULL,
  audience   TEXT NOT NULL DEFAULT 'wholesale' CHECK (audience IN ('wholesale','retail')),
  amount     BIGINT NOT NULL DEFAULT 0 CHECK (amount >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);
-- Migration 072: a rate is identified by job AND customer type.
ALTER TABLE workshop_piece_rates ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'wholesale'
  CHECK (audience IN ('wholesale','retail'));
ALTER TABLE workshop_piece_rates DROP CONSTRAINT IF EXISTS workshop_piece_rates_operation_product_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_workshop_rate ON workshop_piece_rates(operation, product, audience);

-- Fresh/demo databases get useful example rates for BOTH audiences; existing
-- admin-edited values win. Retail seeds match wholesale until an admin sets the
-- real retail wages.
INSERT INTO workshop_piece_rates (operation, product, audience, amount)
VALUES
  ('cut','robe','wholesale',500), ('overlock','robe','wholesale',750), ('robe_sew','robe','wholesale',1500),
  ('cut','cap','wholesale',250), ('cap_sew','cap','wholesale',750),
  ('cut','shawl','wholesale',250), ('shawl_close','shawl','wholesale',500), ('american_shawl','shawl','wholesale',1000),
  ('cut','sash','wholesale',250), ('shawl_close','sash','wholesale',500),
  ('cut','robe','retail',500), ('overlock','robe','retail',750), ('robe_sew','robe','retail',1500),
  ('cut','cap','retail',250), ('cap_sew','cap','retail',750),
  ('cut','shawl','retail',250), ('shawl_close','shawl','retail',500), ('american_shawl','shawl','retail',1000),
  ('cut','sash','retail',250), ('shawl_close','sash','retail',500),
  -- Migration 091 — «مسطرة», cap only. Seeded at 0 on purpose: an admin must type the real
  -- wage at /admin/workshop → أسعار القطع. Both audiences are 0, so the retail-alignment
  -- UPDATE below is a no-op for this pair rather than a silent misprice.
  ('ruler','cap','wholesale',0), ('ruler','cap','retail',0)
ON CONFLICT (operation, product, audience) DO NOTHING;

-- A database that already held admin-edited wholesale rates when `audience` was added
-- gets its retail rows from the seed above — i.e. the SEED defaults, not that shop's real
-- wholesale amounts. That silently misprices retail work (prod had overlock 300 / robe_sew
-- 1000 against seed defaults of 750 / 1500). Migration 072 copies wholesale→retail
-- dynamically, but `scripts/deploy.sh` runs `npm run migrate`, which applies THIS FILE and
-- never the numbered migrations — so the correction has to live here.
--
-- Aligns a retail rate to its wholesale twin only while no admin has ever set it
-- (`upsertRate` stamps `updated_by`; the seed leaves it NULL). Once the admin enters a real
-- retail wage this stops touching that row forever. Idempotent — safe on every deploy.
UPDATE workshop_piece_rates r
   SET amount = w.amount
  FROM workshop_piece_rates w
 WHERE r.audience = 'retail'
   AND r.updated_by IS NULL
   AND w.audience = 'wholesale'
   AND w.operation = r.operation
   AND w.product   = r.product
   AND r.amount   <> w.amount;

CREATE TABLE IF NOT EXISTS workshop_production_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id UUID NOT NULL REFERENCES workshop_workers(id) ON DELETE CASCADE,
  product TEXT NOT NULL, operation TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  rate BIGINT NOT NULL CHECK (rate >= 0), amount BIGINT NOT NULL CHECK (amount >= 0),
  work_date DATE NOT NULL DEFAULT CURRENT_DATE, note TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE workshop_production_entries ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'wholesale'
  CHECK (audience IN ('wholesale','retail'));
CREATE INDEX IF NOT EXISTS idx_workshop_production_worker ON workshop_production_entries(worker_id, work_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS workshop_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id UUID NOT NULL REFERENCES workshop_workers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('bonus','deduction')),
  amount BIGINT NOT NULL CHECK (amount > 0), reason TEXT NOT NULL,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workshop_adjustments_worker ON workshop_adjustments(worker_id, entry_date DESC, created_at DESC);

-- =====================================================
-- DESIGN TEAM — first-stage retail design support only.
-- Helpers are intentionally a separate `design_helper` role rather than staff:
-- they must not inherit attendance, payroll, checkout/money, or the general
-- production console. See db/migrations/062_design_team.sql for the rationale.
-- =====================================================
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'design_helper';

DO $$ BEGIN
  CREATE TYPE design_team_member_role AS ENUM ('lead', 'helper');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE design_team_task_status AS ENUM ('open', 'ready');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS design_teams (
  id           BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  name_ar      TEXT NOT NULL DEFAULT 'أيادي التصميم',
  helper_limit SMALLINT NOT NULL DEFAULT 2 CHECK (helper_limit = 2),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO design_teams (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;
UPDATE design_teams SET name_ar = 'أيادي التصميم' WHERE id = TRUE;

CREATE TABLE IF NOT EXISTS design_team_members (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id     BOOLEAN NOT NULL DEFAULT TRUE REFERENCES design_teams(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  member_role design_team_member_role NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_design_team_members_team_active
  ON design_team_members(team_id, active, member_role);
CREATE UNIQUE INDEX IF NOT EXISTS uq_design_team_active_lead
  ON design_team_members(team_id)
  WHERE active = TRUE AND member_role = 'lead';

CREATE TABLE IF NOT EXISTS design_team_tasks (
  order_id      UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  team_id       BOOLEAN NOT NULL DEFAULT TRUE REFERENCES design_teams(id) ON DELETE CASCADE,
  status        design_team_task_status NOT NULL DEFAULT 'open',
  note          TEXT,
  assigned_to   UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at   TIMESTAMPTZ,
  ready_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  ready_at      TIMESTAMPTZ,
  resolved_at   TIMESTAMPTZ,
  updated_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_design_team_tasks_status
  ON design_team_tasks(team_id, status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_design_teams_updated ON design_teams;
CREATE TRIGGER trg_design_teams_updated
  BEFORE UPDATE ON design_teams FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_design_team_members_updated ON design_team_members;
CREATE TRIGGER trg_design_team_members_updated
  BEFORE UPDATE ON design_team_members FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_design_team_tasks_updated ON design_team_tasks;
CREATE TRIGGER trg_design_team_tasks_updated
  BEFORE UPDATE ON design_team_tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 070: رف التجهيز — per-student staging bins between الكوي and التجهيز.
--
-- WHY: pieces of one student's order do NOT finish together. Caps/robes/shawls are plain
-- and arrive at التجهيز early; the وشاح must pass التصميم → التطريز → الكوي and arrives last.
-- So robes and caps physically WAIT for the sash. This shelf is that waiting room.
--
-- Retail only (students.wholesaler_id IS NULL) — rep/دفعة pieces are handled بالجملة and
-- never get a bin. Config is per-SECTION so one shelf may mix modes: shelf C is 6 exclusive
-- cap bins + 1 SHARED شال bin. Spec: docs/superpowers/specs/2026-07-21-preparation-shelf-design.md

DO $$ BEGIN
  CREATE TYPE shelf_mode AS ENUM ('exclusive', 'shared');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS shelf_sections (
  id           SERIAL PRIMARY KEY,
  shelf_code   TEXT       NOT NULL,
  piece_type   TEXT       NOT NULL,
  label_ar     TEXT       NOT NULL,
  slot_count   INT        NOT NULL CHECK (slot_count >= 0),
  max_per_slot INT,                      -- NULL = unlimited (shared bins)
  mode         shelf_mode NOT NULL DEFAULT 'exclusive',
  sort_order   INT        NOT NULL,
  UNIQUE (shelf_code, sort_order)
);

-- A bin = one OPEN occupancy row on a physical slot. Exclusive bins carry the one student
-- who owns them; shared bins carry NULL. Rows are NEVER deleted — they are stamped
-- closed_at when the bin frees, so collection history survives bin reuse.
CREATE TABLE IF NOT EXISTS shelf_slot_occupancy (
  id         SERIAL PRIMARY KEY,
  shelf_code TEXT NOT NULL,
  slot_index INT  NOT NULL,
  student_id UUID REFERENCES students(id),
  section_id INT  NOT NULL REFERENCES shelf_sections(id),
  opened_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at  TIMESTAMPTZ
);

-- THE constraint: at most one OPEN bin per physical slot. This is what makes
-- "one student per خانة" a database rule instead of something the code must remember.
CREATE UNIQUE INDEX IF NOT EXISTS shelf_slot_one_open
  ON shelf_slot_occupancy (shelf_code, slot_index) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS shelf_placements (
  order_id     UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  occupancy_id INT  NOT NULL REFERENCES shelf_slot_occupancy(id),
  student_id   UUID NOT NULL REFERENCES students(id),
  placed_by    UUID REFERENCES users(id),
  placed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  collected_by UUID REFERENCES users(id),
  collected_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS shelf_placements_live
  ON shelf_placements (student_id) WHERE collected_at IS NULL;
CREATE INDEX IF NOT EXISTS shelf_placements_occupancy
  ON shelf_placements (occupancy_id);

-- Seeded layout. All four numbers are editable at runtime via /admin/shelf or a single
-- UPDATE — no code change, no deploy.
-- ⚠️ Migration 108 (owner 2026-09-06) rewrote these values: every section is 10 خانة, 30 per
-- خانة and `shared`. The originals were روب 10/10 exclusive · وشاح 15/20 shared · قبعة 6/4
-- exclusive · شال 1/NULL shared — kept here in words because the 108 block at the bottom of
-- this file guards on exactly those numbers to avoid reverting a later admin edit, and a
-- reader needs to know what it is matching. A fresh database lands on the new layout straight
-- from this INSERT, so that block finds nothing to do.
INSERT INTO shelf_sections (shelf_code, piece_type, label_ar, slot_count, max_per_slot, mode, sort_order)
VALUES
  ('A', 'robe',  'روب',   10, 30, 'shared', 1),
  ('B', 'sash',  'وشاح',  10, 30, 'shared', 1),
  ('C', 'cap',   'قبعة',  10, 30, 'shared', 1),
  ('C', 'shawl', 'شال',   10, 30, 'shared', 2)
ON CONFLICT (shelf_code, sort_order) DO NOTHING;

-- Migration 085, repeated here on purpose (the 077 / 080 pattern). The INSERT above is
-- ON CONFLICT DO NOTHING, so on a database that already carries the seeded exclusive sash
-- section it changes nothing — and THIS file is what `npm run migrate` applies to production.
-- Guarded on `mode` so re-running is a no-op and a runtime edit through
-- PATCH /production/shelf/sections/:id survives the next deploy instead of being reset.
-- Do not tidy it out; migration 085's header carries the measurements behind it.
UPDATE shelf_sections SET mode = 'shared', max_per_slot = 20
 WHERE piece_type = 'sash' AND mode = 'exclusive';
UPDATE shelf_slot_occupancy so SET student_id = NULL
  FROM shelf_sections sec
 WHERE so.section_id = sec.id AND sec.piece_type = 'sash'
   AND so.closed_at IS NULL AND so.student_id IS NOT NULL;

-- =====================================================
-- AI CHAT — support chatbot + admin analytics (migration 078)
-- =====================================================
-- Cost ledger and rate limiter in one table: every model call writes one row, and the
-- caps in backend/lib/aiChat.js are COUNT/SUM over it. Kept in the DB rather than in
-- memory so a PM2 restart cannot reset a user's daily allowance and both API workers
-- share one flood guard. Full reasoning in db/migrations/078_ai_chat.sql.
CREATE TABLE IF NOT EXISTS ai_chat_messages (
  id                BIGSERIAL PRIMARY KEY,
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  session_key       TEXT,
  surface           TEXT NOT NULL CHECK (surface IN ('support', 'admin_analytics')),
  question          TEXT NOT NULL,
  answer            TEXT,
  intent            TEXT,
  model             TEXT,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd          NUMERIC(12, 8) NOT NULL DEFAULT 0,
  error             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_user_created    ON ai_chat_messages(user_id, created_at DESC)
  WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_chat_session_created ON ai_chat_messages(session_key, created_at DESC)
  WHERE session_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_chat_created         ON ai_chat_messages(created_at DESC);

-- 079: attribution. The per-person daily quota was removed 2026-08-12 (it was keyed on a
-- client-chosen identity, so it bounded only honest students); abuse is now bounded by a
-- server-signed identity, a burst throttle and the daily USD ceiling. That only works if a
-- flood is visible afterwards, so each row carries a SALTED HASH of the caller's address —
-- enough to say "these rows are one client", never enough to say which. Full reasoning in
-- db/migrations/079_ai_chat_ip_hash.sql.
ALTER TABLE ai_chat_messages ADD COLUMN IF NOT EXISTS ip_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_ai_chat_ip_created
  ON ai_chat_messages(ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;

-- =====================================================
-- Migration 084 — «هل فتح الموظف التطبيق اليوم؟»
-- A FOURTH signal, independent of بصمة and of production actions: presence of the PERSON in
-- the APP. staff_attendance_records says "they stamped once"; staff_activity_log only fires
-- when a piece MOVES (so a designer reading briefs is invisible); site_visits has no user_id
-- at all. Full reasoning in db/migrations/084_staff_app_opens.sql.
--
-- ⚠️ NEVER folded into payroll. Opening the app is not attendance and not opening it is not a
-- deduction — the report shows both columns so the owner can see where they DISAGREE.
--
-- `opens` counts SESSIONS: the endpoint increments only when last_seen_at is >30 min old.
-- `work_date` is passed in from attendanceController.localParts(now,'Asia/Baghdad'), never
-- CURRENT_DATE — the server clock is UTC, so a 23:30 Baghdad ping would file under tomorrow
-- while the same evening's بصمة sits under today.
-- =====================================================
CREATE TABLE IF NOT EXISTS staff_app_opens (
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date     DATE NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opens         INTEGER NOT NULL DEFAULT 1 CHECK (opens >= 0),
  platform      TEXT,
  PRIMARY KEY (user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_staff_app_opens_date ON staff_app_opens(work_date DESC);

-- =====================================================
-- Migration 087 — the same question as 084, for EVERY role rather than staff.
-- Students and ممثلين had no usage signal at all: device_tokens is a floor on installs (it
-- needs push permission AND a signed-in install), and site_visits is anonymous with no
-- platform column. staff_app_opens is deliberately NOT widened — it is read by the nightly
-- staff report and sits next to payroll rules — so staff write both tables from one request.
-- ⚠️ Nothing here is retroactive; there is no source to backfill from.
-- Full reasoning in db/migrations/087_app_opens.sql.
-- =====================================================
CREATE TABLE IF NOT EXISTS app_opens (
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date     DATE NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  opens         INTEGER NOT NULL DEFAULT 1 CHECK (opens >= 0),
  platform      TEXT,
  PRIMARY KEY (user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_app_opens_date ON app_opens(work_date DESC);
CREATE INDEX IF NOT EXISTS idx_app_opens_date_platform ON app_opens(work_date DESC, platform);

-- Migration 090 — the two facts needed to explain 0 iOS device tokens against 145 Android.
-- `app_version` separates "still on a build with no push capability" from "on 1.0.4 and
-- failing"; `push_register_errors` captures the reason iOS gives, which today dies in a console
-- on a phone in Baghdad. Full reasoning in db/migrations/090_push_diagnostics.sql.
ALTER TABLE app_opens ADD COLUMN IF NOT EXISTS app_version TEXT;
CREATE TABLE IF NOT EXISTS push_register_errors (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  platform    TEXT,
  app_version TEXT,
  message     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_register_errors_at ON push_register_errors(created_at DESC);

-- =====================================================
-- Migration 088 — an audit trail for admin-composed pushes. Every other push has an upstream
-- event explaining it; this one has only this row. NOT the queue — `notifications` is the queue
-- (077); this is written first in the same transaction so a half-failed fan-out still leaves
-- evidence of who pressed what. Full reasoning in db/migrations/088_push_broadcasts.sql.
-- =====================================================
CREATE TABLE IF NOT EXISTS push_broadcasts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sent_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  admin_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  audience_kind  TEXT NOT NULL,
  audience_value TEXT,
  title_ar       TEXT NOT NULL,
  body_ar        TEXT,
  link           TEXT,
  people         INTEGER NOT NULL DEFAULT 0,
  devices        INTEGER NOT NULL DEFAULT 0
);
-- Whether this was a PROMOTIONAL send. Recorded because Apple 4.5.4 treats the two kinds
-- differently: a marketing push may only reach accounts that opted in (migration 089), and this
-- column is the evidence of which rule each send was made under.
ALTER TABLE push_broadcasts ADD COLUMN IF NOT EXISTS marketing BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_push_broadcasts_sent ON push_broadcasts(sent_at DESC);

-- Migration 089 — transactional vs marketing notification preferences.
-- ⚠️ A STORE REQUIREMENT: Apple 4.5.4 forbids promotional push without explicit in-app opt-in
-- AND an opt-out; Play takes the same line. `marketing` DEFAULTS FALSE and must stay that way —
-- defaulting it true would silently enrol every existing account. `orders` defaults true because
-- that is what the app is for. Full reasoning in db/migrations/089_notification_prefs.sql.
ALTER TABLE users ADD COLUMN IF NOT EXISTS notification_prefs JSONB NOT NULL
  DEFAULT '{"orders": true, "marketing": false}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_users_marketing_optin
  ON users ((notification_prefs->>'marketing'))
  WHERE deleted_at IS NULL;

-- =====================================================
-- Migration 095 — the queue for a push aimed at a HANDSET rather than a person.
--
-- `notifications` (077) is the in-app bell and is keyed to a user, so an anonymous device — one
-- that granted permission before it ever had an account — has nowhere to put a message. This
-- table is deliberately the same shape: the same five push_state values, drained by the same
-- lib/pushOutbox.js pass under the same 15-minute freshness window, with the same dead-token
-- cleanup. ⚠️ Do NOT let a second delivery path grow here; it would have to re-earn all of it.
-- Only an admin broadcast aimed at «كل الأجهزة» ever writes this table.
-- Full reasoning in db/migrations/095_anonymous_device_push.sql.
-- =====================================================
CREATE TABLE IF NOT EXISTS device_notifications (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id    UUID NOT NULL REFERENCES device_tokens(id) ON DELETE CASCADE,
  broadcast_id UUID REFERENCES push_broadcasts(id) ON DELETE SET NULL,
  type         TEXT NOT NULL,
  title_ar     TEXT NOT NULL,
  body_ar      TEXT,
  link         TEXT,
  push_state   TEXT NOT NULL DEFAULT 'pending'
                 CHECK (push_state IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  pushed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_device_notifications_pending
  ON device_notifications(created_at)
  WHERE push_state IN ('pending', 'sending');

-- =====================================================
-- Migration 085 — an UNDO ledger for «إنهاء الخصومات» (ending a storefront discount round).
-- Ending a discount is the one catalogue edit that RAISES a live price, and it touches many
-- products in one press. A product's price is a single mutable column with no history, and the
-- only record of the pre-discount price — products.compare_at_price — is cleared by the very
-- same operation. This table keeps it, so a rollback is an UPDATE from old_price on one
-- batch_id. Full reasoning in db/migrations/085_discount_restore_log.sql.
--
-- `scope` is 'product' (products.base_price) or a price_role name ('retail'/'wholesaler', the
-- matching product_price_roles row) — the two places an effective price can live.
-- ⚠️ Data only ever APPENDED here, never read by the storefront. Do not "tidy" it away: it is
-- the shop's only undo for a price raise, and it is written before the price it describes.
-- =====================================================
CREATE TABLE IF NOT EXISTS discount_restore_log (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id      UUID NOT NULL,
  restored_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  admin_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  product_id    UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  product_name  TEXT NOT NULL,
  scope         TEXT NOT NULL,
  old_price     BIGINT,
  new_price     BIGINT,
  old_compare_at_price BIGINT,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_discount_restore_batch ON discount_restore_log(batch_id);
CREATE INDEX IF NOT EXISTS idx_discount_restore_at    ON discount_restore_log(restored_at DESC);

-- Migration 086 — `direction` tells the two halves of a round apart ('start' | 'end'). Rows
-- written before this column existed were all «إنهاء الخصومات», which is exactly what the
-- default backfills. Full reasoning in db/migrations/086_discount_round_direction.sql.
ALTER TABLE discount_restore_log
  ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'end'
  CHECK (direction IN ('start', 'end'));
CREATE INDEX IF NOT EXISTS idx_discount_restore_direction
  ON discount_restore_log(direction, restored_at DESC);

COMMIT;

-- ── migration 094: جهاز البصمة (ZKTeco K40 Pro) عبر ADMS ──────────────────────────────
-- Migration 094: جهاز البصمة (ZKTeco K40 Pro) عبر ADMS.
--
-- الجهاز يتصل بالخادم من جهته (ADMS push)، فما نحتاج فتح منفذ براوتر المحل
-- ولا IP ثابت ولا حاسبة شغّالة بالمحل.
--
-- ⚠️ punch_raw سجل الحقيقة: يُضاف فقط وما ينكتب فوكه أبداً. الاشتقاق
--    (lib/attendanceDevice.js) دالة يُعاد تشغيلها، فتصليح القاعدة يصلّح
--    التاريخ كله. هذا الدرس مأخوذ من grandlayan/027.
--
-- ⚠️ بخلاف grandlayan، جدول الحضور عدنا (staff_attendance_records) **مو**
--    ذاكرة مؤقتة: بي late_minutes مجمّدة وقت الكتابة، وارتباط الاستراحات
--    (staff_attendance_breaks.attendance_id)، وتعديلات المديرين. فالاشتقاق
--    يعمل UPSERT ولا مرة DELETE، وما يلمس صفاً status='overridden'.
CREATE TABLE IF NOT EXISTS attendance_devices (
  serial_number   TEXT PRIMARY KEY,
  label_ar        TEXT NOT NULL DEFAULT 'جهاز البصمة',
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at    TIMESTAMPTZ,
  last_ip         TEXT,
  firmware_note   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS punch_raw (
  id            BIGSERIAL PRIMARY KEY,
  device_sn     TEXT NOT NULL,
  -- رقم التسجيل داخل الجهاز، نص كما وصل. مو user_id: الربط وقت الاشتقاق،
  -- فنبضة موظف مو مربوط تنخزن بدل ما تنرفض وتضيع.
  device_pin    TEXT NOT NULL,
  -- ساعة الجهاز نفسه بلا منطقة زمنية — هي وقت المحل اللي يشوفه الموظف.
  device_ts     TIMESTAMP NOT NULL,
  -- نفس اللحظة محسوبة بـAsia/Baghdad. الاشتقاق يشتغل على هذا العمود.
  punched_at    TIMESTAMPTZ NOT NULL,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_status    SMALLINT,
  raw_verify    SMALLINT,
  raw_line      TEXT,
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  attendance_id UUID REFERENCES staff_attendance_records(id) ON DELETE SET NULL,
  ignored_reason TEXT
);

-- المفتاح الوحيد اللي يخلي الاستقبال idempotent. الجهاز **يعيد الإرسال**:
-- إذا انقطع الإنترنت يخزن داخلياً ويكب كل شي مرة وحدة لمّا يرجع.
-- ⚠️ `nulls not distinct` ضرورية: raw_status يجي NULL من بعض الإصدارات،
--    وبالسلوك الافتراضي كل NULL «مميّزة» فنفس النبضة تعدّي مرتين.
CREATE UNIQUE INDEX IF NOT EXISTS punch_raw_dedupe_ux
  ON punch_raw (device_sn, device_pin, device_ts, raw_status) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS punch_raw_pin_ts_ix ON punch_raw (device_pin, device_ts);
CREATE INDEX IF NOT EXISTS punch_raw_unmapped_ix
  ON punch_raw (device_sn, device_pin) WHERE user_id IS NULL;

-- الجهاز يعيد إرسال الدفعة للأبد لحد ما تاخذ 200. لو رفضنا الدفعة كاملة
-- بسبب صف واحد خربان، كل النبضات وراه تتجمّد بصمت. فالصف الخربان ينعزل هنا.
CREATE TABLE IF NOT EXISTS punch_reject (
  id         BIGSERIAL PRIMARY KEY,
  device_sn  TEXT,
  raw_line   TEXT,
  reason     TEXT NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS punch_reject_at_ix ON punch_reject (at DESC);

-- الربط: رقم الجهاز ← موظف. نحن اللي نوزّع الأرقام وندزّها للجهاز (§4).
CREATE TABLE IF NOT EXISTS staff_device_pins (
  user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pin         INTEGER NOT NULL UNIQUE CHECK (pin BETWEEN 1 AND 65534),
  pushed_name TEXT,
  push_state  TEXT NOT NULL DEFAULT 'pending'
                CHECK (push_state IN ('pending', 'sent', 'confirmed', 'failed')),
  enrolled_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- طابور الأوامر نحو الجهاز — يسحبها بـGET /iclock/getrequest.
CREATE TABLE IF NOT EXISTS device_commands (
  id          BIGSERIAL PRIMARY KEY,
  device_sn   TEXT NOT NULL,
  body        TEXT NOT NULL,
  state       TEXT NOT NULL DEFAULT 'queued'
                CHECK (state IN ('queued', 'sent', 'done', 'failed')),
  result_code TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at     TIMESTAMPTZ,
  done_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS device_commands_queue_ix
  ON device_commands (device_sn, id) WHERE state = 'queued';

-- Migration 098, repeated here on purpose — the 077/080 pattern. `npm run migrate` applies
-- THIS file to a database whose `device_commands` already exists, and `CREATE TABLE IF NOT
-- EXISTS` above will not add a column to it. Without this ALTER a fresh deploy leaves the
-- ack path writing to a column that is not there.
ALTER TABLE device_commands ADD COLUMN IF NOT EXISTS pin INTEGER;
CREATE INDEX IF NOT EXISTS device_commands_pin_ix
  ON device_commands (pin) WHERE pin IS NOT NULL;

-- ─── Migration 099 — «حصيلة شهرك وراتبك» (staff payroll statements) ───────────────
-- Full reasoning in db/migrations/099_staff_payroll_statements.sql: a statement is a frozen
-- SNAPSHOT, `published_at IS NULL` hides it from the worker, and its net is NEVER posted into
-- staff_salary_transactions.
CREATE TABLE IF NOT EXISTS staff_payroll_statements (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_key        TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),

  -- The prices this statement was computed at, frozen. A later rate change never moves it.
  day_rate         BIGINT  NOT NULL DEFAULT 0 CHECK (day_rate >= 0),
  half_rate        BIGINT  NOT NULL DEFAULT 0 CHECK (half_rate >= 0),
  minute_rate      BIGINT  NOT NULL DEFAULT 0 CHECK (minute_rate >= 0),
  grace_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (grace_minutes >= 0),

  full_shifts      INTEGER NOT NULL DEFAULT 0,
  half_shifts      INTEGER NOT NULL DEFAULT 0,
  leave_days       INTEGER NOT NULL DEFAULT 0,   -- unworked days paid anyway
  unpaid_days      INTEGER NOT NULL DEFAULT 0,   -- unworked days NOT paid
  late_days        INTEGER NOT NULL DEFAULT 0,
  late_minutes     INTEGER NOT NULL DEFAULT 0,   -- the minutes actually charged
  waived_minutes   INTEGER NOT NULL DEFAULT 0,   -- lateness forgiven, shown so it is not a secret

  gross            BIGINT NOT NULL DEFAULT 0,
  late_deduction   BIGINT NOT NULL DEFAULT 0,
  other_deduction  BIGINT NOT NULL DEFAULT 0,
  other_reason_ar  TEXT,
  net              BIGINT NOT NULL DEFAULT 0,

  note_ar          TEXT,                          -- the sentence shown under the number
  days             JSONB  NOT NULL DEFAULT '[]'::jsonb,

  published_at     TIMESTAMPTZ,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One statement per person per month. A re-publish UPDATEs; it never stacks a second row,
-- or «راتبك» would depend on which one the query happened to pick.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_statement_user_month
  ON staff_payroll_statements (user_id, month_key);

CREATE INDEX IF NOT EXISTS idx_payroll_statement_published
  ON staff_payroll_statements (user_id, published_at DESC)
  WHERE published_at IS NOT NULL;

-- =====================================================
-- 101 — LEGACY PIECES OPENED AT التجهيز BEFORE الكوي WAS ON THEIR ROUTE
-- =====================================================
-- ⚠️ REPEATED FROM db/migrations/101_legacy_unpressed_to_kawi.sql ON PURPOSE — the 077/080/093
-- pattern. `scripts/deploy.sh` runs `npm run migrate`, which applies THIS file to a production
-- database that already holds the damaged rows; the numbered migration alone would never reach
-- them. Read that file's header for the measurement (293 pieces, 290 students, newest created
-- 2026-07-15 — the day commit 4176fb3 routed plain non-cap pieces through الكوي).
--
-- ⚠️ THE GUARDS ARE WHAT MAKE IT SAFE TO RE-RUN ON EVERY DEPLOY, not decoration. Once a piece
-- has been pressed and advanced again it carries a `pressing` row in staff_activity_log, and the
-- NOT EXISTS below excludes it permanently — so this can never drag a garment back out of
-- المكوجي's hands a second time. The date guard means a FUTURE bug producing this same shape is
-- left alone and stays visible instead of being silently swept up. Do not simplify either one.
-- Only 'preparing' is touched: 'ready' and 'delivered' are not statuses a script may walk back.
--
-- The undo table. 248 orders is 248 students who can each see their own status, so the move has
-- to be reversible by one UPDATE — the undo statement is written out at the foot of the
-- migration file.
CREATE TABLE IF NOT EXISTS legacy_pressing_restore_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id    UUID NOT NULL,
  order_id    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  old_status  TEXT NOT NULL,
  new_status  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_legacy_pressing_restore_batch
  ON legacy_pressing_restore_log (batch_id);

-- ⚠️ ONE batch_id FOR THE WHOLE RUN, AND ALL THREE STATEMENTS INSIDE THE SAME BLOCK — that
-- is what makes this file safe to apply again. `gen_random_uuid()` is VOLATILE, so
-- `SELECT gen_random_uuid(), o.id, …` evaluates it once PER ROW: the first prod run of this file
-- stamped 249 rows with 249 different batch ids, which made the one-statement rollback undo
-- exactly one order. The data was never at risk — every order_id and old_status is recorded
-- either way — but a rollback recipe that does not work is worse than none, because it is
-- discovered while trying to use it. The undo is keyed on the TABLE, not on a batch, for that
-- same reason; the UPDATE below is keyed on the BATCH, and the two must not be confused.
--
-- ⚠️ THE UPDATE IS KEYED ON **THIS RUN'S** BATCH AND MAY NEVER GO BACK TO DRIVING OFF THE WHOLE
-- TABLE (fixed 2026-09-12, after eleven days in production). It used to read:
--
--     UPDATE orders o SET status = 'pressing' … FROM legacy_pressing_restore_log l
--      WHERE o.id = l.order_id AND o.status = 'preparing' AND l.new_status = 'pressing';
--
-- — 307 permanent rows, with no guard but the order's current status. `scripts/deploy.sh` runs
-- `npm run migrate` (which applies THIS file) on EVERY deploy, so every deploy dragged back to
-- الكوي every one of those orders that المكوجي had since pressed and advanced to التجهيز.
-- Silently, from every angle a worker or a developer could check: the `route_fix` INSERT is
-- guarded on `NOT EXISTS(action = 'route_fix')` so the second move was never logged, and no
-- audit row was written either — «رجعت للكوي ومحد رجّعها». Measured on prod 2026-09-12: 49
-- such orders, 46 of them physically sitting in a bin on رف التجهيز, arriving in
-- identical-microsecond `orders.updated_at` batches a minute or two after each deploy
-- (11 rows 09-07 23:51 · 6 rows 09-08 16:55 · 14 rows 09-08 23:29).
--
-- The migration FILE (db/migrations/101_legacy_unpressed_to_kawi.sql) never had this defect — it
-- selects into a temp table and updates only that. This copy was restructured into three
-- statements and lost the link between them. Pinned by test/legacyPressingIdempotent.test.js,
-- which runs the text of THIS block rather than a copy of it.
DO $legacy101$
DECLARE v_batch uuid := gen_random_uuid();
BEGIN
  INSERT INTO legacy_pressing_restore_log (batch_id, order_id, old_status, new_status)
  SELECT v_batch, o.id, 'preparing', 'pressing'
    FROM orders o
    JOIN products p ON p.id = o.product_id
   WHERE o.status = 'preparing'
     AND o.needs_pressing = TRUE
     AND p.type <> 'cap'
     AND o.created_at < DATE '2026-07-16'
     AND NOT EXISTS (SELECT 1 FROM staff_activity_log l
                      WHERE l.order_id = o.id
                        AND (l.from_stage = 'pressing' OR l.to_stage = 'pressing'))
     AND NOT EXISTS (SELECT 1 FROM audit_log a
                      WHERE a.entity = 'order' AND a.entity_id = o.id
                        AND a.action IN ('status_change', 'status_revert')
                        AND (a.details->>'to' = 'pressing' OR a.details->>'from' = 'pressing'));

  -- Already applied, or no legacy rows on this database. Everything below is keyed on
  -- v_batch, so this early return is belt-and-braces rather than the guard itself.
  IF NOT EXISTS (SELECT 1 FROM legacy_pressing_restore_log WHERE batch_id = v_batch) THEN
    RETURN;
  END IF;

  -- NULL user = «the system corrected a route», never a worker. See the staff_activity_log
  -- header. This row is also what makes the SELECT above skip the order on every later run:
  -- it carries to_stage = 'pressing'.
  INSERT INTO staff_activity_log (user_id, action, order_id, from_stage, to_stage)
  SELECT NULL, 'route_fix', order_id, 'preparing', 'pressing'
    FROM legacy_pressing_restore_log WHERE batch_id = v_batch;

  INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
  SELECT NULL, 'status_change', 'order', order_id,
         jsonb_build_object(
           'by', 'migration:101-legacy-unpressed',
           'from', 'preparing', 'to', 'pressing',
           'reason', 'opened_at_preparing_before_2026_07_15_routing_change',
           'batch_id', v_batch)
    FROM legacy_pressing_restore_log WHERE batch_id = v_batch;

  UPDATE orders o
     SET status = 'pressing', working_staff_id = NULL, working_since = NULL
    FROM legacy_pressing_restore_log l
   WHERE l.batch_id = v_batch AND o.id = l.order_id AND o.status = 'preparing';
END
$legacy101$;

-- =====================================================
-- 102 — LEGACY شال امريكي: WRONG needs_pressing FLAG, SO 101 COULD NOT SEE THEM
-- =====================================================
-- ⚠️ REPEATED FROM db/migrations/102_legacy_shawls_to_kawi.sql — the 077/080/093/101 pattern.
-- Read that file's header for the measurement. In one line: 101 filtered on
-- `needs_pressing = TRUE` (which is what correctly keeps 452 CAPS out of الكوي), and that same
-- filter excluded 57 شال whose flag is simply wrong — every shawl created since the 2026-07-15
-- routing change carries TRUE, and 500+ of them are standing in الكوي right now.
--
-- ⚠️ THE FLAG IS CORRECTED TOO, AND THAT IS THE HALF THAT LASTS. `nextStageFor` reads
-- `needs_pressing` on every advance out of التطريز and `resolveRevertTarget` on every step back;
-- moving the piece without fixing the flag would be right once and wrong forever after.
--
-- ⚠️ `type = 'shawl'` IS SPELLED OUT, NOT `type <> 'cap'`. This is a claim about one garment
-- whose flag was measured to be wrong — not a licence to normalise the column catalogue-wide.
ALTER TABLE legacy_pressing_restore_log
  ADD COLUMN IF NOT EXISTS old_needs_pressing BOOLEAN;

DO $legacy102$
DECLARE
  v_batch uuid := gen_random_uuid();
BEGIN
  CREATE TEMP TABLE _legacy_shawls ON COMMIT DROP AS
    SELECT o.id
      FROM orders o
      JOIN products p ON p.id = o.product_id
     WHERE o.status = 'preparing'
       AND p.type = 'shawl'
       AND o.needs_pressing = FALSE
       AND o.created_at < DATE '2026-07-16'
       AND NOT EXISTS (SELECT 1 FROM staff_activity_log l
                        WHERE l.order_id = o.id
                          AND (l.from_stage = 'pressing' OR l.to_stage = 'pressing'))
       AND NOT EXISTS (SELECT 1 FROM audit_log a
                        WHERE a.entity = 'order' AND a.entity_id = o.id
                          AND a.action IN ('status_change', 'status_revert')
                          AND (a.details->>'to' = 'pressing' OR a.details->>'from' = 'pressing'));

  IF (SELECT count(*) FROM _legacy_shawls) = 0 THEN RETURN; END IF;

  INSERT INTO legacy_pressing_restore_log (batch_id, order_id, old_status, new_status, old_needs_pressing)
  SELECT v_batch, id, 'preparing', 'pressing', FALSE FROM _legacy_shawls;

  UPDATE orders o
     SET status = 'pressing', needs_pressing = TRUE,
         working_staff_id = NULL, working_since = NULL
    FROM _legacy_shawls t WHERE o.id = t.id;

  INSERT INTO audit_log (actor_id, action, entity, entity_id, details)
  SELECT NULL, 'status_change', 'order', id,
         jsonb_build_object('by', 'migration:102-legacy-shawls', 'from', 'preparing',
           'to', 'pressing', 'needs_pressing', 'false→true', 'batch_id', v_batch)
    FROM _legacy_shawls;

  INSERT INTO staff_activity_log (user_id, action, order_id, from_stage, to_stage)
  SELECT NULL, 'route_fix', id, 'preparing', 'pressing' FROM _legacy_shawls;
END
$legacy102$;

-- ═══════════════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS sash_shawl_pieces (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The carrier وشاح. UNIQUE: one شال per sash, which is what the form offers (a yes/no
  -- toggle, `fullSetOrder.js:213`). CASCADE so deleting the sash takes its shawl with it —
  -- the piece has no meaning without the order that sold it.
  order_id         UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  -- Same enum as `orders.status` on purpose: the piece walks the same stages as a retail
  -- شال, so every label, chip and state-machine rule reads one vocabulary.
  status           order_status NOT NULL DEFAULT 'pressing',
  working_staff_id UUID REFERENCES users(id) ON DELETE SET NULL,
  working_since    TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sash_shawl_pieces_status ON sash_shawl_pieces(status);
CREATE INDEX IF NOT EXISTS idx_sash_shawl_pieces_working
  ON sash_shawl_pieces(working_staff_id) WHERE working_staff_id IS NOT NULL;

-- ── BACKFILL ──────────────────────────────────────────────────────────────────────────
-- ⚠️ REPEATED IN db/schema.sql ON PURPOSE — the 077/080/093 pattern. `npm run migrate`
-- applies schema.sql to a database that ALREADY holds these 253 carriers, so the table
-- would be created empty and every existing shawl would stay invisible. Do not tidy it out.
--
-- `status = 'pressing'` for every one of them, because that is where a plain non-cap piece
-- is born (`orderController.js:664`, commit 4176fb3) and the owner's rule is that these
-- follow the retail شال exactly. A cancelled carrier gets NO piece — there is nothing to
-- make. Approval is deliberately NOT considered here: the queue inherits the carrier's
-- `wholesaler_approval` gate at read time, so an unapproved shawl is hidden by the same
-- rule that hides its sash rather than by a status this table would have to keep in sync.
INSERT INTO sash_shawl_pieces (order_id, status)
SELECT o.id, 'pressing'::order_status
  FROM orders o
 WHERE o.status <> 'cancelled'
   AND EXISTS (
     SELECT 1 FROM order_items oi
      WHERE oi.order_id = o.id
        AND (oi.label_snapshot ILIKE '%شال%امريكي%' OR oi.label_snapshot ILIKE '%شال%أمريكي%')
        AND oi.label_snapshot NOT ILIKE 'إضافة:%'
   )
ON CONFLICT (order_id) DO NOTHING;


-- ── «ملاحظة» على القبعة والوشاح — Migration 103 ───────────────────────────────────────
-- ⚠️ REPEATED FROM db/migrations/103_note_group_cap_sash.sql ON PURPOSE — the 077/080/093
-- pattern. `scripts/deploy.sh` applies THIS file on every deploy, to a database that already
-- holds these products, so the note group has to be seeded from here as well.
--
-- The `NOT EXISTS ... name_ar = 'ملاحظة'` guard inside is what makes that safe on a re-run:
-- it ignores `active`, so once the group exists this is a no-op forever and an admin who
-- switches the note off, renames its prompt, or edits its audience keeps that decision.
-- `is_embroidery = FALSE` and `price_role_restriction = 'retail'` are load-bearing — read
-- the migration's own header before changing either.
WITH targets AS (
    SELECT p.id
      FROM products p
     WHERE p.type IN ('cap', 'sash')
       AND p.active = TRUE
       AND NOT EXISTS (
             SELECT 1 FROM option_groups g
              WHERE g.product_id = p.id AND g.name_ar = 'ملاحظة'
           )
       -- ⚠️ Migration 106: a VARIANT already renders its parent's groups
       -- (`buildProductFull` loads parent groups, then the child's own), so giving it its own
       -- note is what put a SECOND identical box on every variant page. Skip a product whose
       -- parent already carries one; a variant whose parent is not a قبعة/وشاح still gets its
       -- own, because there is nothing for it to inherit.
       AND NOT EXISTS (
             SELECT 1 FROM option_groups pg
              WHERE pg.product_id = p.parent_id AND pg.name_ar = 'ملاحظة'
           )
), created AS (
    INSERT INTO option_groups
        (product_id, name_ar, input_type, sort, required, requires_customer_text,
         customer_text_prompt_ar, customer_text_placeholder_ar, price_role_restriction,
         is_embroidery)
    -- ⚠️ Migration 107: `requires_customer_text` is FALSE. `required = FALSE` alone never
    -- protected anything here — the sole option is auto-selected by the configurator, so the
    -- group is always present and it was this second flag that refused an empty box.
    SELECT t.id, 'ملاحظة', 'single_select', 900, FALSE, FALSE,
           'ملاحظة للمحل',
           'مثال: أريد الاسم بخط أعرض',
           'retail'::price_role,
           FALSE
      FROM targets t
    RETURNING id
)
-- The sole option exists so the typed text has a row to hang on: `order_items` is keyed by
-- (group_id, option_id), and the configurator auto-selects this option rather than showing it
-- (see OptionGroupField's typed-field list). price_delta 0 — a note is never a paid extra.
INSERT INTO options (group_id, label_ar, price_delta, sort)
SELECT c.id, 'ملاحظة', 0, 0 FROM created c;


-- ── واحدة «ملاحظة» لكل منتج — Migration 104 ───────────────────────────────────────────
-- ⚠️ REPEATED FROM db/migrations/104_note_group_dedupe.sql ON PURPOSE — the 077/080/093
-- pattern. It has to sit AFTER 103's seed above, in this order: de-duplicate, then constrain.
--
-- The UNIQUE INDEX is the real fix and the seed's `NOT EXISTS` is now only an optimisation:
-- 103 produced two note groups per product on production even though its guard is provably
-- idempotent and the deploy applied the schema exactly once. A read-then-write guard cannot
-- exclude a concurrent writer; an index can. Read 104's header before touching either.
-- ── STEP 1: keep ONE note group per product ──────────────────────────────────────────────
-- ⚠️ WHICH ONE IS KEPT IS A DATA DECISION, NOT A COIN FLIP. `order_items.group_id` is
-- ON DELETE SET NULL, so deleting the wrong row does not delete a student's note — it silently
-- unhooks it from its group, leaving the typed text in `order_items.customer_text` pointing at
-- nothing. The note group has been live on production for about an hour, which is long enough
-- for a real student to have typed into it. So: keep whichever row ORDERS ACTUALLY REFERENCE,
-- and only fall back to the oldest when neither has been used.
WITH ranked AS (
    SELECT g.id,
           g.product_id,
           row_number() OVER (
             PARTITION BY g.product_id
             ORDER BY (SELECT count(*) FROM order_items oi WHERE oi.group_id = g.id) DESC,
                      g.created_at ASC,
                      g.id ASC
           ) AS rn
      FROM option_groups g
     WHERE g.name_ar = 'ملاحظة'
)
DELETE FROM option_groups g
 USING ranked r
 WHERE g.id = r.id
   AND r.rn > 1;

-- ── STEP 2: make a second one impossible ─────────────────────────────────────────────────
-- Partial on purpose. A product legitimately carries many groups, and other groups repeat a
-- name across products; this says only «a product has at most one ملاحظة». Any future re-run
-- of 103's seed — from `db/schema.sql`, from a replayed migration, from two of them at once —
-- now fails loudly on the constraint instead of quietly doubling the box, and the seed's own
-- NOT EXISTS keeps that from ever being reached on the normal path.
CREATE UNIQUE INDEX IF NOT EXISTS option_groups_one_note_per_product
    ON option_groups (product_id)
 WHERE name_ar = 'ملاحظة';

-- ── «ملاحظة» للأب فقط — Migration 106 ─────────────────────────────────────────────────
-- ⚠️ REPEATED FROM db/migrations/105_note_group_parent_only.sql ON PURPOSE (077/080/093).
-- Must sit AFTER 103's seed and 104's index. A variant renders its PARENT's groups as well as
-- its own, so seeding the note onto both is what showed two identical boxes on every variant.
-- The seed above now skips a product whose parent has one; this clears the rows that already
-- exist. It never touches a group an order references — read 105's header for why.
DELETE FROM option_groups g
 USING products p
 WHERE g.product_id = p.id
   AND g.name_ar = 'ملاحظة'
   AND p.parent_id IS NOT NULL
   AND EXISTS (
         SELECT 1 FROM option_groups pg
          WHERE pg.product_id = p.parent_id AND pg.name_ar = 'ملاحظة'
       )
   AND NOT EXISTS (
         SELECT 1 FROM order_items oi WHERE oi.group_id = g.id
       );

-- ── «ملاحظة» كتابتها اختيارية — Migration 107 ─────────────────────────────────────────
-- ⚠️ REPEATED FROM db/migrations/107_note_group_text_optional.sql ON PURPOSE (077/080/093).
-- 103 seeded `requires_customer_text = TRUE` beside `required = FALSE`. The group's sole
-- option is AUTO-SELECTED by the configurator, so `required = FALSE` was never reachable and
-- this flag refused every checkout with an empty note («يرجى كتابة التفاصيل المطلوبة لـ
-- ملاحظة», ERR_CUSTOMER_TEXT_REQUIRED). The seed above now writes FALSE; this fixes the rows
-- that already exist.
--
-- ⚠️ THE GUARD IS THE OLD PROMPT, AND THAT IS WHAT MAKES THIS SAFE TO RE-RUN FOREVER. It
-- matches once per database and never again, so an admin who later ticks «كتابة مطلوبة من
-- الزبون» on the note keeps that decision instead of having it reverted on the next deploy.
UPDATE option_groups
   SET requires_customer_text = FALSE,
       customer_text_prompt_ar = 'ملاحظة للمحل'
 WHERE name_ar = 'ملاحظة'
   AND customer_text_prompt_ar = 'ملاحظة للمحل (اختياري)';

-- ── الرف: ١٠ خانات لكل قسم، ٣٠ بالخانة، كلها مشتركة — Migration 108 ──────────────────
-- ⚠️ REPEATED FROM db/migrations/108_open_shelf_layout.sql ON PURPOSE (the 077/080/085/093
-- pattern): THIS is the file `npm run migrate` applies, and it runs against a production
-- database that still carries the old exclusive layout. Do not tidy it out.
-- Before:  A روب 10 خانة / 10 لكل خانة exclusive · B وشاح 15 / 20 shared
--          C قبعة 6 / 4 exclusive · C شال 1 / بلا حد shared
-- After:   every section 10 خانة, 30 لكل خانة, mode = 'shared'.
--
-- ⚠️ THIS RETIRES «طالب واحد لكل خانة» (D2) COMPLETELY — it is no longer true of any section.
-- Migration 085 made only the وشاح communal and HANDOFF.md's landmine says the rule became
-- per-section; from here it is per-section in name only, because every section is shared.
-- `placePiece`'s `ERR_SLOT_TAKEN` («الخانة مشغولة بطالب آخر») can no longer fire for anything,
-- which is exactly the owner's «خليهم بس يحطون القطع». Two consequences that must survive any
-- future tidy-up, both already written down under the D2 landmine:
--   · A communal bin's student_id is NULL and MUST stay NULL. «وين روب فلان؟» is answered by
--     searching each PLACED PIECE's student name (ShelfMap.tsx), never the bin's owner. A
--     leftover owner on a 30-piece bin would claim one student owns all thirty.
--   · max_per_slot is a FLAG, not a cap. placePiece never refuses on count (D4); the number
--     only decides when the screen says «فوق الحد».
--
-- Guarded exactly the way 085 is, and for the same reason: db/schema.sql repeats this block
-- and scripts/deploy.sh applies schema.sql on EVERY deploy, so an unguarded UPDATE would
-- silently revert an admin's later edit through PATCH /production/shelf/sections/:id on the
-- next push. Each statement below matches only the state it is replacing.

-- 2a. Everything communal. mode has no admin UI (patchSection takes slot_count/max_per_slot
--     only), so `mode = 'exclusive'` is a safe one-way guard — after this runs there is
--     nothing left to match.
UPDATE shelf_sections SET mode = 'shared' WHERE mode = 'exclusive';

-- 2b. An exclusive bin that just became communal must lose its owner (the 085 pattern).
UPDATE shelf_slot_occupancy so SET student_id = NULL
 WHERE so.closed_at IS NULL AND so.student_id IS NOT NULL;

-- 2c. 30 per خانة. Guarded on the exact values being replaced (10 روب · 20 وشاح · 4 قبعة ·
--     NULL شال) so an admin who later types a different number keeps it across deploys. The
--     one number this cannot protect is a deliberate re-entry of an old value — typing 20 back
--     onto the وشاح would be reset to 30 by the next deploy. Narrow enough to accept; widen
--     the guard, do not drop it.
UPDATE shelf_sections
   SET max_per_slot = 30
 WHERE (piece_type = 'robe'  AND max_per_slot = 10)
    OR (piece_type = 'sash'  AND max_per_slot = 20)
    OR (piece_type = 'cap'   AND max_per_slot = 4)
    OR (piece_type = 'shawl' AND max_per_slot IS NULL);

-- 2d. Ten خانات per section, and the bins carried onto the new layout — ONE statement.
--
-- Two things have to happen together and in order, which is why this is a DO block rather
-- than two UPDATEs. Section ranges are DERIVED, never stored (loadSections walks slot_count
-- in sort_order), so the moment slot_count changes, every previous range is gone and there is
-- nothing left to map an existing bin FROM. The old ranges are read first, into locals.
--
-- What the two halves do:
--   · slot_count → 10, but NEVER below the highest bin that currently holds pieces.
--     `patchSection` refuses that shrink at runtime with ERR_SLOT_OCCUPIED; a migration has
--     nobody to refuse to, so it clamps. B وشاح is the only section that shrinks (15 → 10);
--     on the dev DB only B01/B02 are open, but prod is not this DB — a sash sitting in B13
--     keeps the section at 13 خانة and an admin can shrink it later from /admin/shelf.
--   · Growing قبعة 6 → 10 re-flows shelf C: شال slides from C07 to C11. An open شال bin left
--     behind at slot 7 would read as a قبعة bin — its section_id says شال while its slot_index
--     falls inside قبعة's range — and `placePiece` would refuse to add to it with
--     ERR_WRONG_SECTION. So every open bin is carried to the same POSITION inside its own new
--     section. The printed code on such a bin changes (C07 → C11); tell the worker before
--     they go looking for it. The dev DB has no C bins open at all — this exists for prod.
--
-- Sections are walked in DESCENDING sort_order so a section shifting UP never lands on a slot
-- its lower sibling has not vacated yet (shelf_slot_one_open is a unique index on
-- (shelf_code, slot_index) WHERE closed_at IS NULL — a transient collision would abort).
-- Idempotent: on a second run every section is already 10, so old_from = new_from and the
-- carry is a no-op.
DO $$
DECLARE
  sec        RECORD;
  new_from   INT;
  min_needed INT;
BEGIN
  -- Snapshot the CURRENT ranges before a single slot_count moves. After the first write the
  -- old layout is unrecoverable, so an open bin would have nothing to be mapped FROM.
  CREATE TEMP TABLE _shelf_reflow ON COMMIT DROP AS
  SELECT id, shelf_code, sort_order,
         COALESCE(SUM(slot_count) OVER (
           PARTITION BY shelf_code ORDER BY sort_order
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) + 1 AS old_from,
         COALESCE(SUM(slot_count) OVER (
           PARTITION BY shelf_code ORDER BY sort_order
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) + slot_count AS old_to
    FROM shelf_sections;

  -- Phase 1 — resize every section. Order is irrelevant here; nothing reads a range yet.
  FOR sec IN SELECT * FROM _shelf_reflow LOOP
    SELECT COALESCE(MAX(slot_index - sec.old_from + 1), 0) INTO min_needed
      FROM shelf_slot_occupancy
     WHERE shelf_code = sec.shelf_code AND closed_at IS NULL
       AND slot_index BETWEEN sec.old_from AND sec.old_to;

    UPDATE shelf_sections
       SET slot_count = GREATEST(10, min_needed)
     WHERE id = sec.id;
  END LOOP;

  -- Phase 2 — carry the open bins onto the new layout, HIGHEST section first so a section
  -- sliding up never lands on a slot its lower sibling has not vacated yet. (shelf_slot_one_open
  -- is a unique index on (shelf_code, slot_index) WHERE closed_at IS NULL, so a transient
  -- collision aborts the whole deploy.) Every slot_count is final by now, so new_from is real.
  FOR sec IN SELECT * FROM _shelf_reflow ORDER BY shelf_code, sort_order DESC LOOP
    SELECT COALESCE(SUM(slot_count), 0) + 1 INTO new_from
      FROM shelf_sections
     WHERE shelf_code = sec.shelf_code AND sort_order < sec.sort_order;

    IF new_from <> sec.old_from THEN
      UPDATE shelf_slot_occupancy
         SET slot_index = slot_index + (new_from - sec.old_from)
       WHERE shelf_code = sec.shelf_code AND closed_at IS NULL
         AND slot_index BETWEEN sec.old_from AND sec.old_to;
    END IF;
  END LOOP;

  DROP TABLE _shelf_reflow;
END $$;

-- 114: «الاستوديو» — a ChatGPT-like tool for design staff on SmartAPI (lib/studioAi.js).
-- See db/migrations/114_studio.sql for the full reasoning. Repeated here (not a backfill,
-- just IF NOT EXISTS CREATE/ALTER) because this is the file `npm run migrate` applies.
CREATE TABLE IF NOT EXISTS studio_conversations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id),
  title      TEXT,
  model      TEXT NOT NULL DEFAULT 'gpt',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'studio_conversations_model_chk') THEN
    ALTER TABLE studio_conversations ADD CONSTRAINT studio_conversations_model_chk
      CHECK (model IN ('gpt', 'claude'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS studio_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES studio_conversations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL,
  content         TEXT NOT NULL DEFAULT '',
  image_urls      TEXT[] NOT NULL DEFAULT '{}',
  kind            TEXT NOT NULL DEFAULT 'text',
  cost_usd        NUMERIC(10,6) NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'studio_messages_role_chk') THEN
    ALTER TABLE studio_messages ADD CONSTRAINT studio_messages_role_chk
      CHECK (role IN ('user', 'assistant'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'studio_messages_kind_chk') THEN
    ALTER TABLE studio_messages ADD CONSTRAINT studio_messages_kind_chk
      CHECK (kind IN ('text', 'image'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS studio_conversations_user_updated_idx
  ON studio_conversations (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS studio_messages_conversation_created_idx
  ON studio_messages (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS studio_messages_created_idx
  ON studio_messages (created_at);
-- =====================================================
-- Migration 113: the cost model — repeated here verbatim because deploy.sh applies THIS file.
-- Its seed is guarded by a site_settings marker, NOT by ON CONFLICT; read 113 before touching it.
-- =====================================================
CREATE TABLE IF NOT EXISTS cost_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code        TEXT UNIQUE,                         -- seed handle only; admin-added rows have none
  category    TEXT NOT NULL CHECK (category IN ('material','embroidery','press','packaging','operating','other')),
  name_ar     TEXT NOT NULL CHECK (length(btrim(name_ar)) > 0),
  unit_ar     TEXT NOT NULL DEFAULT 'قطعة',
  unit_cost   BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
  note_ar     TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS product_cost_lines (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_type  TEXT NOT NULL CHECK (product_type IN ('sash','robe','cap','shawl')),
  -- NULL = every product of this type. Set = an EXTRA for this one product, added on top.
  product_id    UUID REFERENCES products(id) ON DELETE CASCADE,
  -- 'rep' = pieces ordered through a ممثل (wholesaler_approval IS NOT NULL), same split as counts.js.
  audience      TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all','retail','rep')),
  cost_item_id  UUID NOT NULL REFERENCES cost_items(id) ON DELETE CASCADE,
  qty           NUMERIC(10,3) NOT NULL CHECK (qty > 0),
  note_ar       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_cost_lines_type ON product_cost_lines(product_type, product_id);

CREATE TABLE IF NOT EXISTS shop_expenses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- monthly: `amount` every month from starts_on's month through ends_on's month (open-ended if NULL)
  -- one_off / loss: `amount` once, on starts_on
  kind        TEXT NOT NULL CHECK (kind IN ('monthly','one_off','loss')),
  category    TEXT NOT NULL DEFAULT 'other',
  name_ar     TEXT NOT NULL CHECK (length(btrim(name_ar)) > 0),
  amount      BIGINT NOT NULL CHECK (amount >= 0),
  starts_on   DATE NOT NULL,
  ends_on     DATE,
  confirmed   BOOLEAN NOT NULL DEFAULT FALSE,
  note_ar     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  CHECK (ends_on IS NULL OR (kind = 'monthly' AND ends_on >= starts_on))
);
CREATE INDEX IF NOT EXISTS idx_shop_expenses_kind ON shop_expenses(kind, starts_on);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM site_settings WHERE key = 'cost_model_seeded') THEN
    RETURN;
  END IF;

  INSERT INTO cost_items (code, category, name_ar, unit_ar, unit_cost, sort, note_ar) VALUES
    -- قماش ومواد
    ('sash_satin',      'material',   'ستان الوشاح',                    'متر',  3000, 10, 'عرض ١٥٠ سم تقريباً'),
    ('sash_interface',  'material',   'حشوة/فازلين لاصق للوشاح',         'متر',  1500, 20, NULL),
    ('robe_fabric',     'material',   'قماش الروب (كريب/جبردين)',        'متر',  3500, 30, NULL),
    ('robe_lining',     'material',   'بطانة الروب',                     'متر',  2000, 40, 'للروبات المبطنة فقط'),
    ('cap_body',        'material',   'جسم القبعة (كرتون مقوّى + قماش)', 'قطعة', 1500, 50, NULL),
    ('cap_tassel',      'material',   'شرّابة القبعة (الطرّة)',           'قطعة',  750, 60, NULL),
    ('trims',           'material',   'مطاط + كبسات + أزرار',            'قطعة',  250, 70, NULL),
    ('shawl_fabric',    'material',   'قماش الشال',                      'متر',  3000, 80, NULL),
    ('sew_thread',      'material',   'بكرة خيط خياطة',                  'بكرة', 1500, 90, 'بكرة ~٥٠٠٠ متر'),
    -- تطريز
    ('emb_thread',      'embroidery', 'خيط تطريز (كون)',                 'كون',  2500, 110, 'كون ~٥٠٠٠ متر؛ الوشاح ~٣٠-٤٠ ألف غرزة'),
    ('bobbin_thread',   'embroidery', 'خيط بوبين (سفلي)',                'بكرة',  250, 120, NULL),
    ('emb_backing',     'embroidery', 'فازلين تطريز (ظهر)',              'متر',  1000, 130, NULL),
    ('emb_needles',     'embroidery', 'إبر وصيانة ماكنة التطريز',         'قطعة',  150, 140, 'مستهلكات موزّعة على القطع'),
    -- كوي وتكبيس وطباعة
    ('press_power',     'press',      'كهرباء الكوي/التكبيس + بخار',      'قطعة',  100, 210, NULL),
    ('dtf_print',       'press',      'طباعة DTF/فلكس + كبس حراري',       'قطعة', 1000, 220, 'غير مربوطة بأي منتج — اربطها إذا تستخدمونها'),
    -- تغليف وبكجات
    ('poly_bag',        'packaging',  'كيس نايلون شفاف',                  'قطعة',  150, 310, NULL),
    ('garment_cover',   'packaging',  'كيس/غطاء الروب',                   'قطعة', 1000, 320, NULL),
    ('gift_bag',        'packaging',  'كيس/علبة هدية بالشعار',            'قطعة', 1500, 330, NULL),
    ('sticker_card',    'packaging',  'ستيكر + كرت شكر',                  'قطعة',  150, 340, NULL),
    ('tissue',          'packaging',  'ورق تغليف (مناديل)',               'قطعة',  100, 350, NULL);

  INSERT INTO product_cost_lines (product_type, cost_item_id, qty)
  SELECT v.t, ci.id, v.q
    FROM (VALUES
      ('sash','sash_satin',0.5), ('sash','sash_interface',0.5), ('sash','sew_thread',0.05),
      ('sash','emb_thread',0.08), ('sash','bobbin_thread',0.3), ('sash','emb_backing',0.3),
      ('sash','emb_needles',1), ('sash','press_power',1), ('sash','poly_bag',1),
      ('sash','gift_bag',1), ('sash','sticker_card',1), ('sash','tissue',1),
      ('robe','robe_fabric',3.2), ('robe','sew_thread',0.15), ('robe','trims',1),
      ('robe','press_power',1), ('robe','garment_cover',1), ('robe','sticker_card',1),
      ('cap','cap_body',1), ('cap','cap_tassel',1), ('cap','trims',1), ('cap','sew_thread',0.03),
      ('cap','emb_thread',0.02), ('cap','emb_needles',1), ('cap','poly_bag',1),
      ('shawl','shawl_fabric',1.2), ('shawl','sew_thread',0.03), ('shawl','press_power',1),
      ('shawl','poly_bag',1)
    ) AS v(t, code, q)
    JOIN cost_items ci ON ci.code = v.code;

  -- The lined robes («مبطن» in the name) carry lining on top of the type-wide recipe.
  INSERT INTO product_cost_lines (product_type, product_id, cost_item_id, qty)
  SELECT 'robe', p.id, ci.id, 2.5
    FROM products p JOIN cost_items ci ON ci.code = 'robe_lining'
   WHERE p.type = 'robe' AND p.name_ar LIKE '%مبطن%';

  INSERT INTO shop_expenses (kind, category, name_ar, amount, starts_on, note_ar) VALUES
    ('monthly', 'rent',        'إيجار المحل/الورشة',               1000000, DATE '2026-06-01', NULL),
    ('monthly', 'power',       'مولدة (اشتراك أمبيرات)',             250000, DATE '2026-06-01', NULL),
    ('monthly', 'power',       'كهرباء وطنية',                       100000, DATE '2026-06-01', NULL),
    ('monthly', 'internet',    'إنترنت',                              50000, DATE '2026-06-01', NULL),
    ('monthly', 'software',    'سيرفر + دومين + واتساب OTP',          60000, DATE '2026-06-01', 'الذكاء الاصطناعي محسوب لحاله من السجل'),
    ('monthly', 'marketing',   'إعلانات انستغرام',                   300000, DATE '2026-06-01', NULL),
    ('monthly', 'maintenance', 'صيانة المكائن',                      150000, DATE '2026-06-01', NULL),
    ('monthly', 'machines',    'اهتلاك مكائن التطريز',               240000, DATE '2026-06-01', 'ماكنة ~١٠ آلاف$ على ٥ سنين'),
    ('monthly', 'misc',        'ضيافة ونثريات',                      100000, DATE '2026-06-01', NULL);

  INSERT INTO site_settings (key, value)
  VALUES ('cost_settings', '{"usd_iqd": 1450, "unsalaried_day_rate": 16600}'::jsonb)
  ON CONFLICT (key) DO NOTHING;

  INSERT INTO site_settings (key, value) VALUES ('cost_model_seeded', to_jsonb(now()::text));
END $$;

-- =====================================================
-- Migration 115 — staff engagement notices (2026-10-14, owner request).
--
-- Three things, all additive, all idempotent (this block is repeated in db/schema.sql, which
-- scripts/deploy.sh applies on EVERY deploy — nothing here may UPDATE existing rows):
--
-- 1. staff_app_opens.active_minutes / last_active_at — real foreground time in the app.
--    084 only knew first/last seen, so «شكد قضى بالتطبيق» was unmeasurable. The client pings
--    /api/app/active once a minute while the app is VISIBLE; one ping = at most one minute.
-- 2. break_deduction_announcements — once-only ledger keyed on the BREAK. A recompute that
--    replaces the salary transaction (soft-delete + insert) must not re-announce, so the key
--    is the break, never the transaction.
-- 3. staff_ai_messages — every message «لولو» sent a worker, kept for the admin. Owner ruling:
--    the AI messages staff WITHOUT review, so the admin's only control is reading this.

ALTER TABLE staff_app_opens ADD COLUMN IF NOT EXISTS active_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff_app_opens ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS break_deduction_announcements (
  break_id     UUID PRIMARY KEY REFERENCES staff_attendance_breaks(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount       BIGINT NOT NULL,
  announced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_ai_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date  DATE NOT NULL,
  body_ar    TEXT NOT NULL,
  facts      TEXT NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('ai', 'template')),
  guard_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_staff_ai_messages_date ON staff_ai_messages(work_date DESC);

-- 117 — «فرّغ الرف» allowlist (see db/migrations/117_shelf_clear_users.sql). DO NOTHING on
-- purpose: re-applied every deploy, it must never re-add someone an admin removed.
INSERT INTO site_settings (key, value)
SELECT 'shelf_clear_users',
       jsonb_build_object('user_ids', COALESCE(jsonb_agg(u.id), '[]'::jsonb))
  FROM users u
 WHERE u.name = 'محمد عادل' AND u.role = 'staff' AND u.deleted_at IS NULL
ON CONFLICT (key) DO NOTHING;

-- 118 — staff_activity_log by order / by arrival stage (see
-- db/migrations/118_staff_activity_order_index.sql). Idempotent.
CREATE INDEX IF NOT EXISTS idx_staff_activity_order
  ON staff_activity_log(order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_staff_activity_to_stage
  ON staff_activity_log(to_stage, created_at) WHERE to_stage IS NOT NULL;
-- Migration 119 — «أرشفة الممثل». Full reasoning in db/migrations/119_rep_archive.sql.
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE wholesalers ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_wholesalers_archived ON wholesalers(archived_at) WHERE archived_at IS NOT NULL;
