# Progress

## 2026-12-03 — 🚀 الثيم انتشر (`a7dd139` + `ec42001`) · Next 16.4.6 · إصلاح deploy.sh
- Next 16.4.3 كان يطيح بالبناء (`SecurityFatalError`) → 16.4.6، و`npm audit` نظيف (ws · minimatch).
- 🔴 أول نشرة وكفت: `rm -rf .next` ما گدر يمسح `.next/cache/images` (الموقع الحي يكتب بيه) ⇒ ماكو بناء وماكو reload،
  والسيرفر بقى بلا BUILD_ID. صار `mv .next` ذرّي بـ`scripts/deploy.sh`، والنشرة الثانية نجحت.
- حي: `/api/catalog/season` = `auto` (يشتغل لحاله 15/12). السيرفر انحدّث وانعمله ريبوت بنفس الليلة، كل شي 200.

## 2026-11-30 — 🎄 ثيم الكريسماس ورأس السنة 2027 (branch `feat/xmas-theme`, worktree `../loloshop-xmas`)

نفس فكرة غراند لايان وختونة، لمتجر الطلاب بس (`.app-chrome`؛ ⚠️ مو `.shop-paper` — لوحة الإدارة تحمله هم).
اختاره المالك من 4 موكابات (كانفاس «لولو شوب — رأس السنة 2027»): ٣ «شمباني وذهب»، البنفسجي صار أحمر، «كريسماس أكثر».
- **التشغيل:** `site_settings.season_theme` `{mode}` — `auto` = 15/12 → 7/1 بتوقيت بغداد، `on`، `off`. زر بـ`/admin` →
  «الموقع». بلا migration. ⚠️ النافذة مكررة بـ`frontend/lib/season-boot.ts` — `test/seasonTheme.test.js` يقفلها.
- **الشكل** (`app/season.css`): ورق شمباني، أحمر `#a51e24` للأزرار والروابط (بحلقة ذهبية)، ذهبي للحدود، إكليل صنوبر
  بكرات تحت الترويسة، هولي/كرات/نجوم على حواف البطاقات، طاقية على الشعار ولولو، بانر بشجرة كريسماس (`NewYearBanner`).
- **الثلج = ثلج ختونة** (`XmasSnow`، منقول من `khatuna wt/xmas season-snow.tsx`): 5 أعماق، تمايل + ريح ويا السكرول،
  وكومة ثلج تتراكم وتذوب فوق بانر الموسم (`SnowPileSlot` + `.ny-banner`). الرئيسية الشاشة كلها، الباقي شريط تحت الترويسة.
  ⚠️ لولو الصفحة تتسكرل (window) مو حاوية مثل ختونة.
- **زينة بالفراغات:** أجراس وهدايا **ثابتة** (مو طايحة) على حواف البطاقات (مو الأزرار)، وشجرة + هدايا بالفوتر.
  ⛔ المالك: «مو على الكلام ولا النقاط، ومو جنب النص» — أيقونات العناوين وخيوط زوايا الترويسة انشالت.
- **لولو بطاقية** (`LoloWithHat`): على قبة الراس بنسبة من الحجم وتطفو وياه — زر المحادثة + قسم «هلا! آني لولو».
- **السلة** (`CartChristmasIntro`): أغلب الطلاب عندهم طلب ويفتحون السلة، فهناك «2027» يرتفع (مرة بالجلسة) وكارت
  «سنة سعيدة يا {الاسم}» بلولو بطاقية طول الموسم. ⚠️ hydration warning بالسلة قديم (`isAuthenticated()` بالرندر).
 الرئيسية تفتح بـ«✦ سنة سعيدة ✦ / 2027» يرتفع ويختفي، القسم ينطوي فصورة الدفعة تصعد، وبعدها الثلج
  (`NewYearIntro`، مرة بالجلسة). تستنّى شاشة البداية (`data-lolo-splash`، 2.7 ث). ⛔ لا هدايا ولا أجراس تطيح.
- **انفحص:** 390px بالمتصفح (الافتتاحية، الإكليل، البانر، الزينة، الثلج)، الإدارة ما تتلوّن. tsc + lint، 6/6 اختبار.
  ما انفحص: `next build`، جهاز حقيقي.
