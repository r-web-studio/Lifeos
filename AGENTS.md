# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## What is in this workspace

- `Filed` (root): a voice-first planner PWA — Worker (`src/worker.ts`) + static assets
  (`public/`) + D1 binding `DB` (`wrangler.jsonc`). See `README.md` for the full tour.
- `PersonalOS-main/`: a WordPress plugin monorepo that was unzipped from
  `PersonalOS-main.zip`. It is unrelated to Filed; leave it untouched unless the user asks
  about it. `PersonalOS-main.zip` is the original archive (keep unless asked to delete).

## Filed conventions to keep

- **Voice goes through the browser's `SpeechRecognition`/`webkitSpeechRecognition`**
  (Chrome/Edge/Safari, https). There is no server-side speech service. Typing into
  “Or type it” and the example chips use the same `parseUtterance()` parser. Keep the
  typed path working — previews and Firefox have no speech API.
- **Parsing lives in `public/js/parser.js`** and is pure/dependency-free (run it in Node
  with `node --input-type=module`). Do not move parse logic into `app.js`.
- **Data is camelCase in JSON** (`perPeriod`, `reminderTime`, `dueDate`, `rawText`,
  `createdAt`, `updatedAt`, logs use `itemId`). D1 columns stay snake_case; `src/worker.ts`
  maps both ways in `readState()` / `applyOps()`. Keep client and worker in sync.
- **Items are keyed by a per-browser space id** (`localStorage`, header `X-Space-Id`,
  validated by `SPACE_RE` in the worker). Every D1 row has `space_id`; never query
  without it.
- **Local-first store** (`public/js/store.js`): mutations update memory + localStorage
  cache and push ops to an outbox; `flush()` POSTs `/api/ops` in batches (idempotent
  upserts) and the server snapshot wins once flushed. Pending ops queued during a
  request are replayed locally. `pull()` GETs `/api/state` on load/focus/reconnect.
- **App state**: `draft` (review-mode ticket) is separate from `store`. Filing path is
  `processText()` → `parseUtterance()` → intent `add` goes to `openDraft()` (review
  toggle on) or `autoFile()`, intents `log` / `complete` resolve against existing items
  via `titleSimilarity()`/units and log through `store.logProgress()`.
- **Habit semantics**: amount habits (`amount` + `unit`) log the remaining amount to
  complete a period; count habits (`amount: null`, `perPeriod`) log one check-in per
  tap. `progressFor()` multiplies `amount × perPeriod` for weekly/monthly targets and
  uses `isHabitDueOn()` for scheduled weekdays/monthday. `scheduleLine()` joins parts
  with commas (no middle dots); `pluralUnit()` special-cases `glass → glasses`.
- **Service worker** (`public/sw.js`) precaches the shell only; `/api/*` is never cached
  (network-only, store handles offline). Bump `CACHE` when shell assets change
  materially. `_headers` pins `sw.js`, `/` and `index.html` to no-cache.
- **Preview checks**: each `check_preview` run has fresh browser storage, so script the
  whole flow (create → log → complete) in one call. The clock formats as “8 AM”, not
  “8:00 AM”. The space id in preview persists in dev storage per browser profile.
- Build/verify: `preview` compiles the Worker and serves `public/`. `compute` job can run
  `node --input-type=module --check < public/js/app.js` and Node parser tests; `unzip`
  is not in the Worker shell (use a compute job when needed). Linux compute can be
  flaky — retry once, then continue with source checks.

## Personal OS monorepo (`personalOS-main/`) — live in preview

- It is a pnpm monorepo: `apps/web` (Next.js 15 + Prisma), `apps/bot` (grammy,
  dry mode without `BOT_TOKEN`/`TELEGRAM_USER_ID`), `packages/db` (Prisma/PostgreSQL),
  `packages/core` (zod + helpers, 87 Vitest tests). The `personalOS-main.zip` archive is
  the original download; `personalOS-main/` is the working copy.
- **Never install `node_modules` / run builds inside the workspace** — it breaks the
  workspace snapshot ("file review could not be saved"). The preview command
  `bash personalOS-main/scripts/preview.sh` syncs source to `/home/ubuntu/runtime/personalOS-main`
  (outside the workspace), where deps, `.next`, the Prisma generated client and the
  PostgreSQL 15 cluster (`/home/ubuntu/runtime/pgdata`, port 5432) live.
