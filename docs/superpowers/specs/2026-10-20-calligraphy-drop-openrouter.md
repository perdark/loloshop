# الخط — خطة ترك OpenRouter بدون ما نخسر الجودة (2026-10-20)

> **✅ OWNER ANSWER 2026-10-20: the reason is COST — «smartapi is like free».** Google-direct
> (Step 2 below) is therefore NOT the path: it costs the same as OpenRouter. The path is now:
>
> **SmartAPI first, Gemini only for the names SmartAPI cannot spell.**
> - Every name goes to SmartAPI (current local code: two passes + pixel spelling gate + script ornaments).
> - If the gate fails after its tries, OR the name passes a time budget → THAT name alone goes to
>   Gemini (OpenRouter, $0.067). Today `CALLIG_FALLBACK` only catches outages; extend it to
>   `ERR_SPELLING` and timeouts.
> - Target: OpenRouter drops from ~$40/month to a few dollars, and quality stays at Gemini's level,
>   because Gemini still catches the hard names.
>
> **Revised steps:**
> 1. Clean the tree. Same as Step 0, but the SmartAPI work is now the main line, not parked.
> 2. Benchmark (Step 1). **The Gemini baseline costs $0**: the golden names already have
>    designer-accepted Gemini plates in the local prod restore. Only SmartAPI runs, ~free.
> 3. Hybrid router: SmartAPI → on spelling failure / time budget → Gemini for that name.
>    Unit-tested with faked providers.
> 4. Measure on the 60 names, and on a 100-name rep batch:
>    - % of names that stay on SmartAPI
>    - projected $/month
>    - total minutes for the batch (SmartAPI runs ≤3 at a time at 200–510 s each, so a 100-name batch is ~2–3 h)
>    - style ✓/✗ by eye against the accepted plates.
> 5. Owner reviews `bench.html` and decides on shipping. Rollback = `CALLIG_PROVIDER=openrouter`.
>
> **Open owner questions:**
> - Is ~2–3 hours for a 100-name rep batch acceptable?
> - Should the designer's single «أعد التوليد» go straight to Gemini, for speed?
> - Risk to accept: SmartAPI is a reseller in front of Codex. It can vanish or change any day, so
>   OpenRouter stays as the safety net and is never removed.

**Rule for this whole plan: LOCAL ONLY.** No SSH, no prod `.env` edits, no deploy, no prod DB.
Shipping is a separate owner decision at the very end.

---

## 1. Where we really are (measured, not remembered)

| | Gemini 3.1 Flash Image via OpenRouter (**what prod runs**) | SmartAPI (`gpt-image-2-codex`, local only) |
|---|---|---|
| Live on prod? | **Yes** — `CALLIG_PROVIDER=openrouter`; 601 plates in the 7 days to 2026-10-20 | **No.** Deployed code, switched off |
| Accepted first try | **~88%** — 1,485 of 1,693 plates Aug→Sep had `reroll_count = 0` (local prod restore) | 9/14 · 11/14 · 12/15 on hard-name sets |
| Time per name | sheets of 10, ~1 min | **200–510 s per name** (10-16 run, with spelling gate), ≤3 in flight |
| Cost | **~$49 in 5.5 weeks ≈ $40/month** (sheet $40.71 + reroll $8.71) | ~$0.001–0.003 per name |
| Style | the shop's accepted look | single-line elegant script; owner already said «خطوط عادية» once |

So OpenRouter's whole calligraphy bill is about **$40 a month**. Saving money cannot be the main reason to take quality risk.

## 2. Why we kept failing (from PROGRESS + the experiments)

1. **No fixed test set.** Each change was judged on a new hand-picked 14 or 15 names, once, and then shipped. The prompt broke in opposite directions on two days in a row (09-14 and 09-15). There is no regression gate.
2. **We switched providers before the new one matched the old.** SmartAPI never reached Gemini's ~88% and is 5–8× slower, yet docs and memory said «SmartAPI only» for three weeks.
3. **Docs drifted from the real config.** PROGRESS, HANDOFF and memory all said SmartAPI; prod said `openrouter`. Nobody could tell what was live.
4. **We stacked fixes on a weak base**: two passes → script ornaments → pixel spelling gate → «ال» counter. Each was a real improvement, and all of them compensate for a model that "corrects" rare names.
5. **AI spelling readers** wasted sessions. They're settled now: judge by eye, or use the pixel gate.

## 3. The key fact this plan rests on