- **معروف:** شاشة الترحيب أول مرة hex ثابت (برتقالي). `SplashIntro` يعلق بالـdev (StrictMode، قديم، مو بالإنتاج).
  صور AI ما طلعت: SmartAPI يرد «ماكو أداة توليد صور» على gpt-6-luna و gpt-6-sol — الاستوديو بالسيرفر غالباً واقف هم.
- **ينتظر المالك:** شعار بطاقية (البرومبت بـ`design/newyear-2027/PROMPTS.md`) → `design/newyear-2027/logo-newyear.png`.

## 2026-11-08 — 🔒 طلاب الممثل ما يگدرون يطلبون أو يعدّلون بعد الموعد النهائي (غير مرفوع)

- **الخلل:** `ERR_DEADLINE_PASSED` كان موجود بـ API.md من أول commit بس ما انربط أبداً — الموعد كان عدّاد بس. 109 طلب انعمل بعد موعد الممثل (6 ممثلين، نسخة 09-12).
- **الحل:** `backend/middleware/repDeadline.js` على كل مسارات الطالب اللي تكتب: `/orders/{configure,configure-package,configure-full-set,rep-full-set,upgrade-vip}` · `/cart/{items POST/PATCH,checkout}` · `/designs/{save,complete,uploads/*}`. يقفل **بعد نهاية يوم الموعد بتوقيت بغداد** (الموعد ينحفظ تاريخ فقط). المشاهدة وحذف سطر من السلة مفتوحة.
- **مستثنى:** الموظفين/الإدارة (مساراتهم `/production` و`/staff` ما تمر بالحارس) والممثل نفسه. لإعادة الفتح: «تمديد الموعد» أو `edit_exception` للطالب.
- `/my-order` يستلم `deadline_passed` ويعرض بانر أحمر + الطلب للقراءة فقط بدل ما يملي الطالب النموذج كله ويطلعله خطأ.
- **التحقق:** `test/repDeadlineGuard.test.js` 6/6 · المجموعة 925/929 (الـ3 الفاشلة ما تمس هذا الكود، تفشل لوحدها) · tsc + lint نظيف · curl كطالب منتهي موعده: كل الكتابة 403، القراءة 200. ⚠️ الشاشة ما انفتحت بالمتصفح — بورت 3000 محجوز بجلسة khatuna.

## 2026-11-02 — «قفل الحجز للطلاب المفرد» (branch `feat/retail-booking-lock`, NOT pushed)

- **One switch on `/admin` → الموقع** (`RetailBookingControl`, beside وضع الصيانة), stored in
  `site_settings.retail_booking_lock` `{active, message_ar}`. No migration — the row is created on
  first save; missing row = open.
- **While on, a retail student with NO rep** can browse, configure and fill the cart, but every
  order-creating path refuses with **423 `ERR_RETAIL_BOOKING_CLOSED`** + the admin's message:
  cart checkout, `/orders/configure`, `/orders/configure-package`, `/orders/configure-full-set`
  (`lib/retailBookingLock.refuseIfRetailLocked`, called after the rep-linked check).
- **Not gated, on purpose:** rep-linked students, the wholesaler flows, and every admin/staff
  custom order (they never call the gate). VIP upgrade of an existing order is also left open.
- Cart page swaps «إتمام الطلب» for a lock notice («سلّتك محفوظة…»); public read is
  `GET /api/catalog/retail-booking`, admin write `PATCH /api/admin/retail-booking`.
- Verified: `test/retailBookingLock.test.js` 3/3 · tsc + eslint clean · real browser: admin
  toggle saved, `/cart` at 390px shows the notice instead of the button.

## 2026-10-26 — أيادي التصميم بلا اعتماد محمد + «لولو» رجع يجاوب (branch `fix/design-desk-and-ai`, NOT pushed)

- **Desk «إنهاء التصميم» no longer needs an upload first** (`app/design-support/page.tsx`). The
  server never required artwork on this edge; the greyed button was the only wall, so every job
  waited for محمد هيثم. Same UI, button always live. «جاهز لمراجعة محمد» stays as an option.
- **A desk finish now writes `staff_activity_log` (`approve_design`)** under the member's id —
  goals/«سجل نشاطي» count that table; before, the finish wrote only audit_log and credited nobody.
  (The calligraphy-page «تحويل للتطريز» half shipped 10-25 in `a6e98d8`.)
- **«لولو» returned ERR_AI_EMPTY on every call.** SmartAPI's models now burn ~150–550 hidden
  reasoning tokens that count against `max_tokens`; the 300 cap left nothing visible. Fix: +2000
  headroom (`AI_CHAT_REASONING_HEADROOM`) in `aiChat.completeSmartapi` and `smartapi.chat`.
