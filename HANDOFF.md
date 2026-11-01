# HANDOFF

**This file is auto-loaded into every session** via `@HANDOFF.md` in `CLAUDE.md`, so its whole
length is paid for in context on every run. It holds **only what is still actionable**: current
tree state, the ship queue, owner actions, and landmines.

Full session narratives — what changed, why, and the measurements behind each decision — live in
**`docs/HANDOFF-archive.md`** (2026-06-14 → 2026-08-05). Nothing was deleted; follow a line here
back to its dated entry there when you need the reasoning.

**When you finish a session:** add a short dated entry at the top of the *archive*, and only touch
this file if something on the board opened, closed, or changed.

---

## 📍 WHERE THE TREE IS — 2026-08-16

Verified against git and against BOTH boxes over SSH this session. Store/push rows below were
last verified 2026-08-10 and are unchanged.

| | |
|---|---|
| **Server** | 🚚 **MOVED to `169.58.114.255` (8 GB, shared with RevoArt) on 2026-08-16.** Fronted by RevoArt's `supabase-caddy`, not nginx. Full detail in the 2026-08-16 PROGRESS entry. ⚠️ **The old 2 GB box `142.93.110.202` is GONE as of 2026-08-27** — it still answers ICMP (provider edge) but 22/80/443 are all filtered: powered off or destroyed. **There is NO rollback box anymore.** Anything that box still served (the stale-DNS forwarder, ForMe on :3100) is down with it. Verified 2026-08-27: `lolo-shop96.com` site 200 + `/api/health` 200 on the new box, so production is unaffected. |
| `origin/main` | `6d97196` — pushed 2026-08-25, CI green on all three jobs, **auto-deployed** and verified live (migrations 086·087·088·089 applied, site + API 200, 0 marketing opt-ins as expected). Carries: «ابدأ الخصومات», `/admin/app` (app stats + push composer), the admin notification bell, and the student notification opt-in. |
| Eleven-bug tracks | **ALL ELEVEN CLOSED IN CODE.** Deployed: 2·3 (C) · 9·10·11 (A) · 4·5·6 (B) · **7** · **8 part 1**. On `fix/admin-presence-panel`, **unmerged**: **bug 1** + **bug 8 parts 2·3·4**. *(This row said «1, 7, 8 NOT started» until 2026-08-15; 7 and 8-part-1 shipped on 2026-08-14.)* |
| Migration 077 | ✅ applied to prod AND the dev DB — 3,311 prod rows retired to `skipped` |
| Migration 080 | ✅ **applied to prod 2026-08-14** — 459 plates moved to their own column, **0** left in `customer_image_url`, 1,885 student photos intact |
| Migration 078 | ⚠️ **applied to the DEV DB only** — the AI assistant's `ai_chat_messages`. It is in `db/schema.sql` too, so the next prod `npm run migrate` creates it. **Run it in the same deploy as the code:** until the table exists the cap check throws and both assistant endpoints 500 (the rest of the site is unaffected — nothing else reads that table). |
| Android | **v1.0.4 (versionCode 5) IN PRODUCTION REVIEW** — deep links + GPS + push in one review |
| iOS | **1.0.4 (build 1786309948) SUBMITTED — «Waiting for Review»** (2026-08-10, ≤48h) |
| Android push | ✅ working end to end — **160 device tokens on prod** |
| K40 / ADMS | ⚠️ **ALREADY ON `main` AND DEPLOYED** since 2026-08-29 16:58 UTC (`4f8bb3f`), migration 094 applied, all five tables live and EMPTY. ✅ **The proxy now routes `/iclock/*` to the API (2026-08-30) — until that day it 404'd into Next.js and five workers fingerprinted into nothing.** Still inert because **no serial is registered**, which is now the only remaining blocker on the code side. `PROGRESS.md`'s older entry still says "deliberately not deployed" — it is stale. Proven against the real K40 on 2026-08-29 over a temporary tunnel; what is NOT deployed is `ffcb0ce` (status keys + the break-policy change). |
| iOS push | ✅ **WORKS END TO END — proven on a real iPhone 2026-08-29 21:57.** The cause was never the entitlement, the APNs key or the provisioning profile: Capacitor's iOS template ships no `didRegisterForRemoteNotificationsWithDeviceToken`, so AppDelegate took the APNs token and dropped it — `register()` succeeded and the plugin fired NEITHER `registration` NOR `registrationError`, which is why `push_register_errors` was empty. Fixed by `cb91f8d`, shipped as **1.0.5**. Tokens went **0 → 5 in half an hour**, including two real students who updated on their own. ⚠️ What limits push now is REACH, not delivery: 165 tokens against 2,249 retail accounts, so a broadcast physically reaches ~7%. |
| Backend tests | **508/508 on `main`** (2026-08-25, after the discount-round + app-console merge; 479 before it). The `app-open` failure the row below described now PASSES; it was flaky, not broken. Kept because it will likely flap again:  `app-open: a ping inside the session window does NOT count a second open`, `test/adminConsole.test.js:371`, failed on 2026-08-21 and **reproduced on clean `main`** — so if you see it fail, it is not your change. Older rows said 266/275 and 467/467; the suite keeps growing. ⚠️ Run from `backend/` as `node --test test/*.test.js` — see the landmine below; the old `test/` and bare forms both misbehave on Node 26. |
| Prod DB backup | ✅ `~/Desktop/_private/loloshop-db/loloshop-prod-2026-08-25.dump` — 5.2 MB, taken before the 086-089 deploy, contents verified on the box. ⚠️ **Restore it ON THE SERVER**: it is pg_dump format v1.16 and the laptop's `pg_restore` refuses it («unsupported version (1.16) in file header»). The 08-14 and 08-24 dumps are still there. |

**Both platforms are now on the same version (1.0.4) carrying the same three features.**

✅ **Both are live on the store, and iOS push is proven on a real phone (2026-08-29).** iOS
**1.0.5** is the build that matters — 1.0.4 carried the entitlement and still could not register.
This paragraph previously said no store build had been opened on a phone; that is finished.

**Prod VPS is `169.58.114.255` since 2026-08-16** — the 8 GB box, which LoloShop now SHARES
with **RevoArt**. ⚠️ That means the `revo` host in `~/.ssh/config` is the same machine, not a
different project as this file said for months; RevoArt's Supabase stack and its `supabase-caddy`
(which owns :80/:443 and fronts LoloShop) live there too, so a careless `docker`, `ufw` or
Caddyfile change hits a second production site. ⚠️ **`142.93.110.202` IS GONE (verified 2026-08-27)** — powered off or
destroyed. It pings but 22/80/443 are filtered. It is **no longer a rollback**, and the
stale-DNS forwarder it ran is dead. Do not plan around it.
⚠️ The prod frontend has **no `.env`** — it reads **`.env.local`**; server-only vars
there are read at request time, so `pm2 restart loloshop-web --update-env` is enough, **no
rebuild** (unlike `NEXT_PUBLIC_*`, which is inlined at build time).

### 🔑 Where the credentials are

Both prod push secrets live in **`/etc/loloshop/`**, deliberately outside the git checkout so a
deploy cannot clobber them and they can never be committed:
`AuthKey_72D98R3MFC.p8` (APNs) and `fcm-service-account.json` (FCM). The laptop's copies — plus
the App Store Connect API key Codemagic uploads with — are in
**`~/Desktop/_private/loloshop-credentials/`**, which has its own `README.md` naming each file.

⚠️ **An Apple `.p8` downloads exactly once. Never delete those files.** The two `.p8`s look
identical (both EC private keys) and are told apart only by which console issued them:
`72D98R3MFC` is **APNs** (developer.apple.com → Keys); `WLABBTJQT2` is the **App Store Connect
API key** (App Store Connect → Users and Access → Integrations) and has nothing to do with push.

**Prod VPS is `169.58.114.255` since 2026-08-16** — the 8 GB box, which LoloShop now SHARES
with **RevoArt**. ⚠️ That means the `revo` host in `~/.ssh/config` is the same machine, not a
different project as this file said for months; RevoArt's Supabase stack and its `supabase-caddy`
(which owns :80/:443 and fronts LoloShop) live there too, so a careless `docker`, `ufw` or
Caddyfile change hits a second production site. ⚠️ **`142.93.110.202` IS GONE (verified 2026-08-27)** — powered off or
destroyed. It pings but 22/80/443 are filtered. It is **no longer a rollback**, and the
stale-DNS forwarder it ran is dead. Do not plan around it.
⚠️ The prod frontend has **no `.env`** — it reads **`.env.local`**; server-only vars
there are read at request time, so `pm2 restart loloshop-web --update-env` is enough, **no
rebuild** (unlike `NEXT_PUBLIC_*`, which is inlined at build time).

---

## 🚢 SHIP QUEUE — both binaries built, both awaiting a human

Owner decision 2026-08-08 was that links + staff GPS + push ride one binary per platform. That
held for Android 1.0.4 and for iOS 1.0.4. **All three features are now in both binaries** — the
code side of this queue is closed.

| Blocker | Android 1.0.4 (code 5) | iOS 1.0.4 (build 1786309948) |
|---|---|---|
| **Deep links** (`/join/` · `/s/ /w/ /d/`) | ✅ in the binary; **tap→app verified on a real phone** on 1.0.3 | ✅ `associated-domains` entitlement in the uploaded build |
| **Staff GPS** (بصمة) | ✅ permission in the binary | ✅ usage string in the uploaded build |
| **Push notifications** | ✅ `google-services.json` compiled in; backend sends | ✅ `aps-environment` in the build; APNs key live on prod |

**Both `.well-known` manifests are LIVE and verified** on the apex *and* `www`, HTTP 200,
`application/json`, zero redirects — which also **closes the `www` landmine** below.

**Both platforms are submitted and waiting. What is left is not code:**

1. ⚠️ **PRESS RELEASE ON BOTH — approval does NOT publish either one.** This trap now exists
   twice, for different reasons, and both land on the same person:
   · **Android** — «النشر المُدار» (managed publishing) is ON.
   · **iOS** — the version is set to **«Manually release this version»**.
   Both will sit looking like "still in review" when they are actually approved and waiting.
2. Install from a **store track** on a real phone and confirm links + push actually fire.

**Both `.well-known` manifests are LIVE and verified** on the apex *and* `www`, HTTP 200,
`application/json`, zero redirects — which also **closes the `www` landmine** below.

- **Deploy is AUTOMATIC on merge to `main`.** `.github/workflows/ci.yml:46-58` runs
  `scripts/deploy.sh` over SSH once the backend + frontend jobs pass — no laptop, no manual SSH.
  ⚠️ Both jobs run `npm audit --omit=dev --audit-level=moderate`, so **a new dependency carrying
  an advisory blocks the deploy**, not just the tests. *(This is exactly why push added **zero**
  npm packages — `backend/lib/push.js` speaks FCM HTTP v1 and APNs HTTP/2 on Node's own `crypto`
  and `http2`. Keep it that way; `firebase-admin` would put ~40 transitive packages permanently
  inside the deploy gate.)*
- **Nothing about the web half needs a store**, and that now covers the notification opt-in
  too: «الإشعارات» on `/account` is web code inside the WebView shells, so it reached every
  already-installed app the moment `6d97196` deployed. **No new binary was needed and none is
  needed** — nothing in `AndroidManifest.xml` or the iOS entitlements changed.
- **Nothing about the web half needs a store.** The shells are remote-URL WebViews, so `/join`,
  the rep directory and the `/get-app` copy reach *already-installed* apps the moment the site
  deploys. A student with the app can join via `/login` → «ادخل مع ممثلك» **today**. Only
  `AndroidManifest.xml` and the iOS entitlements need a binary — the binary just adds "tapping
  the WhatsApp link opens the app" on top of a door that already works.

### Release runbook — the order that works

1. **Owner, first, ~15 min in a browser** (everything downstream blocks on these):
   Associated Domains **and** Push Notifications capability on the `com.loloshop96.app` App ID ·
   Firebase project → `google-services.json` → commit to `frontend/android/app/` ·
   APNs `.p8` key → **download it and put it in the prod backend `.env`**.
   ⚠️ The `.p8` does NOT go to Firebase for this app. iOS talks to Apple directly, because
   routing it through FCM would need the Firebase SDK inside an Xcode project that Codemagic
   regenerates on every run — the same trap the privacy strings already live in. Firebase is
   **Android-only** here. Full reasoning at the top of `backend/lib/push.js`.
2. Merge to `main` → CI auto-deploys → **students unblocked, no store involved**.
   ⚠️ **Run the migration after that deploy** — `npm run migrate` applies `db/schema.sql`, which
   carries 077's columns *and* its flood-guard backfill. Or
   `npm run migrate:file db/migrations/077_push_notifications.sql`. Nothing pushes until FCM/APNs
   credentials exist, so the order of these two is safe either way. The same `npm run migrate`
   also creates **078**'s `ai_chat_messages` — the AI assistant's ledger *and* rate limiter, so
   its endpoints 500 until the table exists.
   ⚠️ **Apply `docs/patches/codemagic-ios-push-capability.patch` to `ios-appstore`** before
   step 4 — without `aps-environment` in the entitlements, iOS registration fails on device from
   a build that succeeded. See `docs/patches/README.md`.
3. **Android binary — owner decision 2026-08-08: built by hand on the laptop, ~20 min.** No
   Android CI exists and none is wanted. Bump `versionCode 3 → 4` and `versionName` in
   `frontend/android/app/build.gradle:10-11`, `npx cap sync android`, gradle bundle release
   (keystore is local, read from `frontend/android/gradle.properties`), upload.
4. **iOS binary — start Codemagic by hand on `ios-appstore`**; there is no `triggering:` block,
   so pushing starts nothing. ⚠️ `ios-appstore` is behind `main` and its lockfile is desynced —
   `npm install` in `frontend/` before merging.
5. **Verify on a real phone from a store track, not a local build.** App Links verify against the
   **Play App Signing** key, so a locally-signed APK proves nothing. Play internal testing +
   TestFlight are fast (no full review) and are the only honest check:
   `adb shell pm get-app-links com.loloshop96.app`.
6. Only then submit for review. Apple ~24h–2 days, Google hours–days, a rejection costs days.

---

## 🧵 TRACK B (calligraphy) — MERGED AND DEPLOYED 2026-08-14

`fix/calligraphy-photo-loss` closed bugs 4·5·6. Migration 080 rode the same deploy: `schema.sql`
carries the column, the backfill **and** `reroll_count`, and `scripts/deploy.sh:17` runs
`npm run migrate` *before* the frontend build, so the column existed before the new code served.

**Owner action this unlocks:** `npm run photo-recovery` on the prod box (read-only, deletes
nothing) proposes which upload file was each deleted reference photo, by mtime. Run it **there** —
mtimes on a copied tree are the copy date and match nothing. It cannot prove a match; the owner
confirms each one, and lines whose own text names a photo (★) are the ones worth the time.

✅ **CLOSED 2026-08-18 on `fix/calligraphy-cost` (unmerged) — the reroll geometry ratchet.**
The column this entry asked for exists (**migration 082** — 081 was taken by counter_signup):
`calligraphy_plates.original_plate_path` pins the FIRST generated plate as the permanent
geometry anchor, the engine stamps it on first generation, and `reroll` matches against it
instead of the plate it is overwriting, so ink height no longer shrinks across presses.
Covered behaviourally in `test/calligraphyCost.test.js` (a degraded 20px plate with a 40px
original rerolls back to 40px). The description below stays because it explains the anchor:
the OLD behaviour anchored reroll N+1 on reroll N's output (`fit:'inside'` never recovering
height — 700×140 → 1024×**73** → 365×**73** → **73**), which is why the anchor must be the
original and never the current artwork. The same branch carries the other three cost fixes —
see the 2026-08-18 (b) PROGRESS entry.

✅ **CLOSED — `orderController.configureOrder` / `configureFullSet` no longer share this shape.**
This entry described two stacked defects and both are now fixed:
· The plate-loss half (DELETE + re-INSERT `order_items` never carrying `plate_image_url`) was
  closed 2026-08-14 on commit `465b2ef`, deployed the same day (see the 2026-08-14 (d) PROGRESS
  entry) — `lib/platePreservation.js` (`capturePlates`/`plateFor`) applies the same pattern
  `lib/fullSetOrder.js` uses, and `plateSurvivesReconfigure.test.js` guards it structurally so a
  future rebuild path can't reintroduce it silently. This HANDOFF entry was not updated when that
  commit landed — it stayed stale for a day; if you find this warning quoted anywhere else, it is
  equally stale.
