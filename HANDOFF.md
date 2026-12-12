# HANDOFF — LoloShop

Auto-loaded into every session via `@HANDOFF.md` in `CLAUDE.md` — keep it **under 150 lines**.
Only what is still actionable. History → `docs/HANDOFF-archive.md` (top entry = the full pre-trim
snapshot, 2026-12-12). Invariants that bit us → **`docs/LANDMINES.md`** (grep it for the table,
route or feature you are about to touch). Per-task log → `PROGRESS.md` (older: `docs/PROGRESS-archive.md`).

## الآن  (updated 2026-12-12)

- **`origin/main` = `606b827`** — xmas/new-year theme (`a7dd139`) + atomic `mv .next` in
  `scripts/deploy.sh` (`ec42001`) + Next 16.4.6. Deployed 2026-12-03 per PROGRESS; **not re-checked
  on the server this session** (no SSH). Pushing `main` auto-deploys to prod.
- **Season theme** runs itself: `site_settings.season_theme = auto` → on 15/12, off 7/1 (Baghdad).
  Switch at `/admin` → «الموقع». Owner still owes the hatted logo (`design/newyear-2027/PROMPTS.md`).
- **Also live on main (per PROGRESS, not re-verified):** rep-deadline lock (`ab7efb4`), retail
  booking lock switch (`ca9387a`), design-desk without approval + «لولو» answering (`a9c3818`),
  paged production line, studio images on JPEG/gpt-6-luna.
- **Repo cleanup 2026-12-12:** 55 merged local + 15 merged remote branches deleted, local `main`
  fast-forwarded, the `loloshop-xmas` worktree removed, every unmerged branch pushed to origin.
  Docs trimmed on branch `chore/repo-cleanup` (this file).

### Unmerged branches — all on origin, none merged (decide per branch, never bulk-merge)

| Branch | What it holds |
|---|---|
| `feat/callig-smartapi-hybrid` | SmartAPI→Gemini calligraphy hybrid (time budget + real abort, reroll switch, routing log), 64-name golden bench, pixel spelling gate, ornament tuning (wip). Also carries copies of 3 commits from `bench/claude-opus5`. |
| `bench/claude-opus5` | wip attendance buffered-punch stamping + 10-05 repair script; scroll-back fix and iOS share fix (both probably already on main under other hashes — diff before merging). |
| `feat/calligraphy-dst` | name image → DST embroidery file on the server; «الخط العربي» in the embroiderer menu. **Never tested on the machine.** Worktree `~/Desktop/_inbox/dstwork`. |
| `feat/design-helper-send` | monthly movements report + incentive/deduction suggestion. Worktree `../loloshop-design`. 8 behind main. |
| `feat/package-profit` | profit = packages × net package profit (**migration 115 — number clashes with staff-engagement 115 on main; renumber before merging**). Worktree `../loloshop-costs`. |
| `feat/zkteco-adms-attendance` | device keys drive دخول/خروج/خروج مؤقت, الإذن removed (`ffcb0ce`) — the one K40 commit not deployed. |
| `fix/package-checkout-group` | retail package = one order (three pieces in one checkout group). Worktree `.claude/worktrees/bold-leavitt-562141`. |
| `fix/shelf-and-queue-price` | sash shelf holds many students; admin list shows order cost; designer queue instant search. Old (2026-08-24) — check against main. |
| `revert-masterful-diacritics` | reverts «masterful diacritics» in the calligraphy prompt (owner: «هذا خط عادي»). Check whether still wanted. |
| `wip/attendance-late-departure` | one stash-like wip commit from 2026-09-06. Probably dead. |
| `feat/retail-booking-lock` | only a docs commit left; the feature itself is on main. Safe to delete after a look. |
| `feat/wholesaler-fullset-order` | 0 unique patches vs main — safe to delete. |

Remote-only branches nobody has looked at: `claude/caligraph-white-images-install-8jd6wi`,
`claude/mobile-sash-editor-whiteboard-ux-18WQ7`, `fix/rc1-vip-showcase-purchase`.
Stash `stash@{0}` (WIP on the deleted `ai-assistant` branch) is still in the repo.

### Next task
Pick which unmerged branch ships next (owner call). Candidates with real value: the calligraphy
hybrid, package-profit (after renumbering its migration), the DST export (needs a machine test).

### Open risks (carried from the old handoff — still believed true, not re-verified 2026-12-12)
- 🔓 **OTP bypass on indefinitely** — `OTP_DEGRADED_UNTIL=always` since 2026-08-17. Turn it off when
  the WhatsApp provider is healthy.
- 🛡️ **No Cloudflare in front of the VPS** (free tier, ~20 min, decided but not done).
- 💾 **No off-site DB copy beyond the Telegram backups**; **loloshop media (`/uploads`) is not backed
  up at all.** Last laptop dump in `~/Desktop/_private/loloshop-db/` is from 2026-08-25 — restore it
  on the server, not the laptop (pg_dump format 1.16).
- 🔑 Rotate `STAFF_PORTAL_KEY` if the laptop `.env` value matches prod.
- 📱 Before every iOS submission raise `MARKETING=` in `codemagic.yaml`. Codemagic has no trigger —
  builds are started by hand.
- 🎨 SmartAPI answered «no image tool» for gpt-6-luna/sol on 2026-11-30 — the studio on prod may be
  down. Check before promising studio images.

## Known traps (the ones that bite every session — full list in `docs/LANDMINES.md`)

1. **Shared box.** Prod is `169.58.114.255`, the same 8 GB VPS as RevoArt and khatuna; RevoArt's
   `supabase-caddy` owns :80/:443 and fronts LoloShop. Ask before any SSH; never touch Caddy,
   `docker` or `ufw` without the owner.
2. **Only three path prefixes reach Express** (`/api`, `/uploads`, `/iclock`). The proxy config is
   not in this repo — a new prefix 404s into Next.js until the Caddyfile is changed.
3. **Prod frontend reads `.env.local`, not `.env`.** Server-only vars: `pm2 restart loloshop-web
   --update-env`. `NEXT_PUBLIC_*` needs a rebuild.
4. **Migration numbers collide** between parallel sessions — check `db/migrations/` on `main` and
   every open branch before picking a number.
5. **Calligraphy plate writes `order_items.plate_image_url`, never `customer_image_url`** — that
   mix-up wiped 255 student photos once.
6. **Never `toISOString()` a `date` column** — prod runs Europe/Berlin; dates come back shifted.
7. **Tests:** from `backend/` run `node --test test/*.test.js` (no `npm test`; bare forms misbehave
   on Node 26). A couple of tests flap on clean `main` — re-run alone before blaming your change.
8. **Next 16 dev server OOMs on this laptop**; one dev server at a time, kill by port, never
   `pkill -f "next dev"`.
9. **`frontend/public/dev-login.html` / `dev-token-tmp.json` must never be committed.**
10. **`pg_dump` as the app DB user fails on prod** — take backups as the postgres superuser (see
    LANDMINES).