- ⚠️ **Studio images: SmartAPI-side outage, not fixed in code.** No image model in `/v1/models`,
  `image_generation` tool ignored (models answer with SVG text), `/images/generations` →
  model_not_found. Studio TEXT chat works. Prod calligraphy is on OpenRouter, unaffected.

## 2026-10-25 — أيادي التصميم ينطون «تم» بنفسهم · تحديد الكل لبرزان · الكوي يفصل الوشاح عن الشال · «فرّغ الرف» لمحمد عادل

Branch `feat/design-helper-send` (off `main`), **not merged**. 915 backend tests: 911 pass, 3 fail —
all three pre-existing (`app-open` and marketing-audience flaps; `assemblyBoard` test 2 compares
zone order without ORDER BY and fails ~half the runs on clean `main` too).

- **أيادي التصميم → «تحويل للتطريز».** Measured on the 2026-10-25 prod dump: in 50 days **325**
  orders were drawn by a helper (text match of her plate to the order line) and sent by someone
  else — **260 مريم → مضر**, 50 هدى → محمد هيثم. The advance is what payroll/goals count, so the
  work went down under the sender. `lib/calligraphyAccess.allowPushUser` now admits an ACTIVE
  design-team member on `POST /calligraphy/orders/:id/send`; `sendOrder` skips the staff-edge
  check only for that flag; the button shows for `design_helper`. Embroiderer still excluded.
  Detection: `npm run design-credit -- --days 30 [--rows]` (read-only, ~10s, a floor — retyped
  text does not match). Tests: `designHelperSendOrder.test.js`, `calligraphyAccess.test.js` 6-8.
- **التجميع: تحديد الكل.** Checkbox per piece + «تحديد الكل» + sticky bar → `advance-bulk`.
  130 pieces were sitting at التجميع on the dump.
- **الكوي: الوشاح / الشال.** «عرض بالطلب» now honours the type chips (الكل · روب · وشاح · شال)
  that «عرض بالقطع» already had, so a rep sash and its carried شال are two lists.
- **«فرّغ الرف» لمحمد عادل.** Migration **117** seeds `site_settings.shelf_clear_users` by name
  (ON CONFLICT DO NOTHING, repeated in `schema.sql`); `lib/shelfAccess.js` gates the route and
  `GET /production/shelf` returns `can_clear`. Adding/removing a person = edit that row.
  ⚠️ 116 left free: `feat/package-profit` carries an unmerged `115_package_profit.sql` that
  collides with `115_staff_engagement` and must be renumbered before it merges.
- **طابور الإنتاج:** the `gp`/`oi` CTEs in `fetchQueueRows` now carry the stage filter only
  (a superset — md5 of every row identical on prod). 261–297 → 225–293 ms on prod. Most of what
  is left is the size: ~8,700 rows per load incl. 1,845 «تم التسليم». Next real win = load
  التسليم lazily / page the board, not SQL.
- **HEIC:** `lib/imageCompress.isHeic` — an iPhone HEIC is ALWAYS converted to JPEG on the
  client (was: skipped under 500 KB, and returned raw when the JPEG came out bigger, which HEIC
  usually does). Also for `compress:false` artwork and the two design-team uploads that
  bypassed `apiUploadFile`. Server has no HEVC decoder → 9 refused uploads on prod.
- Prod backup: `/root/loloshop-prod-2026-10-25-0012.dump` + `~/Desktop/_private/loloshop-db/`
  (22.9 MB, 94 tables). Restored locally as `loloshop_1025`.

## 2026-10-17 (ب) — «عرض المزيد» ما يضيع لما ترجع من الطالب

Report: worker presses «عرض المزيد» 4× (100 → 500 students), opens one, comes back → list is 100
again, too short for the saved scroll, so he lands far above. `useRenderCap` now takes a
`persistKey` and remembers the expanded size in sessionStorage per (screen, resetKey); a new
search/filter still starts at 100. Wired on الفصال/التطريز/الكوي (StationConsole ×2), التجهيز
(PrepConsole) and `/staff`. Verified at 375px: 4× more → 500 → student → sibling piece → one back →
500 rows, y=40002 = where he was.

## 2026-10-17 — ↩️ الرجوع من قطعة ثانية بنفس الطلب يرجّع لمكانك بالفصال