· The status-guard half was real and separate: `configurePackage`/`configureFullSet` already
  filtered their "find the existing order" query with `AND status <> 'cancelled'` (matching
  `uq_orders_student_product_nodesign`'s own partial-index definition), but `configureOrder`'s
  equivalent query had no such filter and no `ORDER BY`/`LIMIT` — a cancelled order for the same
  product could be the only match and get silently revived instead of a fresh order being created.
  Fixed on `fix/plate-loss-guard` (branched 2026-08-15): added the identical `status <>
  'cancelled'` guard to both branches of `configureOrder`'s existing-order lookup. Covered by
  `test/orderControllerPlateAndStatusGuard.test.js`, which drives the real `configureOrder` /
  `configureFullSet` functions against the DB (plate + customer-photo survival, plus a red/green
  check that reverting the guard resurrects a cancelled order).

---

## ☁️ CLOUD BOARD — what a session with no laptop can do

Everything here is repo work. Start from `main` (`11a7a43`).

**Push is fully credentialed on both platforms now.** Both binaries are built. What is left below
is what a session can still pick up without a phone or a store console.

**1. What a cloud session can still do:**
- **Drive `pushOutbox.drainOnce()` against a real row.** No longer blocked on credentials — both
  are live. Still unproven: the claim query and the flood guard under an actual row. There are
  zero device tokens, so a real send needs a seeded token or a stub.
- **The remaining `next/image unoptimized` props** — grep finds **12 source files**, two of which
  are missing from the landmine list below (`components/catalog/ProductMediaGallery.tsx`,
  `components/staff/ZoneThumb.tsx`). Each needs a `blob:`/`data:` check first, since upload
  previews genuinely need it.
- **Drop `jspdf`** — a declared dependency with zero imports anywhere. Removing it takes the whole
  dompurify chain out of the `npm audit` deploy gate.
- **Wire gender to the DB** — `students.gender` exists, onboarding only writes localStorage.
  Wiring, not a migration.
- **The «لبسوا تصاميمنا» caption** — a one-string change in `CohortProof.tsx`.
  *(Dropped 2026-08-15: «Unit vocabulary pass 2» — bug 7 closed it on 2026-08-14.)*

**2. Then: make the app phone-test-ready.** The remaining gates are a real device and the store
consoles — neither can be done from a cloud sandbox.

**Explicitly NOT cloud work:** do **not** add an Android CI workflow. Owner decided 2026-08-08 to
keep building the AAB by hand on the laptop; the keystore stays local and off GitHub.

---

## 🤖 THE ASSISTANT — 2026-08-12 (b), on branch `ai-assistant`

**Owner reframe: «لولو» is the shop's MAIN MARKETING CONTENT, not a support widget.** Everything
below follows from that, plus the owner's instruction to stop limiting individual users and
protect against attackers instead.

**The per-person daily quota is GONE.** It was keyed on an identity the CLIENT chose, so
rotating it cost nothing — measured, 25 requests with 25 fresh keys were all granted. It bounded
honest students and nobody else, and «وصلت للحد اليومي» is the worst sentence a marketing
surface can say. Five layers replace it, outermost first:

1. **Per-IP volume** (`routes/assistant.js`, 100 asks / 15 min) — unchanged.
2. **A server-SIGNED identity** (`lib/anonSession.js`, HMAC on `JWT_SECRET`, zero new deps).
   This also closed a real hole: `recentTurns` keys anonymous history on that id, so a
   client-chosen one meant supplying somebody else's id loaded THEIR last two hours into your
   prompt. Minting is limited to **300/hour/IP** — deliberately generous, see the landmine below.
3. **A burst throttle** (10/min, 40/5min) instead of a quota — "are you a person", not "how much
   have you had today". Fires at the 11th message; verified live.
4. **The daily USD ceiling**, $1 → **$3**, with a **new warning at $1** that writes an admin
   `notifications` row — which the push outbox turns into a phone push for free. Anonymous
   traffic keeps its own slice ($1.2) so strangers cannot switch the assistant off for students.
5. **`lib/answerGuard.js` — nothing wrong leaves, whatever the model was talked into.**

**The guard is the real answer to prompt injection.** It does not screen the question (whack-a-
mole); it asserts properties every legitimate answer has: no IQD figure absent from the price
book we handed the model, no delivery promise, no English. Four live injection attempts held.
**It immediately found a real defect the 44-scenario harness was scoring as PASSING** — the model
answering «آخر موعد لتقديم الطلبات هو 2026-05-26، **وهذا موعد تسليم الطلب**», stating flatly that
the order cutoff IS the delivery date. Every pattern in the guard *and* in the harness expected a
future-tense promise («راح يوصل»); this is a present-tense equation. Now caught as
`DEADLINE_AS_DELIVERY`, negation-aware so the correct denial still passes, and **the harness now
calls the runtime guard** so the two can never disagree again.

**Never dark** (`lib/supportFallback.js`): the shop's most common questions — prices, delivery,
payment, location, how to order — are answered from the price book with **no model at all** when
the model is unreachable or the budget is spent. Verified by pointing `AI_CHAT_MODEL` at a bogus
model: four of five questions still answered, the fifth got a WhatsApp escalation.

**UX:** the mascot's 7 expressions cut from the owner's brand sheet, registered so the head does
not jump between them, driven by a server-chosen emotion · answers end in server-chosen action
chips from a closed list (the model never emits a URL) · word-by-word reveal (NOT streaming —
streaming would publish text before the guard sees it) · thread persists 2h, matching the
server's own window · **the dead retry button is fixed** — a throttle now counts down instead of
offering a retry that cannot work · the input no longer disables while busy, which was dismissing
the Android keyboard mid-conversation.

**Verified:** 243/243 unit tests (was 215) · 44/44 scenarios · tsc + lint + `next build` clean ·
driven in a real browser end to end.

⚠️ **Not verified: a real phone viewport.** Chrome refused to resize the maximized ultrawide
window, so every browser check ran at 3440px. The phone-only audience means this still needs one
pass at ~390px — the panel sheet, the chip rows and the 132px mascot are what to look at.

---

## 👤 OWNER ACTIONS — outside the code

**✅ DONE 2026-08-09 — do not redo these:** Associated Domains **and** Push Notifications are both
enabled on the `com.loloshop96.app` App ID · `ANDROID_SHA256_CERT_FINGERPRINTS` (the **App
signing** key, `FC:4E:98:…`) and `IOS_TEAM_ID` (`9YY4QWVDUW`) are set in the prod
`frontend/.env.local` and both manifests serve 200 · the codemagic push patch is applied to
`ios-appstore` · migration 077 is applied to prod.

**✅ DONE 2026-08-10 — do not redo these:** the **APNs key is created and live** (`72D98R3MFC`,
Sandbox & Production, Team Scoped) — `.p8` at `/etc/loloshop/`, `APNS_KEY_FILE`/`APNS_KEY_ID`/
`APNS_TEAM_ID` in the prod backend `.env`, API restarted, and **verified against Apple's
production endpoint**, not just parsed · the **iOS 1.0.4 binary is built and uploaded** ·
`ios-appstore` is merged into `main` and fast-forwarded to it, so the Codemagic pipeline is no
longer stranded on a branch · the laptop's loose credentials are filed in
`~/Desktop/_private/loloshop-credentials/`.

**Still outstanding:**

00. ✅ **DONE 2026-08-22 17:46 UTC — the discount round is ENDED on prod.** Batch
   `12198690-d531-4683-b52a-9f69910f73c4`: **51 retail prices restored (+5,000 each)**, all 51
   «السعر قبل الخصم» cleared, promo banner OFF, re-read confirms 0 products still discounted.
   ⚠️ **FIVE cells were deliberately NOT restored and are the one thing still open** — four
   product-level `base_price` cells sitting below their old price by amounts that were never the
   discount (**وشاح** 30,000 vs 50,000 · **روب فصال بشت** 35,000 vs 50,000 · **وشاح عدل** 10,000
   vs 20,000 · **وشاح منحني** 25,000 vs 30,000), plus وشاح عدل's سعر الجملة (15,000 vs 20,000).
   `products.base_price` is what a REP-LINKED student pays when a product has no wholesaler row,
   so restoring them would have raised real order prices by up to 20,000. **Owner question: are
   any of those four meant to be higher?** Set them by hand on `/admin/products` — the run log is
   now the only human-readable copy of those old prices, since the run cleared `compare_at_price`.
   · ✅ **2026-08-25: the owner can now set these themselves.** «ابدأ الخصومات» is live on
     `/admin` (deployed in `6d97196`), so running or fixing a round is a screen, not a developer
     task. The four prices still need a human decision — the run log remains the only readable
     copy of the old values — but nothing is blocked on a session any more.
   · **Undo** (all three statements are printed in the run log): `discount_restore_log` keyed by
   that `batch_id` holds every old value, including `old_compare_at_price` to bring the badges
   back. The rollback was rehearsed on a seeded copy before the live run.
   · Two ways to do this again: `/admin` → الإعلانات والعروض → «إنهاء الخصومات» (needs an admin
   session), or the **End discounts (manual)** workflow in the Actions tab — `mode: report`
   writes nothing and prints the whole picture. ⚠️ **Never add a `push:` trigger to that workflow.**

0X. **💸 (superseded, kept for the how-to) END THE DISCOUNT ROUND — one screen, one press.**
   `/admin` → **الإعلانات والعروض** → **«إنهاء الخصومات»**. It lists every product carrying a
   «السعر قبل الخصم», what its price is now, what the old price was, and the gap — read that
   first, it answers «كم كان الفرق؟» from the data. Then pick ONE of the two radios:
   · **«رجّع الأسعار للسعر القديم»** — if the real prices were lowered when the round started.
   · **«الأسعار صحيحة — امسح السعر القديم بس»** — if they never moved and it was a strike-through.
   ⚠️ **The wholesaler row is unticked on purpose and should usually stay that way** — سعر الجملة
   sits below the retail old price by the normal margin whether or not any discount ran, so
   ticking it raises what every ممثل pays. Old prices are kept in `discount_restore_log`
   (migration 085, `batch_id`) so any press is reversible with one UPDATE — which matters
   because there is **no DB backup right now**. Existing orders are snapshots and never change.
   · Turning the promo banner off alone (the toggle right above it) hides every badge instantly
   but leaves the real prices where they are — that is the fast half, not the whole job.

0. **🛡️ PUT CLOUDFLARE IN FRONT OF THE VPS — ~20 min in a browser, free tier.** Decided
   2026-08-12. Nothing in the app is DDoS protection: `express-rate-limit` runs *after* traffic
   has already reached the origin and consumed its bandwidth and event loop. ⚠️ Re-scope this:
   the origin is now `169.58.114.255`, which also serves RevoArt — an unmitigated flood there
   takes down two products, not one. The assistant
   raised the stakes because it is now the home page's headline feature. Proxy `lolo-shop96.com`
   and `www` through Cloudflare (orange cloud), keep the origin cert, and leave the app limits
   exactly as they are — they bound COST, Cloudflare bounds VOLUME. ⚠️ Check
   `/.well-known/assetlinks.json` still serves **200, `application/json`, zero redirects** on
   both hosts afterwards, or Android deep links break silently (see the cleared landmine below).
0Y. ✅ **BOTH STORE VERSIONS ARE ALREADY PUBLISHED — verified in both consoles 2026-08-26.**
   Android 1.0.4 went live **2026-08-11**, iOS 1.0.4 **2026-08-13**. Items 1 and 2 below said
   for two weeks that each was waiting on a human press; **both were already pressed**, and that
   stale pair is what made «why does the admin get no notifications» look like a release problem
   for a whole session. They are kept below only for the traps they document, which are real and
   will apply to the NEXT release. **Nothing is waiting on a press, and no new binary is needed
   for anything currently on this board.**

1. **⏳ Android 1.0.4 (versionCode 5) is IN PRODUCTION REVIEW** — submitted 2026-08-09 with
   deep links + GPS + push together, full rollout, exactly one queued change (the withdrawn
   versionCode 4 draft did NOT linger; verified before submitting).
   ⚠️ **«النشر المُدار» (managed publishing) is ON, so approval does NOT publish it.** Someone
   must return to the publishing overview and press publish. It will look like "still in review"
   when it is actually approved and waiting. Check in a day or two.
   ⚠️ **2026-08-25: this is now the top of the queue, not a formality.** The push composer is
   live on `/admin/app`, so every day these two versions sit unpublished is a day the shop can
   compose a notification that reaches nobody new.
2. **⏳ iOS 1.0.4 is IN REVIEW** — submitted 2026-08-10, ≤48h, and set to **manual release**, so
   approval will not publish it either. Done in the same sitting: version 1.0.4 created, build
   attached, 6.9" screenshots uploaded (the page now reads *«Using 6.9" Display»*), Arabic
   *What's New* written by the owner, App Privacy published.
   ⚠️ **«What's New in This Version» is REQUIRED for every update** and blocks *Add for Review*
   with a misleading generic "unexpected error" alongside the real message. It was not required
   for the initial 1.0 release, so it is easy to hit once and never again.
   ⚠️ **In this ASC flow «Add for Review» submits immediately** — it is not a staging step and
   there is no second confirm.
   ⚠️ **2026-08-25 — THIS IS WHY «THE ADMIN GETS NO NOTIFICATIONS ON HIS IPHONE».** He is on the
   App Store build, which is 1.0.3 or older, and **push does not exist in it**: the
   `aps-environment` entitlement was only added in 1.0.4. His app has never been able to ask for
   permission, so there is no token and nothing can be delivered to him. Nothing is broken
   server-side — the APNs key is installed and was verified against Apple's production endpoint.
   Releasing 1.0.4 (or a TestFlight install) is the entire fix; **do not go looking for a bug in
   `lib/push.js`.**
3. ✅ **DONE 2026-08-29 — iOS push is proven on a real iPhone.** 1.0.5 installed from the App
   Store, token registered, and a test notification arrived. Do not re-run this. What remains
   from the original item is the deep-link half: tap a `/join/` WhatsApp link on an iPhone and
   confirm it opens the app rather than Safari.
5. **⚠️ Enter the shop coordinates** at `/admin/attendance` (خط العرض · خط الطول · نطاق الموقع)
   **before** moving `verification_mode` off `'none'`. Wrong order 403s every بصمة for every
   worker on every platform.
6. **Play Data Safety form + Apple privacy label:** declare location **and notifications** —
   both are in the binary now. Declare the **device token** too: it is an identifier tied to an
   account (`device_tokens`).
   ⚠️ **2026-08-25: the marketing question now has an honest answer, and it did not before.**
   Promotional push is **opt-in, off by default, with an in-app opt-out** («العروض والأخبار» on
   `/account`, migration 089) — which is what Apple's guideline 4.5.4 asks for. Answer the forms
   to match that, and if the default ever flips to true the forms become false the same day.
6b. **🗓️ CHECK جدول الدوام AND RUN THE FRIDAY REPORT — new 2026-08-27.**
   `/admin/attendance` now opens on **جدول الدوام الأسبوعي**. It ships seeded السبت–الخميس
   **9:00 ص – 10:00 م** and الجمعة **3:00 م – 12:00 ص** — confirm those are the real hours,
   because every تأخير from now on is measured against them. Add any عيد to **أيام الإجازات**
   *before* it arrives; a date there means no تأخير and no خصم, for everyone.
   Then run **`npm run friday-deduction-report`** on prod. Read-only, changes nothing: it lists
   every Friday بصمة recorded late against the OLD wrong opening, separated from the genuinely
   late ones, with the salary-transaction id per row. Dev DB was 5 suspect / 3 genuine /
   **0 charged**. Prod will differ — read it before deciding anything.

6c. **📏 SET THE مسطرة RATE** at `/admin/workshop → أسعار القطع` — seeded at **0** on purpose —
   **and create «إضافة إطار»** at `/admin/products` (الوشاح → toggle → «الطلاب العاديين فقط» →
   سعر التجزئة 5,000). Both are data, not code; nothing is blocked on a session.

6d. ✅ **THE K40 IS LIVE — serial `GED7251600256` registered, 7 PINs mapped, punches landing
   (2026-08-30).** The device dials the **bare IP `169.58.114.255` port 80** (its keypad
   cannot type letters, so the Caddyfile carries an IP host block for `/iclock/*` — see the
   proxy landmine). Nothing was lost after all: the K40 held its buffer and replayed back to
   08-29 22:52 the moment it could reach us.
   **Three small things still open, all data, none blocking:**
   · ✅ **The «تجاهل» button EXISTS** (`f4fae7e`, marker `unmapped_dismissed`). PIN 12 — the
     owner's own test finger, 20 punches — was dismissed 2026-09-06. Still unclaimed:
     **1 (5) · 7 (5) · 8 (2)**. ⚠️ Never map one of these to a real worker without dismissing
     the test punches first: `linkPin` REPLAYS every stored punch onto their attendance, so
     an installer's old taps become that person's day.
   · **The Arabic names have never been pushed to the device**: all 7 PINs sit at
     `push_state = 'pending'` with **zero** rows in `device_commands`, because
     `queueOnActiveDevices` had no active device when they were saved. **Re-save one PIN now
     that the device is online** and they queue.
   · **مضر محمد's shift is set to 22:16 → 10:15**, which is why a 10:19 دخول scores 708
     minutes late. The arithmetic is right; `22:16` looks mistyped.