- `personalOS-main/.env` holds `DATABASE_URL` (local trust auth, db `personal_os`) and a
  generated `AUTH_SECRET`; `scripts/preview.sh` loads it and runs `scripts/sync-env.mjs`
  before `db:push` + `next start` on `$PORT`. The bot's `.env.example` originally had
  real-looking credentials — scrubbed to placeholders; never paste real ones.
- Verify in the VM: `pnpm -r typecheck`, `pnpm --filter @personal-os/core test`,
  `pnpm build` (runtime dir), and `node apps/web/smoke-test.mjs` (10/10 checks; spawns
  its own server on port 3009, cleans up its user). `check_preview` is not available in
  VM mode — use curl against 127.0.0.1:3000.
- To rebuild after source edits: copy changed files to the runtime app, run `pnpm build`
  there (or delete `apps/web/.next/BUILD_ID` and restart the preview), then restart preview.
- **Preview-embedding auth:** the Freecode preview panel embeds the app from another site,
  so `SameSite=Lax` cookies are dropped by browsers there (register succeeds, then
  `/dashboard` bounces to `/login`). `src/lib/auth/session.ts` uses `SameSite=None; Secure`
  in production (delete uses the same attributes), and `src/middleware.ts` rejects
  cross-origin mutating `/api/*` requests (Origin header must match the host) as the CSRF
  guard that `SameSite=None` gives up. `AuthForm` verifies `/api/auth/me` after
  login/register and explains how to open the preview in its own tab if cookies are
  blocked, then does a full `window.location.assign()` to avoid stale router state.
- **Service worker:** the root Filed PWA registered `/sw.js` at scope `/` on this same
  preview host and cached Next RSC responses cache-first. `apps/web/public/sw.js` is a
  self-retiring worker (clears caches, unregisters, reloads clients) and
  `src/components/ServiceWorkerCleanup.tsx` (in the root layout) unregisters any worker
  and clears Cache Storage on load. Don't add caching service workers to this app.
- **SSR**: `ThemeProvider` must render `{children}` on the server (default theme, stored
  theme applied in an effect) so pages ship real HTML and never blank-flash; the settings
  page reads `config.theme`/`config.accent` from context directly. Don't use
  `useSearchParams()` in components on `/login` or `/register` (it disables SSR of that
  subtree) — `AuthForm` reads `?next=` from `window.location.search` on submit.
- **Workspace restarts wipe `/home/ubuntu/runtime`** (deps, build, PostgreSQL data). After
  a restart `preview.sh` re-bootstraps (apt install PostgreSQL + install + Next build,
  roughly 90 s) and port 3000 is not listening until it finishes — that is the usual cause
  of "preview isn't responding" right after the workspace wakes. To keep user data,
  `preview.sh` dumps the database every 15 s to `personalOS-main/.data/db-snapshot.sql`
  (gitignored, workspace-persisted) and restores it whenever the fresh DB has zero users.
- A session cookie whose user no longer exists (e.g. after a DB reset) used to loop
  `/login` ↔ `/dashboard`; `(app)/layout.tsx` now redirects to `GET /api/auth/logout`,
  which clears the cookie and returns a **relative** `Location: /login`. Route handlers
  behind the preview proxy see `req.url` as `0.0.0.0:3000`, so never build absolute
  redirect URLs from `req.url` there — send relative Locations (server `redirect()` and
  middleware already do).
- Pitfall: if the app "works" over curl but the user reports the opposite, check
  third-party-cookie/iframe and stale-service-worker causes before app logic; browser-like
  hydration can be checked with jsdom installed in `/home/ubuntu/runtime/tools` (outside
  the workspace).

## PersonalOS notes (only if asked)

WordPress plugins: `packages/*` (Notes, TODO, AI Chat, Stuff, Readwise Sync, Evernote
Sync) built on Knowledge; legacy monolith is root `personalos.php` + `modules/` +
`src-chatbot/`. Two ZIP symlinks were flattened into real copies on import:
`CLAUDE.md` → copy of `AGENTS.md`, `.claude/skills` → copy of `.agents/skills`.