Report: worker scrolls deep in الفصال → opens a student's وشاح → taps the قبعة in «الباقة الكاملة»
→ goes back → lands at the TOP of الفصال. Cause: the package/«افتح الوشاح» links on
`staff/orders/[orderId]/page.tsx` dropped `?from=`, so on the second piece every exit (العودة +
every action's `router.push(back.href)`) went to the role home (`/staff` → replaced to the top of
`/staff/tailor` for the tailor, `/admin` for admin). Now they use `siblingHref` and `replace`, so one
swipe back from the قبعة lands on the list at the saved offset. Verified locally at 375px: list
y=20000 → وشاح → قبعة → one back → `/staff/tailor` y=20000. ⚠️ In the built-in browser pane rAF
pauses when the pane isn't painted, which makes `useScrollRestore` look broken — click the page first.
## 2026-10-16 — ⚡ «خط الإنتاج» يجيب صفحة وحدة + الأرقام، ويتحدّث بالأحداث مو كل 15 ثانية

`/staff/queue` كانت تنزّل الطابور كامل (8,536 صف، 8.4 MB خام، ~900 KB مضغوط) كل 15 ثانية لكل
تبويب حتى تعرض 30 صف، وكل الفلترة والعدّ بالجوال. الجديد `GET /production/queue/view`
(`lib/queueView.js`): نفس الصفوف ونفس القواعد، بس السيرفر يرجّع الصفحة + أرقام الشريط والـKPI
والتبويبات والممثلين والقطع. الصفحة تتحدّث بأحداث SSE (طلب واحد لكل دفعة حركات)، والهوك صار
يعيد التحميل بعد انقطاع/رجوع للتبويب ويكتشف الاتصال الميت (`ping` صار حدث مسمّى، مو تعليق).
كاش مشترك بالسيرفر للصفوف ينمسح مع كل `publish()`، فعشر تبويبات بعد حركة وحدة = استعلام واحد.

مقاس على نسخة من الإنتاج (2026-10-16) محلياً: الحجم 898 KB → **6 KB** مضغوط · الزمن 165 ms →
**~120 ms** بلا كاش / **5 ms** من الكاش · `/auth/me` وقت 6 تحميلات متزامنة 360–590 ms → **2–54 ms**
· طلبات التبويب الخامل 4/دقيقة → **0**. 12 فلتر قورنت بالـendpoint القديم: نفس الـids بنفس الترتيب.
اختبار `test/queueView.test.js` (7). الشاشات الثانية (المجهز، المحطة، الرئيسية) ما تغيّرت — لسه
تستخدم `/production/queue` الكامل؛ هي الخطوة الجاية.

## 2026-10-14 (b) — 📱 /staff و /admin بلا هوامش على الآيفون

Owner screenshot: «خط الإنتاج» flush against both screen edges on an iPhone, title clipped. Cause:
`.safe-x` in `globals.css` is UNLAYERED CSS, so it beats Tailwind's `@layer utilities` and its
`env(safe-area-inset-*)` (0 on a portrait phone) replaced every `px-4`/`p-4` it shared an element
with. New `safe-px-3` / `safe-px-4` utilities = max(gutter, inset), in the utilities layer so
`lg:p-8` still wins on desktop. Swapped on the 7 elements that combined the two: staff + admin
header and main, LegalPage, LoloChatPage and SupportChat headers. `next build` clean; measured
16px/16px at 390px on `/privacy`. ⚠️ `.safe-x` + a `px-*` on one element is now a known trap
(commented above the rule).

## 2026-10-14 — 📣 إشعارات الموظفين: خصم الخروج المؤقت للكل + نجم اليوم + رسالة لولو (غير مرفوع)

Owner rulings this session: the deduction is announced to ALL staff **by name and amount**; the AI
messages each worker **without review**. `lib/staffEngagement.js`, migration **115** (also in
`schema.sql`), two pg-boss queues registered in `worker.js`.
- **خصم الخروج المؤقت** — a once-a-minute sweep (not a hook: 11 `recomputeMonth` call sites, all in
  transactions). Ledger `break_deduction_announcements` keyed on the BREAK, so an admin correction
  that replaces the salary txn never re-announces. Worker gets a personal copy; everyone else + admins
  the public one. Breaks older than 3h are never announced (covers first deploy).