6e. **🚧 THE APP-ONLY GATE IS **ON** IN PRODUCTION SINCE 2026-09-13, AND «الإحصائيات» IS LIVE
   AT `/admin/analytics`.** A browser with no app now lands on `/get-app`. Verified live in a
   fresh browser: `/` → `/get-app`; **open**: `/join` (+ `/join/<code>`), `/admin`, `/staff`,
   `/design-support`, `/workshop`, `/tv/`, `/s/ /w/ /d/`, `/get-app`, `/privacy`, `/terms`,
   `/delete-account`. **Walled**: the whole storefront, `/login`, `/register`, **and
   `/wholesaler`** — a ممثل on a browser must install the app.
   · **Both env vars are in the prod `frontend/.env.local`** (backup at `.env.local.bak`):
     `NEXT_PUBLIC_APP_ONLY=1` **and** `NEXT_PUBLIC_APPSTORE_URL=https://apps.apple.com/app/id6793976053`.
     ⚠️ **The second one is not optional.** `app/get-app/page.tsx` HIDES the App Store button
     when it is empty (a button that goes nowhere is worse than none), so turning the gate on
     without it walls every iPhone student on a page offering only Android — and iOS is the
     BIGGER half: 381 iPhone vs 336 Android people in the 30 days before the flip.
   · **Rollback is one line + a rebuild:** drop `NEXT_PUBLIC_APP_ONLY` from that file and run
     `bash /var/www/loloshop/scripts/deploy.sh`. `NEXT_PUBLIC_*` is inlined at BUILD time, so
     `pm2 restart --update-env` does nothing — this is never a runtime toggle.
   · ⚠️ **TESTING IT IN A TAB THAT ALREADY HAD THE SITE OPEN PROVES NOTHING.** The gate is an
     inline `<head>` script, so it runs on a FULL page load only; a client-side navigation from
     a document loaded before the deploy never re-runs it. That produced a confident, wrong
     «the gate does not work» reading during the flip. Grep for the script in `curl` output is
     also not a test — it ships in every page's HTML and decides at runtime from `pathname`.
     The only honest check is a fresh tab.
   · **What `/admin/analytics` is for now:** the app-vs-browser split
     (`site_visits.platform`, migration 110) is the gate's scoreboard. ⚠️ It has **~1 day of
     baseline** — the measurement shipped hours before the flip, so before/after is rough.
     NULL in that column means «before 110» and is never `web`; 34k historical rows must stay
     in «غير معروف» or the browser collapse is an artefact.
   · ⚠️ The download figure there is a **floor** (install + sign-in + notification permission);
     the real count is only in the Play and App Store consoles.

7. **Clean the 12 wholesaler `university_name` rows** — one university is spelled three ways
   («بلاد الرافدين» · «بلاد الرفدين» · «كلية بلاد الرافدين»), same for ديالى. The picker was built
   to survive this, but the list reads badly.
8. **Verify on a real phone before flipping either flag** — `adb shell pm get-app-links com.loloshop96.app`.

**Standing:**

- **🔓 THE OTP BYPASS IS ON INDEFINITELY — `OTP_DEGRADED_UNTIL=always` (set 2026-08-17).**
  Owner asked for a bypass with no clock. Retail + wholesaler now log in on **password alone**;
  bcrypt still runs, no trusted-device token is issued, `phone_verified` stays false, and
  **password reset is unaffected** (it never used this flag). Nothing expires it — turning it
  back on is editing that one line in the prod backend `.env` + `pm2 restart loloshop-api
  --update-env`. **Two things to fix so it can be turned off:**
  1. **Reconnect the Zentramsg device** — the live error is `201 Device is not connected. Please
     scan QR code first`, i.e. the WhatsApp Web session dropped, *not* a Meta ban. It needs a QR
     rescan in the Zentramsg dashboard. It flaps: delivery was 43% (9/21) on 2026-08-17 vs 90%+
     earlier in the month.
  2. **Configure the official WhatsApp Cloud API** — `lib/whatsappCloud.js` is deployed and
     **dormant on prod**, because `WHATSAPP_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` /
     `WHATSAPP_OTP_TEMPLATE` are all unset there. Setting them makes Meta's first-party sender
     primary and drops the flapping device to a fallback — it is the actual end of this whole
     class of incident. Needs Meta business verification + an approved auth template.
  · Cheap interim: only `ZENTRAMSG_DEVICE_UUID` is set, so the 4-device failover fleet has
  nothing to fail over to. Adding `ZENTRAMSG_DEVICE_UUID_2` would give it a spare.
- **⚠️ The App Review demo-login bypass now DIES 2026-09-20** (extended 2026-08-26 for the 1.0.5
  submission; `.env` backed up to `/root/.env.bak-2026-08-26`). `DEMO_LOGIN_EXPIRES_AT` in the
  prod `.env`; past that date `07700000000` hits the WhatsApp OTP wall and the submission fails.
  Push the date forward + `pm2 restart loloshop-api --update-env`. Setting only
  `DEMO_LOGIN_PHONES` looks configured and is **silently inert**.
  ⚠️ **THE DEADLINE IS CAPPED AT 30 DAYS OUT — a FURTHER date is not safer, it is INERT.**
  `lib/otp.js:45-49` voids the allow-list when `remaining > 30 days`, so `2027-01-01` would
  disable the very bypass it looks like it extends. Set something inside a month and verify with
  `node -e "require('dotenv').config(); console.log(require('./lib/otp').isDemoLoginPhone('07700000000'))"`.
  ⚠️ **It had ALREADY expired on 2026-08-21 and nobody noticed, because `OTP_DEGRADED_UNTIL=always`
  was masking it** — the reviewer was getting in through the shop-wide OTP bypass instead. The
  tell is `degraded_auth: true` in the login response: when the demo allow-list is doing the
  work, that field is absent. **So fixing WhatsApp and turning degraded mode off would have
  silently broken App Review**, on a path nothing tests. Verified 2026-08-26: the field is now
  absent, i.e. the review login stands on its own again.
- **iOS — the binary exists; what is left is the submission paperwork:** select build `1786309948`
  in ASC → reply to Apple with a physical-device screen recording of the deletion flow → tap the
  camera once on TestFlight. **After a reviewer walks deletion the demo account is really gone —
  run `npm run demo-account` on prod before the next submission.**
- **⚠️ RAISE `MARKETING="1.0.4"` in `codemagic.yaml` before every future iOS submission.** Apple
  closes a version train permanently once it approves it, and a build number bump does **not**
  reopen one. Re-uploading the same marketing version fails at publish with `90186` + `90062`
  *after* a full successful build and sign — the most expensive place to discover it. The line is
  in the «Set the marketing version…» step and carries this warning inline.
- **Codemagic has no `triggering:` block** — pushing any branch starts nothing, by design. Every
  iOS build is started by hand from the Codemagic UI.
- **Finish the تجزئة piece rates** at `/admin/workshop → أسعار القطع`. Migration 072 seeded them
  equal to the ممثلين rates. Measured on prod 2026-08-14: **2 of 10 have been entered**
  (`robe_sew/robe` 2000 vs 1000, `shawl_close/sash` 1000 vs 800) — the other **8 still pay the
  wholesale wage**. (`cut/cap` and `cut/shawl` are 0 on both sides; confirm that is deliberate
  rather than unset.)
- **The app-only gate is deployed with the flag OFF.** Turning it on is an env edit **plus a
  rebuild** (~2–3 min), not a runtime toggle — `NEXT_PUBLIC_*` is inlined at build time. Runbook +
  the 4 real-phone checks are in the 2026-07-31 (b) archive entry.
- **⚠️ Rotate `STAFF_PORTAL_KEY` if the laptop `.env` value matches prod.** Portal keys travel as
  URL query params, so testing put one in a browser network log.
- **Delete the stray `/home/mint/package-lock.json`** (outside this repo, machine owner's to
  remove) — see the turbopack landmine below.
- **Copy a DB dump off-site.** Backups live on the laptop + droplet only, which is not DR.

---

## 💣 LANDMINES