OpenRouter is only a **middleman**. The model that works is Google's `gemini-3.1-flash-image`, and Google sells it **directly** (Gemini API / AI Studio). The price is the same: $0.067 per 1K image, $0.101 per 2K. **Iraq is a supported region.**
→ "Drop OpenRouter" does **not** mean "drop the model that works". Same model + same prompts + same sheets = same quality by construction. Only the transport changes.

What it does NOT fix: if the reason to leave is **paying** (topping up), Google also needs a card on a Google Cloud billing account. ← **owner question 1.**

## 4. Plan — four steps, each with a pass/fail gate

### Step 0 — Clean the tree (no behaviour change)
- Split the current uncommitted changes:
  - attendance + staff page + `download.ts` → their own commits.
  - SmartAPI work (`plateSpelling.js`, `plateOrnaments.js` retune, `smartapi.js` gate) → park on branch `wip/smartapi-spelling-gate` so nothing is lost and none of it reaches `main`.
- Fix the drifted docs: the HANDOFF line, the PROGRESS entry and the memory note «SmartAPI is the only calligraphy source» → "prod = OpenRouter/Gemini".
- **Gate:** `git status` clean on the work branch; calligraphy tests green.

### Step 1 — Build the benchmark FIRST (the missing piece behind §2.1)
- `backend/scripts/callig-bench.js`
  - Calls the provider functions directly; **never writes the DB**.
  - Prints an estimated cost and refuses to run without `--yes`.
- Golden set `backend/test/fixtures/callig-golden.json`, ~60 lines taken from the local prod restore and the 10-16 manifest:
  - 20 easy names
  - 20 **hard** names (designer rerolled ≥3× — where every generator fails)
  - 10 with titles (المحلل / المترجمة / الأستاذة)
  - 5 long phrases
  - 5 cap / side.
- Output to `docs/experiments/<date>-<provider>/`:
  - the plates
  - `bench.html` — typed text beside each plate, providers side by side, with ✓/✗ buttons for **spelling** and **style** that export JSON
  - seconds and $ per name.
- Metrics: spelling-correct %, style-accepted %, p50/p95 seconds, **$ per accepted plate**.
- **Gate:** the harness re-scores the 10-16 SmartAPI set and gets 12/15, the same as the earlier hand count.
- **Standing rule from here on:** no provider or prompt change merges without a bench run linked in PROGRESS.

### Step 2 — Google-direct adapter (recommended path)
- `backend/lib/gemini.js`:
  - `generateImage`, `generateImageWithReference`, `complete` (text, for understand/suggest/photo).
  - `fetch` only, **zero npm deps** (the `npm audit` deploy gate).
  - Error codes mapped onto the existing `ERR_OPENROUTER_*` family, so the engine, the spend log and the credit-exhausted push behave the same.
- `calligraphyProvider.js`: new value `CALLIG_PROVIDER=google`. Sheets, crop and top-up are untouched (same model, same aspect ratios).
- Unit tests mirroring the existing OpenRouter fake-response tests.
- **Gate (bench, by eye):**
  - Google is within ±1 plate of OpenRouter on spelling AND style over the 60 lines.
  - Time is the same or better.
  - Cost per plate is the same or lower.

### Step 3 — "Never dark" fallback (optional, cheap)
- When every provider is down or out of credit: typeset the name (font) + `plateOrnaments.js` script marks, marked «خط مؤقت» so the designer knows.
- 100% spelling, instant, $0.
- It is NOT a replacement — the owner rejected the font look on 09-15. It only stops the workbench going dead.

### Step 4 — SmartAPI stays an experiment, not a provider
- It can return only by beating the bench bar from Step 2 (spelling, style AND p95 time at a 100-name rep batch).
- Until then, `wip/smartapi-spelling-gate` is where it lives.

## 5. Shipping (NOT part of this work — owner decision afterwards)
`GEMINI_API_KEY` + `CALLIG_PROVIDER=google` in the prod backend `.env`, with OpenRouter kept as `CALLIG_FALLBACK` for 2 weeks; then the OpenRouter key is removed. Rollback is one env line.

## 6. Owner decisions needed before Step 2
1. **Why leave OpenRouter — cost, paying/topping up, or outages?**
   - Cost → the gain is small (~$40/month total); SmartAPI is the only big saver and it fails the quality bar today.
   - Paying → Google needs a billing card too; check that first.
   - Outages → Google direct + the Step 3 fallback.
2. A Google AI Studio key with billing on, written by you into `backend/.env` locally (never in chat).
3. Bench spend: ~60 names × ~$0.02–0.07 ≈ **$2–4 per provider run**.

## Unverified (check before relying on it)
- Whether the Gemini **Batch API** (50% off) accepts image generation for this model. If it does, rep batches that aren't urgent could cost half.