- **نجم اليوم** — 45 min before that weekday's close from `staff_schedule_days` (الجمعة → 23:15),
  checked every 15 min. Two leaders: most «حركات شغل» and most time in the app.
- **«حركات الشغل» ≠ production_actions.** ~75% of `staff_activity_log` is `claim`. New
  `dailyReport.work_moves` = `advance` + audit_log `embroidery_zone`/`tailor_complete`/`approve_design`.
- **وقت بالتطبيق** — new `POST /api/app/active`, staff only, one ping per VISIBLE minute from
  `AppBeacon`; server caps to one minute per 50s → `staff_app_opens.active_minutes`. Starts at 0 on deploy.
- **رسالة لولو** — one per worker present that day (`staff_ai_messages`, UNIQUE per day). Model output
  must pass `adminAnswerGuard.inspect` (no number outside the facts) + no English/insults/threats, else a
  template from the same facts is sent. Admin gets a digest push. Kill switch `STAFF_AI_MESSAGES=off`.
  Dry-run on 4 real workers: 4/4 passed the guard.
- Admin AI: new metrics `staff_behavior` (per-worker moves · app time · lateness · breaks · deductions)
  and `staff_ai_messages`.
- Verified: `test/staffEngagement.test.js` 10/10; full suite 884 pass / 9 fail — **the same 9 fail with
  this diff stashed** (snapshot-dependent, see memory). `tsc` + eslint clean.