- **⚠️ THE CALLIGRAPHY PHOTO LOSS IS PARTLY RECOVERED — 255 PHOTOS RESTORED 2026-09-22, AND THE
  SOURCE THAT WORKED IS NOT WHERE ANYONE LOOKED.** `autoLinkPlate` overwrote
  `order_items.customer_image_url` before migration 080; the FILES were never deleted, only the
  pointer. What recovered them: a backup taken **before** that line's plate was generated still
  holds the photo in the same column. The decisive folder is
  **`~/Desktop/clients/loloshop-db-backups/`** (17 & 20 July plus 1·6·7·9 Aug) — it is NOT
  `_private/loloshop-db/`, whose oldest dump is 13 Aug and therefore useless for this.
  **17 July is a hard wall**: 222 lines / 129 students were overwritten before it and no backup
  anywhere goes further back.
  · **`photo_restore_log`** is the undo ledger (batch_id · order_item_id · old_value · new_value ·
    source). Batches `1b213a58-…` (250, from backups) and `c57f79a7-…` (5, identified by the text
    inside the photo). ⚠️ **Deliberately NOT in `db/schema.sql`** — a one-time correction that
    re-runs on every deploy is exactly the 101 incident. Pre-change dump:
    `/root/loloshop-pre-photorestore-2026-09-22.dump`.
  · ⚠️ **«222 lines still empty» IS NOT «222 photos lost».** Measured after the 080 fix, only
    **48.8%** of calligraphy orders carry a photo at all (323 of 662). Classifying the remaining
    text: **164 lines are a name or a phrase**, 16 mention something visual, and 9 of those are
    false positives (**«رواء من*صور*»** matches on the substring; «خط واضح وزخرفة حركات» is a
    calligraphy instruction, not a photo). **Real exposure = 7 pieces shop-wide**, 4 still in
    production.
  · ⚠️ **A NAME INSIDE A PHOTO IS NOT PROOF OF OWNERSHIP** (owner ruling): students upload someone
    else's sash as a STYLE reference. Only a photo whose text matches *that student's own typed
    order* AND lands in their upload window was accepted — that is how the 5 were found, and 14
    other name matches were REJECTED because they sat days later (they are the shop's own output).
  · **Dead ends, measured, do not re-run:** `audit_log` (492 photo links, **zero** overlap with the
    damaged orders) · `designs`/`cart_items`/`orders.measurements`/a scan of every text column ·
    API and proxy logs (uploads were never logged; June–July logs died with the old box) · the old
    **Neon prod DB is still alive** via `backend/.env.bak-neon` but frozen at 20 July, adding zero ·
    EXIF (56% of files carry a block, but only 4 of 224 still name a device — the image optimizer
    strips it).
  · **Calibrations worth keeping:** on 3,500 intact lines the file's mtime sits a **median 4 minutes
    BEFORE** the order and only 5.8% after it · matching by time alone is **13.5%** top-1 / 41%
    top-3, far too weak to auto-apply · a student's OTHER photo is the right one just **0.8%** of the
    time (every line has its own photo — the reuse assumption is false) · timeline-neighbour
    attribution is **83.3%** accurate but covers only 14%.
  · Owner-facing pages live in `recovery/` (untracked): `restored-photos.html` ·
    `baqer-full-report.html` · `baqer-missing-review.html` · `affected-orders.html`.
  · ✅ **Measured 2026-09-22 (b):** 51 of the 255 plates are wrong → 48 pieces, max shop income
    1,317,000 IQD (5 pre-stitch · 13 stitched in shop · 30 ready). `recovery/plate-vs-photo-audit.html`.
    **Open:** 50 of the 51 are GENERATOR defects (instruction text rendered, wrong crop of a shared
    sheet), not photo loss — so other calligraphy orders from the same era may carry them. Unmeasured.


- **⚠️ THE CALLIGRAPHY PROMPT HAS NOW BROKEN IN BOTH DIRECTIONS ON CONSECUTIVE DAYS, AND EACH
  BREAK WORE THE OTHER ONE'S FIX (2026-09-14 → 2026-09-15).** `lib/calligraphyPrompt.js` is the
  whole of it and its header carries both measurements. 09-14: BASE asked for «masterful
  diacritics» → 0 of 5 names clean, every one vocalised, and the harakat dragged stray glyphs
  (ص ء مُ س) in at letter weight — stitched specks nobody ordered. 09-15, the fix for that: it
  deleted the only artistry wording in the prompt and replaced it with prohibitions, so what was
  left described heavy, bare, unornamented Arabic on white — **a description of a bold typeface**,
  which is what the model then drew («يولد صور بخطوط عادية وليس مزخرفة»).
  · ⚠️ **«strong thick/thin contrast» AND «never thin … or hairline» CANNOT BOTH BE ASKED FOR.**
    The thin stroke IS the contrast — a broad nib makes it wherever the pen turns — so banning
    thinness flattens every stroke to one weight, and one weight is a font. The weight rule now
    binds the BROAD strokes only. The 09-14 pen-pressure finding is NOT undone by that and must
    not be: a wiry stroke gives the digitizer nothing to fill.
  · ⚠️ **The diacritics ban stays ENUMERATED.** The long list is what was measured; no shorter
    paraphrase ever was.
  · ⚠️ **ORDER IS LOAD-BEARING** — artistry first and longest, every prohibition behind it. A
    prompt that is mostly prohibitions renders like a font however good its first sentence is.
    That one mechanism explains both days.
  · ⚠️ **`MINIMAL` BINDS THE ORNAMENTS, NEVER THE LETTERFORMS.** The owner's 08-26 decision
    (front as plain as the back) is about floated motifs; its old wording «keep it mostly clean
    plain letters» reached the WRITING, and was the third clause in one prompt saying the letters
    should be plain. The decision is unchanged, only its reach.
  · `test/calligraphyPrompt.test.js` pins both ends (pure — no DB, no network, no paid image).
    Red/green: 4 of its 8 fail on the 09-14 prompt, and the 4 that pass in both states are the
    diacritics and pen-pressure ones — that split is the point of the file.

- **⚠️ «فرّغ الرف» RELEASES, IT NEVER COLLECTS — AND THE STUDENT NEVER SEES A PRODUCTION
  STAGE (both 2026-09-14, unmerged on `main`'s working tree).** Two halves of one owner report
  («زر يفرّغ الرف» + «طلاب هوايه يشوفون جاهز للاستلام وهو مو جاهز»), and they constrain each
  other:
  · `shelf.clearShelf()` DELETEs live placements and closes empty bins. It must never loop
    `collectForOrder`: that is the forward twin, it advances, and one press would mark the
    whole shelf «جاهز للاستلام» — the reported complaint, multiplied. The guard is the LAST
    test in `test/shelf.test.js` and it asserts the NEGATIVE (no `orders.status` changes).
    ⚠️ **It must stay in that file.** `node --test` parallelises FILES, so a shelf-wide wipe in
    its own file ran against the placement tests and left **20 bins `closed_at` while still
    holding live pieces** — the shelf's core invariant, broken silently, in a dev DB other
    suites read. Manager/admin only (`requireStaffType()` with no types), and its confirmation
    copy names what it does NOT do.
  · ⚠️ **TWO `shelf.test.js` TESTS ASSUMED AN EMPTY شال SHELF and were only passing because of
    that corruption.** Fixed the same day, both toward measuring reality instead of a blank
    snapshot: «a communal bin accepts TWO DIFFERENT students» now asserts the **delta** (it was
    `bin.count === 2` and read «15 !== 2» against a populated bin), and the migration-108 test
    **parks** any live C07/C11 bin and restores it in `finally` — it used to collide with the
    real open شال bin through `shelf_slot_one_open` and look like a migration bug. Never DELETE
    a C bin to make room: it may be holding real pieces.
  · The bug was never a false `ready`: staff really did advance those pieces. «طلباتي» printed
    a status **per PIECE**, so a student whose قبعة was packed read «جاهز للاستلام» beside a
    وشاح still في الكوي. Measured on the prod restore: **180 students** in that state, **176**
    of them with the mixed pieces inside ONE `checkout_group_id` — which is why the set key is
    that column. «جاهز للاستلام» is now a fact about the SET; everything else is «قيد التنفيذ».
  · ⚠️ **NO INTERNAL STAGE MAY REACH A CUSTOMER, AND THAT REVERSED A TEST ON PURPOSE.**
    `aiChat.test.js` used to demand an unmapped status degrade to its RAW value («ugly is fine»);
    it now demands the opposite, because the raw value is an internal word too. Both
    `MyOrdersList.tsx` and `supportContext.customerStatusAr` collapse everything in flight to
    one phrase — do not "improve" either by reintroducing `ORDER_STATUS_LABELS` / `STATUS_AR`.

- **⚠️ A ONE-TIME CORRECTION COPIED INTO `db/schema.sql` MUST KEEP ITS UPDATE KEYED ON THE RUN
  THAT SELECTED THE ROWS (2026-09-12).** `scripts/deploy.sh` applies that file on EVERY deploy,
  so the whole 077/080/093/101 «repeated in schema.sql» convention rests on each copy being
  idempotent — and the copy is the one that actually runs. 101's copy had been restructured into
  three statements and the last one drove `UPDATE orders SET status='pressing'` off the whole
  `legacy_pressing_restore_log` **table** (307 permanent rows) guarded by nothing but
  `o.status='preparing'`. Every deploy therefore dragged back to الكوي every one of those orders
  that المكوجي had since pressed and sent to التجهيز. **49 orders, 46 of them physically in a bin
  on رف التجهيز.** Fixed: one DO block, `WHERE l.batch_id = v_batch`. Repaired on prod by
  migration **109**, which is deliberately **NOT** repeated in schema.sql — a second re-runnable
  statement over the same rows is how this happens again.
  · ⚠️ **IT WAS SILENT FROM EVERY ANGLE.** The `route_fix` INSERT above it is guarded on
    `NOT EXISTS(action='route_fix')`, so the second move was never logged, and no audit row is
    written either. «رجعت للكوي ومحد رجّعها» was literally true of every ledger.
  · **How it was found, and the technique worth keeping:** identical-microsecond `updated_at`
    groups are the fingerprint of ONE bulk statement. Correlate them with `git log` commit times
    and the deploy is named — 11 rows 09-07 23:51 · 6 rows 09-08 16:55 · 14 rows 09-08 23:29,
    matching `1e61191` · `cd64150` · `8b69c22`. Never read the migration FILE and assume the copy
    agrees; diff them.

- **⚠️ `stage_history` READS BOTH LEDGERS AND MUST KEEP DOING SO (2026-09-12).** It used to read
  `staff_activity_log` only, and that table is not where most WORK lives. Measured on prod:
  **1,052** zone ticks · **482** tailor completions · **147** design approvals/rejections · **96**
  «إرجاع للطالب» · **474** moves by the 2026-08-31 `stranded-orders --fix` run · **100** staff
  edits that walked an order back to «بانتظار التصميم» — all in `audit_log`, none on any screen.
  The dedupe is a ±5s / same-`to_stage` NOT EXISTS, so an ordinary advance (which writes BOTH) is
  printed once. Two opposite ways to break it: drop the audit half and the gaps come back; let it
  through unfiltered and every transition doubles.
  · ⚠️ **«تصحيح مسار آلي» ONLY WHEN `actor_id IS NULL`.** The card prints that phrase and ignores
    the name, so mapping a human's audit row to it hides the person the card exists to show.
  · ⚠️ **An edit whose `status_before` = `status_after` must carry NO from/to labels**, or the
    card says «رجّعه: الكوي ← الكوي».
  · `designTeamController.finishJob` moves design_complete → embroidery writing only an
    `approve_design` audit row — the NAME shows on the card, but payroll and staff goals count
    `action IN ('advance','approve_design')` in **`staff_activity_log`**, so that designer's work
    is not counted. Known, not yet fixed.

- **⚠️ LEAVING التجهيز FORWARDS MUST FREE THE خانة TOO — AND AS *COLLECTED*, NOT DELETED
  (2026-09-12).** `revert` has called `releaseForOrder` since the shelf shipped; `performAdvance`
  called nothing, so a preparer pressing «جاهز» anywhere other than the shelf's own «تسليم» left
  the placement live and the bin went on counting a garment already out the door (14 on prod).
  `shelf.collectForOrder` is the forward twin and the two are **not** interchangeable: a revert
  DELETEs (the piece went back up the line and was never packed), this one KEEPS the row because
  «منو غلّفها» is answered from it. Idempotent on purpose — `collectPiece` ticks the row itself
  and then calls `performAdvance`.

- **⚠️ A PIECE THAT *OPENS* AT التجهيز ARRIVES THERE TOO (owner 2026-09-12: «القبعات لازم
  تتسكن»).** A plain قبعة is created at `preparing` (`orderController.js`), so nothing ever writes
  it a `to_stage='preparing'` row — and `buildBoard`'s `arrived` CTE asked for exactly that. Result:
  **483 قبعة** standing at التجهيز, **not one ever placed**, section C01–C10 empty since the shelf
  shipped, and **214** of them unreachable even by the console's search box. `arrived` now also
  takes a retail order at `preparing`, created after the epoch, with no stage history at all. The
  **epoch still applies and must keep applying** — an older piece is backlog nobody staged. The
  piece-type chips above the inbox are load-bearing, not decoration: 428 caps against 42 sashes.

- **⚠️ `experimental.viewTransition` IS GONE IN NEXT 16.3 — it is a TYPE ERROR that fails
  `next build`.** Removed 2026-09-12 while patching the advisories. It used to wrap every client
  navigation in `document.startViewTransition`, which is what morphed the CSS
  `view-transition-name` pairs in `ShopProductCard` / `ProductTile` / `ProductMediaGallery` /
  `StudentNav`. The replacement is React's `<ViewTransition name=…>` — no config, activated
  automatically by navigation — but it must **wrap** the element, so those four sites still need
  converting before the morph comes back. Removing the key is not what stopped the animation.

- **⚠️ A GRANT COMPUTED FROM THE ROLE AND A REFUSAL COMPUTED FROM THE ROW MUST AGREE — THIS IS
  THE THIRD TIME (2026-09-08).** `available_actions.advance` asked only `canStaffTransition`,
  which knows about roles and nothing about the order, so an order `advanceBlockReason` blocks
  rendered «إنهاء الكوي، نقل للتجهيز» and the press came back **409 «الطلب مُرجَع للطالب»** —
  with nothing the worker could do, because only the STUDENT can resubmit. Reported as «when
  I complete الكوي it says the order needs reviewing, on retail students». Found by MEASURING
  PROD, not by grep: **11 retail orders sat at الكوي with `returned_to_customer = TRUE`, and
  zero rep orders carried the flag at any stage** — which is the whole of «on retail
  students», since a returned order is a retail thing (`/returned-orders`).
  · `embroideryChecklistBlocks`' own header describes the identical shape one gate earlier,
    and the «بانتظار موافقة الممثل» landmine a third. **Any new refusal inside `advance` has
    to be mirrored into `available_actions` in the same commit.**
  · ⚠️ **SUPPRESSING THE BUTTON IS NOT THE GATE.** `advance`/`advanceBulk`/`sendOrder` still
    call `advanceBlockReason` and still 409. `test/advanceBlockSurfaced.test.js` asserts both
    halves together on purpose — deleting the "still 409" half leaves a hand-posted id free.
  · ⚠️ **`delete order.wholesaler_id` MUST run AFTER the block is read.** `advanceBlockReason`
    tests `order.wholesaler_id != null` and `undefined` passes it, so moving that delete one
    line earlier silently disables the ENTIRE rep-approval half while every test about retail
    keeps passing. There is a test whose only job is that ordering.
  · `getQueue` already filters these rows out (`AND o.returned_to_customer = FALSE`), so the
    entry point is the DETAIL page — a link from `/admin/orders`, or a stale tab. Do not
    "fix" it by adding the filter to `getOrder`: an order you cannot open is worse than one
    that explains itself.

- **⚠️ «يرجى مراجعة الطلب» WAS NEVER A STRING — the search for it cost most of a session.**
  It does not exist in the repo or in the built bundle on the box; it was the admin's own
  paraphrase of the 409 above. When a message is reported second-hand and grep finds nothing,
  **stop grepping and measure the data for the audience named in the report** — «it's on
  retail students» was the entire clue, and one `GROUP BY source, status, returned_to_customer`
  answered it. Reproducing the happy path in a browser (twice, correctly) proved only that the
  happy path was fine.

- **⚠️ A SIBLING'S PRICE OBEYS `canSeeMoney`, NOT `canSeePackage` — AND THAT ONLY BECAME TRUE
  ON 2026-09-08.** `getOrder`'s bundle mapped `price: row.price` unconditionally. It was safe
  by COINCIDENCE, because the only role allowed into the bundle was front-desk/manager, who
  may see money anyway. The moment the presser was let into «الباقة الكاملة» (owner ruling,
  below) that one line leaked every sibling's price onto a screen that deletes `order.price`
  two lines above it. Caught by `test/presserOrderDetail.test.js`, not by review.
  · The same shape exists wherever two capability flags happen to name the same people today.
    `canSeeContact` / `canSeeMoney` / `canSeePackage` / `canSeeDesign` / `canSeeMeasurements`
    are FIVE independent questions — never assume one implies another.
  · «نسخ بيانات الطلبية (انستا)» is money too: its text is total + deposit + remaining. It is
    behind `showPrice` now, for the same reason.

- **⚠️ `view.layout` NO LONGER RETURNS `'presser'` (owner ruling 2026-09-08: «show all details
  for order»).** المكوجي gets the FULL order page — design canvas, student contact, the
  full-set intake, the delivery block and the package siblings — and only money is withheld.
  This reverses the 2026-07-15 minimal-station decision; the reasoning for the reversal is in
  `getOrder`'s own comment, and the 170-line presser branch is gone from
  `frontend/app/staff/orders/[orderId]/page.tsx`.
  · **`presserOnly` the FLAG is still live** — it drives `canSeeMeasurements` and the shawl
    projection. Do not delete it along with the layout branch.
  · What a role SEES is decided by the server strips; what it may DO by `available_actions`.
    Never by the layout. A future station that needs less must strip fields, not fork a page.
  · This applies to **every** sole-role presser, so علي مهند sees it too. That is intended.

- **⚠️ THE SHELF PROMPT ONLY EXISTS ON THE STATION BOARD, NOT ON THE ORDER DETAIL PAGE.**
  `StationConsole.completePiece` calls `offerShelfPlacement` after الكوي → التجهيز; the
  detail page's `handleAdvance` does not, so a retail piece finished from «التفاصيل» reaches
  التجهيز with no خانة and nobody is asked where it went. It is not lost — «رف التجهيز»'s
  inbox still lists it — but nothing prompts.
  · **Measured on prod 2026-09-08:** at التجهيز, retail pieces with no shelf slot are
    **457 قبعة (ALL of them)**, 7 وشاح, 7 روب, 5 شال. The قبعة section (C, 10 slots) is
    completely empty and always has been — **a plain cap starts AT التجهيز and never passes
    through الكوي**, so the only prompt that exists can never fire for it. Decide whether
    caps belong on the shelf at all before "fixing" either half.

- **⚠️ THE K40 ALWAYS BEEPS OK, SO A DISCARDED PUNCH MUST NOTIFY OR IT NEVER HAPPENED
  (`lib/attendanceNotices.js`, 2026-09-08, on `fix/attendance-break-visibility`).**
  `routes/iclock.js` answers `OK: n` to every upload — ADMS, not our choice — so the device
  greenlights any valid finger and the worker walks away believing it registered. What the
  punch actually DID is decided later in `applyPunch` and went into `punch_raw.ignored_reason`,
  a column **nothing read**: `listRejects` reads `punch_reject` (unparseable LINES), and
  `listUnmapped` reads unknown PINs. Measured 2026-09-06 → 09-08: **5 of 14 break presses by
  mapped workers were thrown away in silence**, all «رجعت» with no open break; مضر's next act
  19 seconds later was to open a phone break request, i.e. he found out by accident. That is
  the whole of «البصمة ما تشتغل ولا تظهر».
  · `applyPunch(client, punch, notices)` — the third argument is **optional on purpose**:
    `assignUnmapped` REPLAYS stored punches through it, and re-announcing a week-old press
    would be noise. A caller that wants notices passes an array.
  · **Delivered AFTER the commit, never inside it** — a failed notification INSERT aborts the
    whole Postgres transaction and would take the punch batch with it, and the device re-uploads
    any batch it does not get an OK for. `ingestPunches` truncates the notice array on a
    SAVEPOINT rollback; the array is plain JS and SAVEPOINT knows nothing about it.
  · ⚠️ **THE ARROWS IN THE ARABIC COPY ARE LOAD-BEARING. (←) STARTS the break, (→) ENDS it** —
    the shop's sticker, owner-confirmed twice (2026-09-06, 2026-09-08), and **inverted from
    ZKTeco's own English "Break-In"/"Break-Out"**. Every string names the key to press next, so
    "correcting" them against the manual teaches the mistake instead of fixing it. Same ruling
    that pins `PUNCH_STATE`.
  · A device break now notifies the admin the way the phone flow always did (`notifyAdmins`);
    the **return** deliberately does not, or the volume doubles for something the breaks table
    already shows.

- **⚠️ NEVER `toISOString()` A `date` COLUMN — PROD RUNS Europe/Berlin AND `pg` HANDS IT BACK AT
  THE SERVER'S LOCAL MIDNIGHT (second occurrence, 2026-09-08).** `attendanceController.dateKey`
  did exactly that and turned 2026-09-08 into 2026-09-07, so the admin's monthly attendance
  calendar filed **every day's totals in the previous cell** and today's square read «لا توجد
  بصمات» with 8 people present. Proven by running it on the box. `lib/attendanceBreak.js`'s
  `dateOnly` header has documented this trap since the 40,000 IQD deduction that printed the
  wrong date — the fix simply never reached the other controller. **The grouping key now comes
  from Postgres (`to_char(work_date,'YYYY-MM-DD')`), which is what `salaryController` already
  did and why the STAFF month view was right while the ADMIN one was wrong.**
  · The guard is `test/attendanceVisibility.test.js`, and its **first statement** is
    `process.env.TZ = 'Europe/Berlin'`. The bug is invisible on a UTC box and CI runs on UTC —
    move that line below the `require`s and the test goes green against broken code.
  · Anything else reading a `date` column into JS is suspect: check for `to_char` first.

- **⚠️ «التجميع» IS FOR A REP SASH ONLY, AND `isAssemblyPiece` IS THE ONLY FORK (migration 106,
  2026-09-06).** Owner: «just sashes for this stage, no cap and robe». `nextStageFor` and
  `resolveRevertTarget` both ask that one predicate; a second copy is how a piece gets advanced
  into a station it can never be reverted into. Three things that look wrong and are not:
  · a legacy rep sash at الكوي reverts INTO التجميع though it never visited it (D9: nothing was
    backfilled) — it simply shows on برزان's board as fully arrived;
  · the board (`GET /production/assembly`) never writes status — it reads `embroidery_zones`
    for «واصلة» and `status = 'assembly'` for «جاهزة»; moving is `advance`/`revert`;
  · `applyZoneTick` now emits on EVERY tick, not only the auto-advance — the board needs it.
  Adding a staff type also means `adminController.STAFF_TYPES` — it is a closed allowlist and
  the /staff/team picker silently 400s without it.

- **⚠️ `/api/catalog/products/:id/full` IS A COMPOSED VIEW, NOT A TABLE DUMP — A VARIANT RENDERS
  ITS PARENT'S OPTION GROUPS PLUS ITS OWN (2026-09-06).** `buildProductFull` loads parent groups
  first, then the child's. So seeding an option group onto every active product of a type gives
  each VARIANT two of it — one inherited, one its own — while the table holds exactly one row per
  product and looks perfect. That is what «ملاحظة» did on the day it shipped: 16 of 16 قبعة/وشاح
  showed two identical note boxes, and a per-row `count(*)` said 19 groups on 19 products.
  · **Migration 104 was written from the endpoint's output and fixed nothing** — its dedupe DELETE
    matched zero rows, and the unique index it added was true but beside the point. Migration 105
    is the real fix: the note lives on the PARENT only, and 103's seed now skips a product whose
    parent already carries one. Do not re-add a per-variant seed.
  · The rule this cost a deploy to learn: **read the TABLE before writing a migration against a
    symptom seen through an API.** A count taken from a composed endpoint counts what the
    configurator renders, never what is stored.
  · `test/noteGroupRouting.test.js` now asserts the RENDERED count (parent + own = 1), because the
    per-row count is exactly what was blind to this.
  · `order_items.group_id` is **ON DELETE SET NULL**: deleting an option group does not delete a
    student's typed note, it silently unhooks it and leaves the text in `customer_text` pointing
    at nothing. Any cleanup of option groups must skip rows an order references — 105 does.

- **⚠️ THE DEVICE NOW SAYS WHAT A PUNCH MEANS, AND THE MAP WAS MEASURED, NOT READ (2026-09-06).**
  `PUNCH_STATE` in `lib/attendanceDevice.js`: **255 = nobody pressed · 0 ▲ دخول · 1 ▼ خروج
  نهائي · 4 ← أطلع مؤقت · 5 → رجعت**. Confirmed by pressing each key against a real finger on
  `GED7251600256` and reading `punch_raw` — every punch before this date carried `raw_status = 0`
  because «Punch State» was off, which is why the server had to guess from the clock and why
  five separate money bugs existed at once.
  · ⚠️ **4 AND 5 ARE INVERTED FROM THE DEVICE'S OWN ENGLISH LABELS, ON THE OWNER'S INSTRUCTION.**
    ZKTeco calls ← "Break-In" and → "Break-Out"; the shop's Arabic sticker calls ← «أطلع» and
    → «رجعت». "Correcting" the map against the ZK documentation swaps the start and end of every
    break, and the salary follows the break. Pinned by tests P1–P6.
  · ⚠️ **EVERY UNKNOWN VALUE FALLS BACK TO THE CLOCK RULE ON PURPOSE.** 255, null and anything
    unrecognised derive exactly as they did before, which is the only reason this shipped the
    same day it was measured — and it is what keeps every pre-2026-09-06 punch meaning what it
    meant. Do not "tidy" that fallback away (test P5).
  · **Punch State Required is ON with a 10s timeout** (the firmware's maximum). A refused punch
    leaves **NO ROW ANYWHERE** — the only symptom is a worker whose day has no دخول. There is
    no admin alert for that yet; build one before trusting the data.

- **⚠️ THE 5-MINUTE COOLDOWN READS `device_ts`, NEVER `punched_at` (2026-09-06).** It describes
  a FINGER on a SENSOR, and only the device's own clock can see that. Since 2026-08-30
  `punched_at` is the ARRIVAL instant, so a buffered replay gives an entire batch one identical
  timestamp: on 2026-09-01 the K40 came back from an outage, uploaded **21 punches all stamped
  20:39**, and this rule destroyed **12 of them** — every worker's day collapsed to its first
  punch, their real خروج was thrown away as a "duplicate", and seven records had to be repaired
  with hand-written SQL. It also compares `raw_status`, so two DIFFERENT deliberate keys six
  seconds apart both count while a repeat of the same key does not (test P6).

- **⚠️ `overridden_at` IS THE ADMIN'S RULING; `status = 'overridden'` IS A FREEZE. TWO THINGS
  (2026-09-06).** They shared one flag until now, and «إلغاء مبلغ التأخير» — a pure money
  waiver — set it, freezing the whole day against the device: on 2026-09-04 محمد عماد's 18:21,
  18:32 and 23:02 were all discarded as «ما ينلمس» and his checkout was fabricated at 00:00 by
  `closeStaleOpenDay`. `overrideRecord` now takes `freeze_day` (**default TRUE**, so every
  pre-existing caller is unchanged) and the button sends `false`. `applyPunch`'s rule 3 reads
  `overridden_at`, not `status`, so an earlier punch can move a check-in back without
  re-charging a تأخير a human cancelled. Tests F1–F2.

- **⚠️ A خروج AFTER MIDNIGHT CLOSES YESTERDAY — TWO BOUNDS, BOTH GUESSES (2026-09-06).** The
  shop shuts at 22:00 and people punch out at 23:48 / 00:14 / 00:17, and a 10:00→22:00 shift
  does not cross midnight, so `resolveStamp` alone filed every one of those under the NEXT date:
  محمد عماد's 09-02 خروج at 00:17 became his 09-03 check-in and 09-02 was auto-closed at a
  fabricated 22:00; محمد عادل's record says he "arrived" 09-06 at 05:12.
  `previousDayDeparture` now carries such a punch back, bounded by
  **`LATE_DEPARTURE_WINDOW_MINUTES` (6h after the shift end)** and
  **`LATE_DEPARTURE_CUTOFF_MINUTES` (nothing from 08:00 local counts as a departure)**. The
  cutoff is what stops a night-shift worker's AFTERNOON ARRIVAL being read as yesterday's
  departure — do not remove it. An explicit ▼ skips the cutoff (the worker said what it is) but
  not the window. Tests M1–M3.

- **⚠️ THE +24h WRAP IS GATED ON `belongs_to_previous_day` (`schedule.stampMinutes`, 2026-09-06).**
  A midnight-crossing shift has two ways for a stamp to read earlier than its start and they
  mean opposite things: 00:10 inside the after-midnight window is genuinely late (add the day),
  while 10:53 after that window closed is someone arriving ELEVEN HOURS EARLY for tonight. The
  old rule wrapped both, so مضر محمد was recorded **1410 · 845 · 994 · 993 · 742** minutes late
  on five consecutive days — every one an early arrival. `shiftIsOver` in `attendanceDevice.js`
  MUST keep calling `stampMinutes` rather than re-deriving it; a second copy is how this
  happened. Tests N1–N2.
  · ⚠️ **مضر محمد's stored hours are still 22:16 → 10:15 and his rate is 0** — the owner is
    asking the client. Until that row is right his numbers stay wrong, and it is DATA, not code.

- **⚠️ A PER-STAFF BREAK ALLOWANCE CANNOT BE SET WITHOUT PINNING THAT PERSON'S WHOLE WEEK, AND
  THERE IS NO UI TO CANCEL A `returned` BREAK (both found 2026-09-07).** Two separate traps that
  meet whenever someone is asked to «reset the break balance»:
  · `break_monthly_minutes` lives on `staff_attendance_user_settings`, and the moment a row
    exists there `loadEffectiveSettings` sets `is_user_override = true` — after which
    `staffSchedule.shiftForDate` uses that row's SINGLE `start_time`/`end_time` **on every day
    of the week, الجمعة included**. The shop week is 10:00–22:00 السبت–الخميس but
    **15:00–00:00 الجمعة**, so creating a row purely to hold an allowance re-breaks the exact
    Friday-lateness bug migration 093 exists to fix. Only **برزان** (12:00–22:00) and **محمد
    هيثم** (15:00–22:00) have such a row today, and both are deliberate personal shifts.
  · `attendanceBreakController.cancelBreak` only accepts `state = 'requested'` — a worker
    withdrawing a request they never started. **Nothing in the app can cancel a `returned`
    break**, so forgiving one is SQL on the box (that is how علي اديب's 640 went, and how
    2026-09-07's whole-month reset went). Check `deduction_transaction_id` before and
    soft-delete any live `staff_salary_transactions` row yourself — `recomputeMonth` reads
    only `state = 'returned'`, so once a row is cancelled it stops cleaning up after it.
  · **September 2026 was reset this way on 2026-09-07** (owner: fresh 5h for everyone): 10
    `returned` rows → `cancelled`, every staff member back to 0 used / 300 remaining, **zero
    IQD moved** (all ten already had `deduction_transaction_id = NULL`). Backup first at
    `/root/loloshop-pre-breakreset-2026-09-07.dump`. برزان's **August** 3,000 IQD deduction was
    deliberately left alone.

- **⚠️ THE BREAK ALLOWANCE IS 300 MINUTES (5h), CHANGED FROM 600 ON 2026-09-06**, and it is read
  LIVE by `recomputeMonth` — so lowering it RE-CHARGES past breaks the next time anything
  recomputes that worker's month. That is not hypothetical: علي اديب's phantom 640-minute break
  had to be cancelled BEFORE he took his next break, or his 40,000 IQD deduction would have
  recomputed to **~370,000**. Anyone changing this number again must sweep the month's existing
  breaks first.


- **⚠️ «صورة الشال» / «صورة القبعة» ARE PRODUCT PICKERS, NOT EMBROIDERY — migration 096, and the
  flag has NO admin UI.** `priceSelections` used to route an order to التصميم → التطريز from ANY
  option group carrying text or a photo, and those two store the student's *choice of product* as
  `customer_text`. 468 شال امريكي went that way and **not one carried a «تطريز» line**; they then
  sat at التطريز showing ZERO zones, because `ZONE_DEFS` correctly says the American shawl is not
  embroidery. Two rules contradicting each other, pieces falling in the gap, from 2026-06-29 until
  2026-08-31. `option_groups.is_embroidery` is **nullable and NULL means YES** — that is what lets
  the seed fill NULLs only, so `db/schema.sql` (re-applied on every deploy) can never revert an
  admin's later edit. A new picker-shaped group is the admin's to mark:
  «صورة منتج فقط — ما تروح للتصميم/التطريز» is on the group editor at `/admin/products` and
  writes **FALSE or NULL, never TRUE** — a stray TRUE behaves the same but destroys the
  column's meaning («the admin has decided about this group»). «اللون» / «لون التطريز» / «ردن الروب» were left
  TRUE on purpose: a sash with a colour really is embroidered.

- **⚠️ THE CALLIGRAPHY WORKBENCH IS NOT A STATION QUEUE, AND `advanceBlockReason` IS THE ONLY
  THING STANDING IN THE GAP (2026-08-31).** `getQueue` filters `wholesaler_approval='approved'`
  and `returned_to_customer=FALSE`; `zoneBuckets`/`sendOrder` filter neither. Before the gate,
  «تحويل للتطريز» pushed unapproved rep orders into التطريز where EVERY screen hides them — that
  is the «140 at التصميم, 137 at التطريز» report, and three real orders were lost that way. The
  gate lives on the TRANSITION (`advance`, `advanceBulk`, `sendOrder`), never on a list: hiding
  alone still accepts a hand-posted id. It **refuses movement and never approves** — «بانتظار
  موافقة الممثل» is not a queue to drain. Do not "simplify" it into a WHERE clause on the pool.

- **⚠️ `viewerStages` READS `QUEUE_STAGES` AND MUST NOT GO BACK TO DERIVING FROM `STAGE_AUTHZ`
  (2026-08-31).** The owner opened every non-design edge to every line staff type, so the authz
  map now says a presser may move an order out of التطريز — true, and NOT «التطريز is the
  presser's station». Deriving «mine» from it makes «مرحلتي» mean «الكل» for everyone and
  re-opens bug 2. `QUEUE_STAGES` = my job; `LINE_VIEW_STAGES` = what I may look at and move. They
  look redundant, which is exactly why a future tidy-up will want to merge them.
  · `test/viewerStages.test.js` is the guard that catches it, and `test/lineWideAccess.test.js`
    pins the other half (التصميم closed, cancel still manager/admin, edges back INTO design
    restricted).
  · A DB-touching test that leaves a fixture sitting in a live stage **breaks
    `adminNumbers.test.js`** — it compares two live COUNT queries and a moving row straddles them
    (measured: off by exactly one). Retire such a fixture inside its own test, not in cleanup.

- **⚠️ `scripts/deploy.sh` DOES `git pull` BEFORE THE BUILD, SO A FAILED BUILD LEAVES `git log` ON
  THE BOX LYING.** CI run `33275028760` (2026-08-29) died on
  `ENOTEMPTY … rmdir '.next/server/app/index.segments/…'` and prod served the `162cfab` frontend
  for two days while the box's git said `7a7dffe`. The `[PM2][ERROR] File ecosystem.config.js not
  found` in that log is a CONSEQUENCE — the script died inside `cd frontend && … && cd ..`, so PM2
  ran from `frontend/`; the file exists at the repo root. **`rm -rf .next` before `npm run build` is now
  in the script (2026-08-31).** Never read the box's `git log` as proof that a deploy landed —
  check the CI run and PM2 uptime.

- **⚠️ A DAY IS READ FROM THE SEQUENCE OF PUNCHES, AND THE CLOCK — NOT THE COUNT — DECIDES
  WHERE IT ENDS (owner rule, 2026-08-30).** بصمة ١ دخول · ٢ خروج مؤقت · ٣ عودة · ٤ خروج, and
  a punch **at or after the shift's own `end_time`** closes the day while anything earlier
  opens or closes a break. Multiple trips out are allowed; every pair is its own break.
  · **⚠️ A DEVICE BREAK IS BORN `approval = 'approved'` AND THAT IS A MONEY DECISION.**
    `computeCharge` gives an UNAPPROVED break **zero** free minutes — every minute deducted —
    so creating these as `pending` would silently bill every worker for every break the day
    the shop stopped using the phone's request flow. There is no إذن to ask for at a sensor.
    `ffcb0ce` removes الإذن from the money rule outright; this line keeps the two consistent
    until it merges. The allowance (`break_monthly_minutes`, **600** on prod) still applies.
  · **⚠️ THE ACCEPTED FLAW, chosen by the owner over the alternatives:** someone who goes home
    BEFORE the shift ends opens a break instead of closing their day. It is not swallowed —
    the break stays `out`, crosses `OPEN_BREAK_ALERT_MINUTES` (4h) and surfaces to the admin,
    who fixes it with `PATCH /admin/attendance/records/:id/override`. Do not "fix" it by
    guessing at intent.
  · **⚠️ ON A MIDNIGHT-CROSSING SHIFT NO PUNCH CAN EVER CLOSE THE DAY**, and مضر محمد is on
    one (22:16 → 10:15). `resolveStamp` files a stamp under the previous day only while it is
    STRICTLY BEFORE that end, so the closing instant is already the next shift's دخول. That is
    what `closeStaleOpenDay` exists for: the **next** day's first punch closes the previous
    open day at ITS OWN scheduled end and auto-closes any break still `out` inside it
    (`auto_closed = true`, so an admin can tell it from a real عودة). It never touches an
    `overridden` row. Pinned by test 6d — deleting it leaves those workers' days open forever.
  · **⚠️ A PER-WORKER 5-MINUTE COOLDOWN** (`PUNCH_COOLDOWN_MINUTES`) drops a repeat punch from
    the same person: a finger resting on the sensor reads twice, and under this rule a stray
    read would open a break nobody took. **Per worker, never per device** — two people at
    10:15 and 10:16 is the morning queue and both must count. It is measured from the last
    **accepted** punch, not the last rejected one, or someone tapping every four minutes locks
    themselves out all day. Tests C1/C2.

- **⚠️ THE SERVER CLOCK STAMPS A PUNCH, AND THAT REVERSED `c494dc9` ON PURPOSE (2026-08-30).**
  `punched_at` is the instant the punch REACHED the API; `device_ts` keeps the K40's own
  reading. The owner ordered it after the device's wall clock was found wrong on site — a
  wrong clock mis-marks every تأخير and nothing on any screen reveals it. **The cost is not
  hypothetical:** punches buffered through an internet outage all arrive in one batch and all
  get that batch's arrival time, so a worker who came at 9:00 and one who came at 10:30 land
  on the same minute. The 2026-08-30 backlog would have collapsed onto 20:55 under this rule
  instead of replaying across the day. After any outage the repair is
  `PATCH /admin/attendance/records/:id/override`, reading `device_ts` as the evidence.
  · **`device_ts` is still the dedupe key** (`punch_raw_dedupe_ux`), which is the only reason
    this change was safe — a re-sent batch is still recognised as the same punches. Never
    move that index onto `punched_at`.
  · The contract is asserted in `test/attendanceDevice.test.js` test 1 and in
    `test/iclockRoute.test.js`. **Nine tests used to assert the opposite**; if anyone flips it
    back, flip this landmine and `ingestPunches`' header with it.
  · Shift-math tests use the file's `replay()` helper, not `ingest()`, because ingest now
    overwrites any time you hand it. That is not a shortcut — `assignUnmapped` replays stored
    punches the same way.

- **⚠️ THE PHONE CAN NO LONGER PUNCH, BUT الخروج المؤقت IS STILL A PHONE ACTION (2026-08-30).**
  `check-in`/`check-out` are gone from `routes/staff.js` AND `routes/payroll.js` — there were
  two doors onto the same controller, and removing one would have left the other working with
  nothing on screen to explain it. `attendanceController.checkIn`/`checkOut` are deliberately
  KEPT and unrouted (breaks and tests call them); re-exposing them is a route line, so do not
  delete the controller half as dead code. ✅ **2026-09-06: THE DEVICE HAS BREAK KEYS NOW** —
  ← «أطلع مؤقت» and → «رجعت», read from `raw_status` (4 and 5 — see the PUNCH_STATE
  landmine). Proven on prod with a real finger: punch 187, PIN 11, 17:37:03, status 4 → an
  open `staff_attendance_breaks` row. This line used to say breaks were phone-only pending
  `ffcb0ce`; they are not any more. The phone flow still works and is the fallback for a
  worker who forgets the key. If the device dies, only an admin can fix a day
  (`PATCH /admin/attendance/records/:id/override`); there is no worker-facing fallback, by
  design.

- **⚠️ ONLY THREE PATH PREFIXES REACH EXPRESS. THE PROXY IS NOT IN THIS REPO, AND A NEW
  NON-`/api` ROUTE IS INVISIBLE UNTIL SOMEONE EDITS IT** — `/opt/revoart/supabase/volumes/proxy/caddy/Caddyfile`
  on the box, mounted into the `supabase-caddy` container. The LoloShop block forwards
  `/uploads/*`, `/api/*` and (since 2026-08-30) `/iclock/*` to `172.18.0.1:4000`; **everything
  else goes to Next.js on :3000**. So a backend route that cannot live under `/api` — the K40's
  paths are fixed in firmware — mounts fine in `server.js`, passes its tests, deploys, and then
  answers **404 from the frontend**. The failure is silent from every angle a developer checks:
  nothing in the API log, because the request never reaches Express. That is exactly how the
  fingerprint device sat dead from 2026-08-29 to 2026-08-30 while five workers used it; it had
  been "proven" over a temporary tunnel that bypassed the proxy entirely.
  · **The `http://lolo-shop96.com` block is the shop's one cleartext door and exists only for
    the K40**, which has no TLS stack. ⚠️ **Declaring `http://` for a host REPLACES Caddy's
    automatic http→https redirect**, so that block re-creates it by hand — with **308, not
    `permanent`/301**, because only 308 preserves a POST's method and body. Delete the second
    `handle` and every plain-HTTP visitor gets a 404 instead of being upgraded to TLS.
    Nothing carrying a session, a token or a price may ever be added to the cleartext handle.
  · ⚠️ **Reload it with the startup shell, never a bare `caddy reload`:**
    `docker exec supabase-caddy sh -c 'PROXY_AUTH_PASSWORD=$(caddy hash-password --plaintext "$PROXY_AUTH_PASSWORD") && caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'`.
    The container hashes that password at boot; a plain reload re-adapts the file with the
    plaintext still in the container env and breaks Studio's basic_auth on `api.revo-art.com`.
  · That one file fronts **three production sites** — LoloShop, RevoArt and Grand-Layan. Always
    `caddy validate` a candidate copy first, and re-check all three plus `/api/health` and both
    `/.well-known/assetlinks.json` after (a redirect there silently kills Android deep links).

- **⚠️ THE iOS UPDATE MESSAGE IS A WALL NOW (`components/AppUpdateGate.tsx`, 2026-08-29), so
  `MIN_IOS_VERSION` IS A RELEASE EVENT AND NOT AN EDIT.** It blocks the whole app — students,
  reps, staff and the admin alike — on any iOS shell older than the constant. Point it at a
  version that is approved but still sitting behind «Manually release this version» and the shop
  is shut for every iPhone at once, with no way back that does not need a deploy. Three
  conditions must ALL hold before anything is blocked (iOS shell · a parseable version · genuinely
  older); every unknown resolves to "let them through", and that asymmetry is the safety. Android
  is deliberately not gated. The old dismissible banner's reasoning («it asks, it does not
  block») is preserved in the new file's header — it was overruled by the owner, not forgotten.

- **⚠️ THE PERMISSION CARD'S ARABIC COPY IS A LEGAL ARTEFACT, NOT UI TEXT**
  (`components/NotificationPermissionPrompt.tsx`). Apple 4.5.4 permits promotional push only
  behind consent language shown in the app's own UI; the OS sheet carries none and never will,
  so that paragraph — the one naming العروض والخصومات beside the order updates — IS the opt-in.
  Trim it to just order updates and every consent collected afterwards is retroactively
  unfounded. Two more rules around it: it is the **only** caller of `requestPermissions()` in
  the app (iOS grants one sheet per install; a second caller spends it silently), and both
  opt-out paths must call `setMarketingConsent(false)`, or the next launch re-asserts the cached
  consent and quietly undoes the opt-out.

- **⚠️ THE TWO MARKETING-CONSENT COLUMNS ARE OPPOSITE SUBJECTS AND MUST NEVER BE MERGED**
  (migration 095). `users.notification_prefs.marketing` (089) belongs to a PERSON and has to
  follow them onto their next phone, so it cannot live on a device row;
  `device_tokens.marketing_opt_in` (095) belongs to a HANDSET with nobody behind it, so it has
  no user row to live on. `lib/pushBroadcast.js` applies exactly one per recipient — never both,
  never neither — split by `user_id IS NULL`. They look like duplicates, which is why a future
  tidy-up will want to fold them together. Same shape of trap as the two answer guards.
  · `device_tokens.user_id` IS NULLABLE ON PURPOSE. Restoring `NOT NULL` throws away every
    token from a phone that granted permission before it had an account — the thing an iOS
    install can only grant once.
  · The device endpoints sit **above** `router.use(authRequired)` in `routes/notifications.js`
    on `optionalAuth`. Moving them below re-breaks anonymous push with a 401 and no other sign.
  · `device_notifications` (095) is drained by its OWN pass, `pushOutbox.drainDevicesOnce()`.
    Do not fold it into the user pass: that one fans one notification out to all of a person's
    handsets and calls it sent if any took it, while here the row IS the handset.
  · A registration may only ever RAISE consent. An omitted flag is not a withdrawal.

- **⚠️ THE STAFF SCHEDULE LIVES IN ONE FILE AND MUST STAY THERE — `lib/staffSchedule.js`
  (migration 093, 2026-08-27).** Before it, `checkIn` computed lateness against ONE global start
  time on all seven days while the shop opens 3 م الجمعة, so every Friday بصمة was recorded ~6
  hours late — for months, on a path nothing tested. A second copy of the resolution rule is
  exactly how that happens again. Five things not to "tidy":
  · **`weekday` is POSTGRES `EXTRACT(DOW)` numbering** — 0 = الأحد … 6 = السبت, **الجمعة is 5**.
    JS `getUTCDay()` agrees; nothing else does.
  · **The 7-row seed's `ON CONFLICT DO NOTHING` is load-bearing**, not tidiness. It is repeated
    in `db/schema.sql`, which `scripts/deploy.sh` applies on EVERY deploy — remove the guard and
    each deploy silently reverts the owner's edited hours. Same trap as 077's and 080's backfill.
  · **الجمعة ends at EXACTLY 00:00, so it has no after-midnight window, and that is correct** —
    a 00:10 stamp is a new السبت shift. `resolveStamp`'s midnight rule only fires while the
    previous shift is still running; it starts mattering if an admin sets الجمعة to end at 01:00.
    `scheduledMinutes` (adds 24h when `end <= start`) and `checkOut` (finds the open record by
    `check_out_at IS NULL`, never by date) were already correct and were **not** changed.
  · **`late_minutes` is frozen onto the record at check-in.** Editing the schedule or deleting a
    holiday never rewrites history — deliberate, and `/staff/me` says so to the worker.
  · The week saves **whole**; `updateSchedule` refuses anything but seven days on purpose.

- **⚠️ LATENESS AND SALARY ARE TWO LEDGERS — never merge them.** `/payroll/me/summary` returns
  `late_amount_shown` beside `salary.balance` and they must stay apart: lateness is never posted
  to `staff_salary_transactions`, so folding it into the balance shows a worker a debt the shop
  has not charged. Pinned by `test/payrollSummary.test.js`, and `/staff/me` states it in words.

- **⚠️ THE WORKSHOP OPERATION LIST IS CODE, NOT A TABLE.** `workshop_piece_rates` stores an
  amount per (operation, product, audience) but never the vocabulary. Adding a job means
  `OPERATIONS` + `PRODUCT_OPS` + `OP_LABEL_AR` in `workshopController.js`, the
  `WorkshopOperation` union in `frontend/lib/workshop.ts`, **and** the rate seed in
  `db/schema.sql` (the file `npm run migrate` applies) as well as a numbered migration. Miss the
  seed and the job appears on screen paying nothing; miss `PRODUCT_OPS` and `upsertRate` 400s on
  a pair the rates screen just offered. مسطرة (migration 091) is the worked example.

- **⚠️ `option_groups.price_role_restriction` IS ENFORCED IN TWO PLACES ON PURPOSE** (migration
  092). `catalogController` hides a restricted group from the configurator; `orderController`
  refuses it on the order path. Hiding alone still accepts a hand-posted `group_id`. Both filter
  in the QUERY rather than rejecting afterwards, so a restricted group is invisible to the
  `required` check too — otherwise a retail-only *required* group blocks every rep-linked
  student's checkout. **Privileged callers see every group**, because the admin product editor
  reads the same `/catalog/products/:id/full`. And the mechanism itself: a rep-linked student's
  price role is **`'wholesaler'`** (`priceRoleForUser`), so `'retail'` here means «الطلاب
  العاديين فقط» — that is not incidental. Covered by `test/optionGroupAudience.test.js`.

- ✅ **CLOSED 2026-08-29 — iOS push delivers. The landmine that stood here for 13 days named
  the wrong suspects, and its list of "ruled out already" was right about every one of them.**
  The answer was in neither the entitlement, the plugin registration, the APNs key, the platform
  detection nor the provisioning profile: **Capacitor's iOS template ships no
  `didRegisterForRemoteNotificationsWithDeviceToken`**, so AppDelegate received the token from
  iOS and dropped it on the floor. `register()` resolved, and the plugin fired NEITHER
  `registration` NOR `registrationError` — which is exactly why `push_register_errors` was empty
  and why every phone looked healthy from every angle. Fixed by `cb91f8d`, shipped as **1.0.5**,
  and `b8b0ba0` re-pointed the update banner at it (it had been pinned to 1.0.4 — a version every
  iPhone in the field already had, so it rendered to nobody).
  **The lesson worth keeping: an empty error table is evidence of a DROPPED token, not of a
  refused permission.** Two days of theorising went into a signing story that a one-line
  AppDelegate gap explains completely.

- **⛔ «بانتظار موافقة الممثل» IS NOT A QUEUE TO DRAIN — DO NOT TOUCH IT. Owner ruling 2026-08-14.**
  The ~471 rep orders parked in this state are sitting on **unresolved disputes between students and
  their ممثل**. The pending state is deliberate: it keeps the shop out of an argument it is not
  party to. **Never bulk-approve, auto-approve, expire, or "tidy" these rows**, and never pitch it
  as a quick win because ~11.7M IQD looks stranded — that money is *withheld*, not stuck. An admin
  bulk-approve would take a side in every dispute at once and erase the record that one existed.
  The damage is social, so **no test, migration or revert will catch or undo it**. Approvals belong
  to the ممثل, individually, after they settle with their student. Counting and *displaying* the
  backlog is fine and is exactly what bug 9's «قابل للعمل» / «بانتظار موافقة الممثل» split does.
  ⚠️ An earlier version of `docs/superpowers/specs/2026-08-13-eleven-bugs-parallel-tracks.md` called
  this "the highest-value action available" and named the approve endpoint. That was wrong and has
  been rewritten. If you find that advice anywhere else, it is stale — delete it, do not follow it.

- ✅ **DONE 2026-08-14 (c) on `fix/ai-assistant-money` — this landmine is defused, not deleted.**
  `main` is merged into the branch, `revenue_summary`/`top_reps` are rewritten onto `settledMoney`,
  and `test/assistantMoneyAgreement.test.js` reads the assistant AND the dashboard and compares
  them, so they cannot drift apart again. Merge **that** branch, not raw `ai-assistant` — raw
  `ai-assistant` still carries the defect described below. The description stays because it is the
  reason the fix exists:
  **⚠️ MERGING `ai-assistant` MUST UPDATE «لولو»'s MONEY DEFINITION — or it will quote a
  different profit than the dashboard.** Track A (`fix/admin-numbers`, 2026-08-13) changed what
  «الربح» *means*: the admin dashboard no longer reports `SUM(orders.profit)`, because on a rep's
  order that is **the rep's margin**, not the shop's. It now reports **دخل المحل** = حصة الإدارة
  (rep rows) + price (retail rows), with the reps' margin shown separately as theirs. The whole
  vocabulary lives in `backend/lib/counts.js` (`shopIncomeExpr` · `repMarginExpr` · `settledMoney`).
  `ai-assistant`'s `lib/adminMetrics.js` still answers `revenue_summary` / `top_reps` with the OLD
  `SUM(o.price)/SUM(o.cost)/SUM(o.profit)` triple under the words مبيعات/تكاليف/أرباح — which is
  exactly the failure `lib/counts.js` warns about in its own header. **Rewrite those metrics onto
  `settledMoney` in the same commit that merges the branch.**
  · Mechanical part of that merge is already handled: Track A moved `billableOrderSql` from
  `adminController` into `lib/counts.js` **byte-identically** to the way `ai-assistant` moved it,
  so that hunk auto-resolves. The conflict left is `adminController.analytics`/`accounting`, and
  it is a real one — resolve toward Track A's shape (`money`, not `totals`).
- ✅ **FIXED 2026-08-14 (c) on `fix/schema-money-drift` (unmerged) — the FILE was corrected to
  describe production, never the reverse.** Verified by building the corrected DDL as a throwaway
  table inside a rolled-back transaction: the fresh shape matches prod column for column. The
  warning below stays because it is still true of `main`:
  **⚠️ `db/schema.sql` DISAGREES WITH THE LIVE `orders` TABLE about money columns.** The file says
  `cost BIGINT NOT NULL DEFAULT 0` and `profit GENERATED ALWAYS AS (price - cost)`; the real table
  (measured 2026-08-13) has `cost` **nullable, no default** and `profit GENERATED ALWAYS AS
  (price - COALESCE(cost, 0))`. Under the file's version every retail row — all of which have a
  NULL cost, because no production cost has ever been entered — would compute `profit = NULL` and
  drop out of every SUM. `npm run migrate` applies `schema.sql` with `CREATE TABLE IF NOT EXISTS`,
  so it does not currently rewrite the column; **do not "fix" the drift by making the live table
  match the file.** Owned by Track B (`db/schema.sql`), so Track A left it alone.
- **⚠️ The calligraphy plate writes `order_items.plate_image_url`, NEVER `customer_image_url`**
  (migration 080, on `fix/calligraphy-photo-loss`). The two columns are the generator's output and
  the student's own upload, and they shared one name until 2026-08-13 — so every generate / reroll
  / compose deleted the photo, 459 prod lines across 628 link events, 27 of them carrying text
  that pointed AT the image being deleted. Anything that attaches student media belongs in
  `customer_image_url`; anything the generator produces belongs in `plate_image_url`. A reader
  that wants «the artwork to stitch» takes `COALESCE(plate_image_url, customer_image_url)`.
  ⚠️ **080's backfill is repeated in `db/schema.sql` on purpose**, exactly like 077's — that is
  the file `npm run migrate` applies to a database that already holds the damaged rows. Do not
  tidy it out.
- **⚠️ `pg_dump` AS THE APP DB USER NOW FAILS ON PROD.** Hit while taking the pre-deploy backup
  2026-08-21: `permission denied for table _backfill_sash_carrier_20260821`. That scratch table
  is left over from the 2026-08-21 rep-sash-carrier backfill and is owned by a different role,
  and `pg_dump` takes an ACCESS SHARE lock on **every** table, so one unreadable table fails the
  whole dump — including the shop data you actually wanted. **Dump as the superuser instead:**
  `sudo -u postgres pg_dump -d loloshop -Fc -f /tmp/x.dump` (write to `/tmp`, then `mv` — the
  `postgres` user cannot write to `/root`). Dropping the leftover backfill table would also fix
  it, but check with the owner first: it is the rollback evidence for that backfill.
- **⛔ «ONE STUDENT PER خانة» (D2) IS RETIRED — EVERY SECTION IS COMMUNAL (migration 108,
  owner 2026-09-06).** روب · وشاح · قبعة · شال are all `mode = 'shared'`, **10 خانة each, 30
  per خانة**. `placePiece`'s `ERR_SLOT_TAKEN` («الخانة مشغولة بطالب آخر») can no longer fire
  for anything — that is the owner's «خليهم بس يحطون القطع», not an oversight. This entry
  replaces the 085 one that said the rule had become PER SECTION; it is now per section in
  name only. Four things that must survive any tidy-up:
  · **A communal bin's `student_id` is NULL and must stay NULL.** «وين روب فلان؟» is answered
    by searching each PLACED PIECE's student name (`ShelfMap.tsx`), never the bin's owner —
    an owner on a 30-piece bin claims one student holds all thirty. 108 clears every open bin.
  · **`max_per_slot` is a FLAG, not a cap.** `placePiece` never refuses on count (D4); the
    number only decides when the screen says «فوق الحد».
  · ⚠️ **SECTION RANGES ARE DERIVED, NEVER STORED** (`loadSections` walks `slot_count` in
    `sort_order`), so قبعة growing 6 → 10 slid شال from **C07 to C11**. An open bin left behind
    reads as a قبعة bin — its `section_id` says شال while its `slot_index` sits in قبعة's range
    — and `placePiece` then refuses to add to it with `ERR_WRONG_SECTION`, with nothing on any
    screen explaining why. 108 carries every open bin to the same POSITION in its new section,
    walking sections in DESCENDING `sort_order` so a rising section never lands on a slot its
    lower sibling has not vacated (`shelf_slot_one_open` is a partial unique index; a transient
    collision aborts the deploy). The dev DB has no C bins, so `shelf.test.js` manufactures the
    prod shape to cover it — that test is the only thing exercising this path.
  · **The `exclusive` branch is still live code with no section pointing at it.** One UPDATE
    brings it back, so `shelf.test.js` keeps covering it with hand-built section objects. Do
    not delete it as dead unless the branch in `lib/shelf.js` goes too.
  The measurements behind the earlier half-step (085, sash only) are in that migration's
  header: one-student-per-خانة capped the sash shelf at 15 students while 47 sashes waited.

- **⚠️ «تنزيل إلى مجلد…» ON THE CALLIGRAPHY WORKBENCH SAVES WHAT THE GRID SHOWS, AND THE GRID
  IS FED FROM TWO PLACES (fixed 2026-09-06).** `getRecentPlates(60)` returns the newest done
  plates **shop-wide** — it exists so the page survives a refresh — and they land in the same
  `plates` array as the current job's rows. The folder download wrote every visible done plate,
  so a designer who generated 8 names for one ممثل got those 8 plus up to 60 other students'.
  Fixed by scoping the GRID (chips «هذه الدفعة» / «كل الصور», default the batch), which is why
  `toPlate` now exposes **`job_id`** — the only handle the client has on «my batch». Delete
  that field and the mixing comes back silently: it is optional on `CalPlate`, so `tsc` says
  nothing. `test/calligraphyBatchScope.test.js` is the guard.
  · ⚠️ **THE SHEETS GENUINELY CARRY OTHER REPS' STUDENTS AND THAT IS CORRECT.** The cross-job
    top-up fills a half-empty sheet with pending plates from other jobs, because a sheet costs
    the same $0.10 whether it holds 1 name or 10 (the 2026-08-18 cost audit). The CROPPED
    plates in a job ZIP are only that job's; the page behind them is shared. Said out loud in
    Arabic under «الأوراق الأصلية» — do not "fix" the top-up to make the sheet look tidy.

- **⚠️ TWO SESSIONS KEEP CLAIMING THE SAME MIGRATION NUMBER — CHECK `db/migrations` AND THE
  WORKING TREE, NOT JUST GIT.** 105 was taken twice (`cb76c14` renumbered التجميع 105 → 106),
  and on 2026-09-06 **106 was taken twice**: `106_assembly_stage.sql` was committed while an
  earlier session the same day had an uncommitted `106_note_group_text_optional.sql` sitting in
  the tree. It is now **107**, renumbered while still unapplied to prod — the only moment
  renaming a migration is safe, since an applied one matches no history under a new name. The
  shelf work is **108**. An untracked migration does not show up in `git log`, so
  `ls db/migrations | tail` is the check that actually works.

- **⚠️ THE TWO ANSWER GUARDS ARE OPPOSITE AND MUST NEVER BE MERGED.** `lib/answerGuard.js`
  (storefront) rejects any IQD figure not in the price book; `lib/adminAnswerGuard.js` (console)
  rejects any number NOT in the facts we computed. Point the storefront guard at `/admin` and
  every correct money answer trips; point the admin guard at the storefront and any price
  passes. They look like duplicates — same shape, same `inspect(answer, …)` signature — which is
  exactly why a future tidy-up will want to fold them together. Same for the surfaces' budgets:
  `evaluateCaps` splits public spend from `adminUsdPerDay` so the two cannot switch each other
  off, and **a caller that omits `surface` keeps the old whole-shop behaviour on purpose** —
  do not "clean up" that branch, every pre-existing caller and test depends on it.
- **⚠️ `AI_CHAT_SESSION_MINTS_PER_HOUR` IS THE ONE ASSISTANT LIMIT CGNAT CAN BREAK — do not
  "tighten" it.** It bounds identity *harvesting* only; the per-IP ask limiter already caps one
  address at 100 requests/15min however many identities it holds, so rotation buys an attacker
  nothing. But a rep dropping a WhatsApp link means ~100 students opening the site within an hour
  behind one carrier NAT, each browser minting exactly once. It was set to 30/hour and **the
  project's own harness tripped it immediately**; it is 300/hour now. Same trap as `joinLimit`.
- **⚠️ Migration 079 must be applied with the assistant code.** It adds `ai_chat_messages.ip_hash`
  and `reserve()`/`logCached()` write it, so on a database without the column **every assistant
  message 500s**. It is in `db/schema.sql` too, so the deploy's `npm run migrate` covers it —
  the ordering rule is the same one 078 already has.
- **The assistant's `.env` needs three new values in prod:** `AI_CHAT_DAILY_USD_MAX=3.0`,
  `AI_CHAT_DAILY_USD_WARN=1.0`, `AI_CHAT_ANON_DAILY_USD_MAX=1.2`, plus `SHOP_WHATSAPP` (digits
  only, `9647723078729`). Without `SHOP_WHATSAPP` the escalation silently falls back to
  Instagram — correct, but not what the owner asked for. Defaults in code already match, so a
  missing var degrades safely rather than breaking.

- **⚠️ `notifications.push_state` DEFAULTS TO `'pending'` — the backfill is not optional.**
  Migration 077 retires every pre-existing row to `'skipped'`, and the same `UPDATE` is repeated
  in `db/schema.sql` **on purpose**, because that is the file `npm run migrate` applies to a
  production database that already holds every notification the shop has ever written. Delete
  either one and the next drain pushes years of history to every phone at once. The drain's
  15-minute freshness window is the second guard; neither is redundant. Do not "tidy" that
  `UPDATE` out of `schema.sql`.
- **⚠️ `POST_NOTIFICATIONS` and `google-services.json` are BOTH compiled into the AAB.** The
  plugin does not declare the permission (it is only a Capacitor `@Permission` alias — its own
  manifest has just the messaging service), and Android denies an undeclared runtime permission
  **without a dialog**. `npx cap sync android` before every build, or the push plugin is absent
  from the generated gradle files entirely. Getting any of the three wrong costs a whole extra
  store release, and all three fail silently.
- **`joinLimit` is 10 signups/hour/IP and Iraqi carriers CGNAT.** A cohort of 100+ shares one
  egress address, so a referral wave can hit it and every student after the tenth sees an error
  with no way to tell it apart from a broken link. Deliberately **not** changed 2026-08-08: it is
  the accepted bound on approval-queue spam recorded 2026-08-07, and loosening it is an owner
  call. The two read limiters on the same router were split and raised (`directoryLimit` 300,
  `lookupLimit` 200 per 15 min) because their enumeration rationale was already spent.
- **⚠️ Do NOT set `staff_attendance_settings.verification_mode` to `location`/`both`** —
  `shop_latitude`/`shop_longitude` are NULL, so every بصمة would 403 for every user on every
  platform. The Android permission and the iOS usage string now exist, so the *only* thing left
  is the order: binary → phones updated → coordinates at `/admin/attendance` → mode last.
- ~~**`www.lolo-shop96.com` verification path is unproven**~~ — **CLEARED 2026-08-09.** Measured
  from outside: **both** `lolo-shop96.com` and `www.lolo-shop96.com` serve
  `/.well-known/assetlinks.json` at **HTTP 200, `application/json`, `num_redirects=0`**, so the
  all-or-nothing rule on Android ≤11 is satisfied and the four `www` `<data>` lines can stay.
  Re-check with `curl -sI` if DNS or the cert ever changes — Digital Asset Links does not follow
  redirects, so a future 301 on `www` would silently break `/join/` for the apex too.
- **⚠️ Do NOT add `turbopack: { root }` to `frontend/next.config.ts`.** Tried and reverted
  2026-08-04 — it silences the workspace-root warning and builds fine, but **breaks `next dev`**
  (`/` 500s with «Could not find the module … app/error.tsx in the React Client Manifest»). The
  warning is cosmetic; the real fix is deleting the stray lockfile above. Full reasoning is in the
  file's own header comment, `frontend/next.config.ts:2-17`. *(This closes the "worth a look"
  follow-up left open on 2026-08-05 — the answer was already in the code.)*
- **`next/image` `unoptimized` overrides `next.config.ts` — in production too.** The staff order
  page was fixed 2026-08-05 (724 KB raw + `no-store` → 12 KB WebP + a week of caching, 60×).
  **14 prop usages remain**, verified by grep today: `admin/packages` ×3 · `admin/products` ·
  `AdminProductMedia` ×2 · `design-support` ×2 · `(student)/package` · `(student)/cart` ·
  `VipHero` · `VipStoryStrip` · `StaffOrderBreakdown` · `OrderBreakdownCard`. **Each needs a
  blob:/data: check first** — upload previews genuinely need `unoptimized`.
- **`ios-appstore` is behind `main` and its lockfile is desynced** (`@capacitor/ios` in
  package.json, absent from package-lock). Run `npm install` in `frontend/` before merging.
- **Gate holes — owner decisions, not bugs:** `/admin` is allowlisted, so its client-side redirect
  to `/login` lets anyone browse the site from there; `NEXT_PUBLIC_GATE_BYPASS` ships in the page
  source in plaintext.
- **Gender never reaches the DB.** `students.gender` **does** exist (`db/schema.sql:216`), but
  onboarding writes only to `localStorage` via `frontend/lib/profile.ts` — and `users` has no
  gender column at all. So a signed-in student gets the neutral register until they set it in
  «تفضيلاتي». The fix is **wiring, not a migration**.
- ~~**Unit vocabulary pass 2 is not done**~~ — **CLOSED 2026-08-14 (d) by bug 7**, both halves:
  seven staff/rep labels stopped printing a PIECE count under «طلب», and `/admin/orders` now
  flips the noun with the view mode. Two labels were deliberately left as «طلب» because they
  really are bundles. The «40 vs 118» disagreement this line described is gone.
- **`backend/` has no `npm test`** — verified in `backend/package.json`. The real command is
  **`node --test test/*.test.js`**, and it **must be run from `backend/`** (467 tests on
  `feat/admin-ai-console`; the count in older entries is stale).
  ⚠️ On Node 26 the bare `node --test test/` form this file used to give now fails to resolve
  the directory, and `node --test` with no path sweeps in `test-full-set.js` / `test-zentramsg.js`
  at the backend root — manual scripts, not tests — for **2 failures that mean nothing**.
  ⚠️ Run it from the repo root as `node --test backend/test/` and dotenv cannot find `.env`, so
  `DATABASE_URL` is undefined and **147 tests fail** for a reason that has nothing to do with the
  code under test. Cost real time on 2026-08-14 (c) — the failure looks like a broken change.
- **The Next 16 dev server OOMs on this laptop** (V8 heap ~3.5 GB with system RAM still free); it
  died 3× on 2026-08-05, first time *before any code changed*. `--max-old-space-size` did not save
  it. `next build` is unaffected.
- **`pkill -f "next dev"` kills its own launcher** — `pkill -f` matches the pattern text inside the
  invoking shell's own command line. Kill the port owner instead (`ss -ltnp | grep :3000`).
- **`frontend/public/dev-login.html` and `frontend/public/dev-token-tmp.json` must never be
  committed** — the latter holds a live JWT (a preparer's, as of 2026-08-05). Both are already
  covered by `.gitignore:63-66`.
- Smaller, still true, each with its reasoning in the archive: `otp_codes` has no retention policy ·
  workshop `myProduction` has no `qty` upper bound · the duplicate self-heal is same-checkout-group
  only · governorate is free text · dev/demo rows left in the laptop dev DB (incl. an open
  attendance record + 2 closed breaks for ابو عبدو).
  *(Dropped 2026-08-08: "`configurePackage` for a rep-linked student bypasses approval and books
  cost=0" — no longer true, `orderController.js:727` now 403s any rep-linked student with
  `ERR_REP_ORDER_FLOW`. This matters because the new public rep directory leans on exactly that
  guarantee.)*

---

## 🤔 OPEN DECISIONS + NEXT MOVES

- **🔒 RETAIL BOOKING IS LOCKED ON PROD SINCE 2026-11-02 01:58** (owner asked; set from the box
  because /admin was unreachable for him). Students without a rep can browse + fill the cart but
  checkout/configure answer 423. Open it at `/admin` → الموقع → «قفل الحجز للطلاب المفرد», or on
  the box: `node -e "require('./lib/retailBookingLock').setRetailBookingLock({active:false})"`
  from `backend/`. Rep students and admin/staff custom orders are not affected. Pre-deploy dump:
  `/root/loloshop-pre-retaillock-2026-11-02-0152.dump`.

- **🔀 2026-10-04 — EVERYTHING AI IS ON SMARTAPI NOW (OpenRouter balance ran out).** Deployed with
  this push: الخط (SmartAPI-only, migration 112) · «لولو» for students + admin (`aiChat.complete` →
  `claude-sonnet-5`, 44/44 scenarios) · **«ChatGPT»** at `/staff/studio`, `/design-support/studio`,
  `/admin/studio` (migration **114**; chat GPT/Claude, read images, generate images; daily caps
  `STUDIO_USER_DAILY_USD`=2 / `STUDIO_DAILY_USD`=10). `SMARTAPI_KEY` was ADDED to the prod backend
  `.env` the same day (it was missing — without it `aiChat` silently stays on OpenRouter).
  Rollback without a deploy: `AI_CHAT_PROVIDER=openrouter` + `pm2 restart loloshop-api --update-env`.
  Pre-deploy dump: `/root/loloshop-pre-chatgpt-2026-10-04-2134.dump` (+ laptop `_private/loloshop-db/`).
  ⚠️ Owner asked the per-person usage panel REMOVED from the UI; `GET /api/studio/usage` still exists.

- **💰 «تصفية الشهر» — feature deferred by the owner 2026-10-01.** `staff_salary_transactions` is
  cumulative since June (`buildSalarySummary` is not month-scoped), so «سجل الراتب» and «الرصيد
  الحالي» on `/staff/me` keep every old row under the new monthly statement. Sept was settled BY
  HAND: all 18 pre-October rows soft-deleted with `delete_reason_ar='تصفية أيلول 2026 — الشهر
  انحسب بكشف الراتب'` (backup `/root/sst-pre-settle.dump`), which also hid a phantom **2,984,000**
  break deduction on مضر محمد (09-27). **Repeat that by hand after every payroll publish** until the
  feature exists: a settlement marker per user, summary shows only rows after it, archived rows
  visible to admin. ⚠️ «الرصيد الحالي» still shows `base_salary`, not 0 — decide that in the spec.

- **✦ «ولّد الكل بذكاء» IS BUILT AND UNCOMMITTED (2026-09-26 (ب)(ج) in PROGRESS).** Understanding
  layer + photo reader + ornament dial wired into generation. ⚠️ **Migration 112 must ride the
  same deploy** — `insertPlates` now writes `ornament`/`ref_image_url`, so on a DB without them
  EVERY job creation 500s, not just the smart one. It is in `db/schema.sql`, so `deploy.sh`'s
  `npm run migrate` covers it. ⚠️ A plate with `ref_image_url` is ALWAYS a solo ~$0.068 image —
  never let it join a sheet: the reference is one student's. Not yet opened in a browser.

- **✍️ CALLIGRAPHY IS SMARTAPI-ONLY NOW (2026-09-29, uncommitted).** Owner: «smartapi وبس».
  `CALLIG_FALLBACK` defaults OFF — OpenRouter is never paid unless `.env` says
  `CALLIG_FALLBACK=openrouter`. Plates are drawn in two passes (letters, then ornaments only):
  11/14 on hard real names vs 5/14 before. ⚠️ **Never add words asking the model to reshape,
  stack or interlace letters to pass 1, or ornaments at the line's ends to pass 2** — both were
  measured breaking spelling; reasons in `lib/calligraphyPrompt.js`. The assistant and
  `calligraphySuggest` still use OpenRouter — next. Detail: 2026-09-29 PROGRESS entry.
- **💰 «التكاليف والربح الحقيقي» (`/admin/costs`) — 2026-09-26, migration 113.** The seeded prices
  are ESTIMATES (`confirmed=false`) waiting for the owner/admin to correct. ⚠️ The seed is guarded
  by the `site_settings` marker `cost_model_seeded`, NOT by ON CONFLICT — delete that marker and the
  next deploy re-seeds everything the admin deleted. ⚠️ Recipes are MATERIALS ONLY; labour comes
  from the workshop log and payroll. Income comes from counts.js, and `test/costModel.test.js` pins
  that it equals `settledMoney`. Detail: the 2026-09-26 PROGRESS entry.

- **❓ OWNER CALL — A HELD SHEET COSTS RESOLUTION PER NAME, AND NOBODY HAS PRICED THAT SIDE
  (new 2026-09-15).** `bede219` holds an under-full sheet until it fills, which is worth ~35% of
  the calligraphy bill and is not in question. What it also did is move names that used to buy
  their own image onto a shared one: a solo plate buys **1K 1:1 → up to 1024px** of name, while a
  ten-name **2K 9:16** sheet gives each band **~200px**. At 200px the model physically cannot draw
  the thick/thin modulation the prompt asks for, so this pulls the same direction as the prompt
  regression fixed the same day — it just costs money to undo, which is why the session did not
  touch it. Three knobs, in rising cost: «ولّدها هسة» (`force`) already gives one name its own
  sheet on demand · `CALLIG_HOLD_MINUTES=0` switches holding off shop-wide with no release ·
  `BATCH` 10 → 5 gives ~410px a name at ~$0.02 instead of ~$0.01. **Look at a real prod plate
  before spending anything** — the prompt fix alone may be the whole of it.
- **👁️ VERIFY THE FIRST PROD SHEET AFTER THE PROMPT FIX BY EYE.** This session had no
  `OPENROUTER_API_KEY` and no `node_modules`, so the 2026-09-15 (b) prompt fix is verified as
  prompt TEXT, never as a returned image. The one thing to check: the flourish came back
  **without** the harakat coming back with it. If names return vocalised, the artistry block is
  over-weighted — trim it, never the ban.

- ~~The prep-queue data gap~~ — **CLOSED 2026-08-05 (e).** The spec (`لون/قماش/فصال الروب` · `الشكل`
  · `لون القبعة`), the free-text lines («كسرة الكتف» · «نوع القبعة») and `measurements` now render on
  the التجهيز card. Verified by driving the real `getQueue` with a real preparer: **416 of 435 prep
  rows (95.6%) carry a spec**, 281 carry measurements, **19 cards remain empty and all 19 are
  correct** — they are American shawls whose only order line is «السعر الأساسي», because the product
  name (*شال امريكي 10*) already IS the spec. The detector was not touched, as the board insisted.
- ~~**`/admin/orders` still shows the bug Track A fixed on `/admin`**~~ — **FIXED 2026-08-14 (c)
  on `fix/admin-orders-profit`, NOT MERGED.** Measured on prod first: the rep tab was showing
  ربح الممثلين 6,235,000 as «الربح» and never showing دخل المحل 35,160,000 at all.
- ~~**Payout cards are shipped but their numbers are still wrong**~~ — **ALL FOUR FIXED
  2026-08-14 (c) on `fix/payout-money`, NOT MERGED.** ⚠️ Two of the four claims were **dev-DB
  artifacts**: مضر محمد's −775,000 needs deduction rows prod does not have, and ابو عبدو is
  `active = FALSE` on the prod workshop roster so he was never actually listed twice there. The
  code defects were real; the urgency was not. The one that mattered is the accrual — it re-offers
  the full salary on every press and had not fired only because `manual_payouts` has 0 rows.

- ✅ **`fix/calligraphy-cost` MERGED & DEPLOYED 2026-08-18, verified on prod** (migration 082
  applied, 1,892 plates backfilled, API + site 200). The four calligraphy cost fixes (audit:
  **92.5% of the whole OpenRouter bill was the calligraphy generator**, $40.53 in August's
  first 17 days): rerolls at 1K 1:1 · the geometry ratchet closed (migration **082**,
  `original_plate_path`) · sheets top up with pending plates from other jobs before buying a
  near-empty image · a daily USD ceiling + admin push warning (`lib/calligraphySpend.js`,
  `calligraphy_spend_log`, `CALLIG_DAILY_USD_MAX`/`_WARN`, defaults $10/$5 in code). Expected:
  **~$53 → ~$25-30/month at August volume, same quality** — re-check the OpenRouter activity
  page after a week to confirm. Full detail in the 2026-08-18 (b) PROGRESS entry.
- ✅ **`feat/admin-ai-console` MERGED & DEPLOYED 2026-08-21, verified on prod.** «لولو الإدارة»
  at `/admin/assistant`: metrics 8 → 22, an action registry the AI executes only after an
  explicit تأكيد, a model-free suggestion feed, staff app-open tracking (**migration 084,
  applied**) and a nightly staff-report push (**registered: `0 21 * * * Asia/Baghdad`, first
  fire 2026-08-22 21:00**). 467/467 backend tests, CI green, backup taken first
  (`/root/loloshop-prod-2026-08-21-2158.dump`). Storefront «لولو» re-checked live and unaffected.
  ⚠️ **Today's (2026-08-21) report row «بصم بس ما فتح التطبيق» is an ARTIFACT** — the beacon
  shipped mid-afternoon, so staff stamped before the recording code existed. The column is
  meaningful from 2026-08-22 on. Do not act on it.
  ⚠️ **Phone width is still unseen** — Chrome refused to resize the maximized ultrawide window
  across two attempts, the same obstacle the assistant hit on 2026-08-12. Look at the suggestion
  cards, the confirm card and the report table at ~390px.
  ⚠️ New env, optional, defaulted in code: `AI_CHAT_ADMIN_DAILY_USD_MAX` (2.0). Not set on prod;
  the default applies.
  Full detail in the 2026-08-21 (d) PROGRESS entry.

- ✅ **`fix/shelf-and-queue-price` MERGED & PUSHED 2026-08-24** (rebased onto `main` over the
  discount-round commits), together with the staff-home instant search written the same day.
  **Migration 085 rides this deploy** — `scripts/deploy.sh` runs `npm run migrate` first, so its
  UPDATEs (repeated in `db/schema.sql`, the 077/080 pattern) move the وشاح section to communal
  20-per-خانة and NULL the owner on its **two** open bins, B01 and B02, one sash each — the whole
  live state of that shelf. Read the «ONE STUDENT PER خانة» landmine above before touching it.
  Prod DB dumped first: `/root/loloshop-prod-2026-08-24.dump` on the box **and** copied to
  `~/Desktop/_private/loloshop-db/` (5.0 MB, 69 tables, orders/users/shelf present).
  ⚠️ **Phone width is STILL unseen — fourth session in a row.** `resize_window` is a no-op on
  this window and `X-Frame-Options: DENY` refuses an iframe rig. Someone with a phone should look
  at the المجهز sheet's nav row, the shelf map's «١/٢٠ وشاح» labels, and the new `/staff` search
  box (`w-full` under `sm`, 44px tall — built for it, not measured on one).

- ✅ **`feat/discount-round-and-app-console` MERGED & DEPLOYED 2026-08-25, verified on prod**
  (`6d97196`; migrations **086·087·088·089** applied, site + API 200). Four things the admin
  could not do without a developer. Full detail in the 2026-08-25 PROGRESS entry; what stays
  here is only what a future session can break:
  · ⚠️ **A discount round does NOT touch `products.base_price` when a retail row exists**, and
    that is load-bearing rather than tidiness. Ending a round restores every selected cell to
    the single `compare_at_price` column, so discounting both leaves the base permanently
    lowered after a start→end cycle — the exact shape of the four cells the August round
    stranded, and `products.base_price` is what a REP-LINKED student pays. Pinned by
    `test/discountRoundRoundTrip.test.js`; the tick is still offered, just never the default.
  · ⚠️ **Starting a round REFUSES a product that already carries a «السعر قبل الخصم»** instead
    of skipping it. A second round would write the *discounted* price in as «the old price» and
    the real one would be gone from the database — the one loss `discount_restore_log` cannot
    undo, because the damage is in what was WRITTEN to it.
  · ⚠️ **`users.notification_prefs.marketing` DEFAULTS FALSE and must stay that way (089).** It
    is what keeps promotional push inside **Apple's guideline 4.5.4** (in-app opt-in AND in-app
    opt-out). Consent cannot be inherited from a column default: flipping it true enrols all
    1,100+ existing accounts at once and looks fine until a reviewer checks. The gate lives in
    ONE place — `notificationPrefs.marketingFilterSql()`, applied by `pushBroadcast.audienceSql()`
    — so **never add a second path that sends promotional copy**. Measured on the dev DB: the
    retail audience is 1,147 transactional and 1 marketing with one opt-in.
  · ⚠️ **An admin-composed push cannot be recalled**, and `lib/pushBroadcast.js`'s link
    allowlist is a CLOSED list matched exactly — never a prefix, since `/orders` and
    `/orders-evil` share one. It is what stands between one compromised admin session and a
    phishing message wearing the shop's name in front of 1,100+ accounts. Do not relax it to
    "any relative path". «الكل» also demands the recipient count typed back.
  · ⚠️ **`staff_app_opens` (084) was NOT widened.** `app_opens` (087) is a second table and the
    beacon writes both for staff, in one request. Do not "deduplicate" them — 084 feeds the
    nightly staff report and sits beside payroll rules.
  · ⚠️ **App-usage figures start on 2026-08-25 and iOS reads 0.** Nothing recorded a student
    opening the app before the deploy, and no iPhone has ever registered a token. The owner
    asked the on-page iOS explanation removed, so that fact now lives only in
    `AppStatsPanel.tsx`'s header — do not read a zero iOS column as a broken push pipeline
    without checking `device_tokens` first.
  · Two files are both numbered **085** (`_discount_restore_log`, `_sash_shelf_shared_bins`).
    Harmless — both are in `schema.sql` — but `migrate:file 085` is ambiguous. Left alone on
    purpose: both are applied to prod, and renaming an applied migration matches no history.

- **⚠️ `fix/admin-presence-panel` IS READY AND UNMERGED — 2026-08-15.** Closes the last two
  open bugs (**1**, and **8 parts 2·3·4**), so the eleven-bug board is finished in code.
  Off `main`, no migration, no new dependency, 275/275 backend tests, `next build` clean.
  ⚠️ **Every push to `main` auto-deploys, and this has NOT been opened in a browser** —
  Chrome was not running on the laptop when it was written. Three UI surfaces need one pass
  before merging: the «يعمل الآن» panel on `/admin`, «السابق»/«التالي» at the ENDS of a queue
  list, and المجهز's set panel at phone width. Everything else is verified live against the
  dev DB — see the 2026-08-15 PROGRESS entry for the evidence and the measurements.
  · New endpoint `GET /production/presence` (same `requireStaffType()` guard as `/monitor`).
  · New row fields `search_text` (+8.8% payload) and `set_pieces` (+8.9%, station mode only).
- ✅ **ALL FOUR MONEY BRANCHES ARE MERGED AND DEPLOYED — 2026-08-14 (d), prod at `fde0cce`.**
  Three deploys, DB backed up first. Bug 7 is closed on both halves. Bug 8 shipped **part 1
  only** (garment-level chips for المجهز); parts 2-4 were never written — see the PROGRESS
  entry for how to resume the stopped workflow. `fix/ai-assistant-money` stays UNMERGED on
  purpose: it is correct, but merging it ships the whole assistant.
  The superseded note below is kept for its reasoning:
- **⚠️ FOUR MONEY BRANCHES ARE READY AND UNMERGED — 2026-08-14 (c).** Every push to `main`
  auto-deploys, so merge **one at a time** and open the screen before the next:
  `fix/payout-money` (payout accrual · duplicate recipient · negative suggestion · audit trail) ·
  `fix/admin-orders-profit` (bug 11's second home) · `fix/schema-money-drift` (`db/schema.sql`
  told a fresh database that `cost` is `NOT NULL DEFAULT 0`, which silently changes what money
  means) · `fix/ai-assistant-money` (merges `main` into `ai-assistant` and puts «لولو» on
  `settledMoney`). Full reasoning in the PROGRESS entry.
  ⚠️ The `ai-assistant` merge is **still not deployable** for the reasons the owner gave on
  2026-08-13; the branch is now *correct*, not *cleared*.
- ✅ **ANSWERED 2026-08-27 — «should lateness deductions reach the salary?» They do NOT, and
  never did.** `staff_attendance_records.deduction_transaction_id` is only ever *cleared*
  (`attendanceController.js`), never set; the sole writer of an attendance salary transaction is
  `lib/attendanceBreak.js`, for breaks. So «مبلغ التأخير» is a displayed figure a human then pays
  from, which is why migration 093 mattered even though no money had moved.
  ⚠️ **And `source_type <> 'attendance'` in `buildSalarySummary` MATCHES NOTHING** — measured, no
  row has ever carried that value. Break deductions use **`'attendance_break'`**
  (`lib/attendanceBreak.js:28`), so they ARE in the balance — the older claim above was right
  about breaks and wrong about the filter. **Do not "clean up" that predicate:**
  `payoutController`'s «المبلغ المقترح» carries the identical one and the two must keep agreeing.
  What is left is a policy question for the owner: should lateness start charging? If it ever
  does, `/staff/me`'s «معروض — ما انخصمت من راتبك» is the first sentence to change.
- **Backfill the 54 existing 4–6 MB catalog photos?** Not a pure file job: re-encoding changes
  `.png` → `.jpg`, so it needs a matching `products.image_url` / `product_images.url` update in the
  same transaction. Delivery is already fixed for them by the optimizer.
- **The «لبسوا تصاميمنا» caption overstates the number** — it counts 1,141 *registrations* while
  only ~554 have an order. «طالب وطالبة سجّلوا معنا» is a one-string change in `CohortProof.tsx`.
- **`/product/[id]` was deliberately not converted to SSR** — 629 lines of client state. It still
  pays the full client waterfall.
- **CLS 0.49 on the home page** should be resolved by the SSR batch (the skeleton→content swap that
  caused most of it no longer happens), but that batch is not on `main`, so it is **unverified on
  prod**. Re-measure after deploy.
- **Deferred, unchanged:** move the JWT to an httpOnly cookie (would let `/wholesaler` SSR too;
  touches every login path for 1,141 live accounts) · `server-only` is not a dependency, so
  `lib/catalog-server.ts` uses a `typeof window` guard instead.
  *(Dropped 2026-08-08 (b): "Track B deep links — both manifests 404 today". That work shipped in
  `57f272f`; the manifests and `DeepLinkHandler` all claim the same four prefixes and the line
  contradicted the ship queue at the top of this file. What is still true is that it needs new
  binaries and one review each, which the ship queue already says.)*

---

## ⚠️ THE INVARIANT THE SSR STOREFRONT DEPENDS ON

`lib/catalog-server.ts` fetches the shop feed **unauthenticated** and that is safe only because
`buildShopFeed` applies the **same** visibility filter (`AND p.wholesaler_only = FALSE`) to both
`guest` and `retail`, and `priceRoleForUser(null)` returns `'retail'`. **If anyone makes those two
audiences diverge, the home page must go back to fetching per-user.** Written at the top of that
file too.

---

## 2026-08-05 (c) — 🧹 HANDOFF.md + PLAN.md trimmed to what is still true

Docs only — no code touched, no migration. `HANDOFF.md` went **665 → ~180 lines** and `PLAN.md`
**337 → ~80**; the five newest session narratives and PLAN's eleven shipped phases moved verbatim
into `docs/HANDOFF-archive.md` and `docs/PLAN-archive.md`. Six board claims were **stale and were
corrected against git/grep, not just moved**: the payout cards and Android 1.0.2 assets were called
"uncommitted" but are on `origin/main`; the app-shell "commit as one unit" warning had already been
done (it now points at the *prep* batch, re-verified); the 2026-08-01 image work was called
undeployed but is on `origin/main`; "~8 components still pass the dead `priority` prop" is fixed
(grep: every remaining hit is a comment saying it's dead); "SSR the home feed" was listed as blocked
and open but shipped 2026-08-04; and the turbopack follow-up is answered by `next.config.ts:2-17`
(pinning `turbopack.root` breaks `next dev` — don't). Full detail in the archive.

---

*Full session history → `docs/HANDOFF-archive.md`. Shipped build phases → `docs/PLAN-archive.md`.*