- ⚠️ Deploy order: migration 115 must apply before the worker restarts (deploy.sh's migrate does it).

## 2026-10-13 — ✏️ أيادي التصميم: تعديل نص وصور الطلب + دفعات الممثلين (`33f93f1`, منشور)

- **الدفعات:** مكتب `/design-support` صار يشمل طلبات الممثلين **الموافق عليها فقط**؛ «بانتظار
  موافقة الممثل» تبقى برّا بالقائمة وبالقفل (`JOB_SOURCE_OK` بـ `designTeamController.js`). فلتر
  تجزئة / دفعات الممثلين ← ممثل ← دفعة.
- **التعديل (قرار المالك: «النص والصور بس»):** `PATCH /design-team/jobs/:orderId/lines/:itemId`
  و `POST …/image` — يكتبون `customer_text` و `customer_image_url` بس، أي عضو فعّال أو المدير.
  سطر بسعر بدون نص/صورة ممنوع، والسطر ما يبقى فارغ، والقيم القديمة بـ `audit_log`
  (`design_team_edit_line`) فكل تعديل ينرجع.
- اختبار: `test/designTeamRepAndEdit.test.js` (6) + اختبارات المكتب القديمة 28/28. CI أخضر ونُشر.
- ⚠️ ما انفتحت الشاشة بمتصفح ولا بعرض موبايل — أول عضو يستعملها يأكد.

## 2026-10-12 — ⚡ الخط على SmartAPI صار أسرع ~٢–٤ مرات: الزخرفة (pass 2) بسكربت بدل الموديل

**قياس قبل:** pass 1 (الحروف) ≈ 25 ث، pass 2 (الزخرفة) ≈ 40 ث للمحاولة وتنعاد لحد 3 مرات → 70–150 ث للوشاح.
`quality` بطلب الصورة ما يأثر (الـproxy يتجاهله — نفس الوقت بـhigh/medium/low).
**الحل:** `lib/plateOrnaments.js` يحط الزخارف بالسكربت (~0.3 ث): علامات مقصوصة من مراجع المحل نفسها
(`assets/calligraphy/marks/`، 61 علامة منتقاة بالعين — بدون أي شكل يُقرأ كحرف: ع ط لا صه شدة)، توزيع
blue-noise بالفراغات، ونفس قواعد الـprompt: لا شي فوق/تحت ألف، لا شي بطرفي السطر. الحروف ما تنلمس (مختبر).
**بعد:** 3 أسماء بالتوازي = 37 ث كلها، وكلفة نص.
- الموديل يبقى لـpass 2 فقط إذا: صورة الطالب هي المرجع، أو «element». `CALLIG_ORNAMENTS=ai` يرجّع القديم كله بدون deploy.
- الكثافة: light 2.5 · medium 4.5 · rich 7.5 (`CALLIG_SCRIPT_DENSITY` يغيرها).
- اختبارات `calligraphySmartapi` 14/14. `calligraphyCost` و`calligraphyReviewedLine` يفشلون على الشجرة النظيفة أيضاً (مو من هالتغيير).
- ⚠️ لسه ما انفتح على prod — شوف أول دفعة بالعين.

## 2026-10-07 (ب) — 🗄️ رف التجهيز: «فرّغ الرف» صار يفرّغ A أو B أو C على حدة

- `lib/shelf.clearShelf(shelfCode?)`: بدون كود = كل الرف (نفس السابق)؛ بكود = يمسح placements ذلك الرف بس ويسد خاناته الفارغة. كود غلط → 400 `ERR_BAD_SHELF` (ما يتحول لـ«الكل» أبداً). بعده release مو collect — ولا طلب يتحرك.
- `POST /production/shelf/clear` يقبل `{ shelf_code }`. الواجهة: نافذة التأكيد فيها اختيار «كل الرف · A روب · B وشاح · C قبعة + شال» مع عدد القطع لكل واحد.
- تست جديد بنفس `test/shelf.test.js` (24/24، 1 skip قديم). tsc + lint نظيفين. ⚠️ ما انفتح بالمتصفح بعد.

## 2026-10-07 — 🎗️ طلب الممثل: «وشاح عادي» بدون «تطريز الوشاح من الخلف» (الطلبات الجديدة فقط)

- `components/wholesaler/FullSetOrderForm.tsx`: إذا الطلب جديد (`initial == null`) ونوع الوشاح «عادي» → حقل الخلف مخفي وما يُرسل بالـpayload. «ملكي» يبقى يشوفه.
- الطلبات القديمة (تعديل، أو طالب عنده طلب محفوظ) ما تتغير — الحقل يبقى ظاهر ببياناته.
- يشمل كل من يستعمل النموذج لطلب جديد: الممثل، طالب الممثل، والطلب المخصص للموظفين. متجر الطلاب العاديين (option group «تطريز من الخلف») ما انلمس. tsc نظيف.

## 2026-10-06 — ✍️ الخط: زخرفة بأسلوب besto (3 مراجع + منع التكرار + حد أدنى للكثافة)

- **المشكلة:** SmartAPI كان يطلع لوحات بزخرفة خفيفة ومنتظمة تشبه الفونت («علامات صغيرة بالفراغات»)، مو مثل زمان (Gemini).
- **الحل (`lib/calligraphyPrompt.js` + `lib/smartapi.js`):** المرحلة 1 (الحروف) تستعمل صورة besto منظّفة كمرجع قلم. المرحلة 2 (الزخرفة) تشوف **3 صور besto** وتطلب عائلة علامات مختلطة (معقوفة، شرطات مائلة، فواصل، حلقات) بأحجام متفاوتة، فوق الحروف وتحت السطر، **وكل علامة تختلف عن اللي قبلها**. الحروف تبقى مرحلة لحالها (مرحلة وحدة للحروف والزخرفة كانت 10/14 إملاء مقابل 13/14).
- **بوابة الكثافة (`lib/plateMarks.js`):** يعدّ علامات اللوحة (مكونات رفيعة صغيرة) وإذا أقل من 5 لكل ارتفاع يعيد رسم المرحلة 2 (حتى 3 مرات ويبقي الأغنى). عُدّلت على لوحات المدير المقبولة (5.6–9.1) مقابل المرفوضة (3.3–5.0). `CALLIG_MIN_MARKS` و`CALLIG_ORNAMENT_TRIES` بالـ.env.
- **صورة الطالب كمرجع ستايل** ما تتغير: مرجعها لحاله وبدون البوابة.
- **مقاس حي بالكود الحقيقي:** الدكتور علي حسن الكعبي · فرقان وسام · مضر محمد عطالله — الإملاء صح بالثلاث، 42–61 علامة، مرحلتين فقط (بدون إعادة رسم).
- ⚠️ الموديل يتفاوت من تشغيلة لتشغيلة؛ إذا لوحة ما عجبت، «أعد التوليد» بالـworkbench. الأسماء الصعبة بعدها ~1 من 4 غلط إملاء من المرحلة 1 (مو الزخرفة).
- التستات: calligraphy **121/121** (+2: إعادة الرسم، وصورة الطالب). الأصول: `assets/calligraphy/style-ref.png` (+ `-2` و`-3`). التجارب والمراجع: `docs/experiments/2026-10-05-besto-ornaments/`.

## 2026-10-04 — 🖥️ «الاستوديو» (backend) — ChatGPT-like tool for design staff, on SmartAPI

Spec: `docs/superpowers/specs/2026-10-04-studio-chatgpt.md`. Backend half only — no frontend yet.

Owner: 3-4 design staff each pay for their own ChatGPT subscription; replace with one in-app
tool billed once (SmartAPI), with per-person spend visible to the admin.

- **New router** `/api/studio` (`routes/studio.js` → `controllers/studioController.js`),
  mounted in `server.js`. Conversations (`GET/POST /conversations`, `GET/PATCH/DELETE
  /conversations/:id`) + `POST /conversations/:id/messages` (multipart: text, mode
  chat|image, up to 4 images) + `GET /usage` (admin only). See `API.md` for the full contract.
- **Access gate unified with الخط العربي.** `allowCalligraphyUser` moved out of
  `routes/calligraphy.js` into `lib/calligraphyAccess.js` as exported `allowToolUser` — same
  admin/manager/designer/embroiderer/active-design_helper audience, one function instead of two
  copies that could drift. `routes/calligraphy.js` behaviour is unchanged (verified: all 118
  calligraphy* tests still pass).
- **`lib/studioAi.js`** — its OWN fetch to SmartAPI (`/chat/completions` for text,
  `/responses` + `image_generation` tool for images), deliberately NOT `lib/smartapi.js`'s
  shared `post()` gate (that one is tuned for calligraphy's slow batched image jobs — 3
  concurrent, long backoff — and would queue a chatting designer behind a plate batch). Zero
  new npm deps.
- **`lib/studioCaps.js`** — 24h rolling spend ceiling, shop-wide (`STUDIO_DAILY_USD`, default
  $10, checked first) AND per-user (`STUDIO_USER_DAILY_USD`, default $2), same shape as
  `lib/calligraphySpend.js`/`lib/aiChat.js`. Trips `429 ERR_STUDIO_CAP`, verified live by
  seeding a $50 spend row and confirming the real endpoint refuses the next message, then
  cleaning the row up.
- **`lib/studioMessages.js`** — pure helpers: `firstTitle` (auto-title, 40 chars) and
  `buildChatMessages` (system prompt + last-20 history + the new turn, images as
  `image_url` data-URL content parts on the CURRENT turn only — past turns' attachments are
  not re-sent on every later call).
- Uploads: multer memoryStorage + sharp re-encode (jpg/png/webp only, ≤10MB, max 4), saved
  under `/uploads/studio/` with `lib/upload.js`'s random-hex naming — same pipeline shape as
  the rest of the app, nothing new to audit.
- **DB:** migration `114_studio.sql` (`studio_conversations`, `studio_messages`), appended to
  `db/schema.sql`. ⚠️ Originally written as `113_studio.sql` — renamed to 114 because
  `113_cost_model.sql` already exists on `origin/main` (not yet merged into this branch).
  Applied to the local dev DB (`npm run migrate:file`); no GRANTs were needed because the
  `loloshop` app role created the tables itself (owns them), unlike a `pg_restore`'d table.
- **Tests:** `backend/test/studio.test.js`, 12/12 — pure `evaluateCaps`/`firstTitle`/
  `buildChatMessages`, plus `allowToolUser` on every branch that resolves without a DB hit
  (admin, an allowed staff type, an unrelated role, no user).
- **Verified live** against the real dev DB and the real SmartAPI key (not mocked): created a
  gpt and a claude conversation; GPT answered "مرحبا"; Claude self-identified as "Sonnet 5 من
  Anthropic" confirming the model mapping; sent an image with an attached photo and got a
  correct color read ("برتقالي محروق" for an RGB(200,100,50) swats); generated an image
  (`mode=image`, ~46s, saved PNG verified 1254×1254 and served 200 from `/uploads/studio/`);
  `GET /usage` aggregated the right per-user totals; access control confirmed on real requests
  — a tailor (wrong staff_type) 403s before the controller, a designer (allowed tool, not
  owner) 403s reading/writing another person's conversation, admin CAN read a non-owned
  conversation but CANNOT delete it (owner-only even for admin), `GET /usage` 403s for a
  non-admin.
- **Next:** the frontend half (`components/studio/StudioTool.tsx`, `lib/studio.ts`, pages at
  `/staff/studio` · `/design-support/studio` · `/admin/studio`, sidebar link) — not started.

---

---
Older entries (2026-06 → 2026-09): `docs/PROGRESS-archive.md`.
