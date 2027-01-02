# Personal OS

A local-first personal dashboard: habits, tasks and notes, a dictafone that schedules what you say, prayer times for Uzbekistan, your own offline music playlist, and **Bill** — an AI companion for studies and life advice from the Islamic, dunya and akhirah perspectives.

## What's inside

- **Languages** — the whole app is available in **English, Russian and Uzbek**: switch with the EN / RU / UZ buttons on the sign-in page or in Settings. Dates, greetings, prayer names, the dictafone, settings and Bill's chat all follow the selected language, and Bill is told to answer in it.
- **Accounts** — create an account with name, email and password, or continue with Google once it is set up. Local passwords are salted and hashed with PBKDF2 (Web Crypto) and saved in this browser. Each account gets its own habits, tasks, notes, look, music and Bill chat.
- **Typed greeting** — after signing up or in, the app types "Good morning/afternoon/evening, <name>" before revealing the dashboard.
- **Dictafone** — tap the mic (Web Speech API in Chrome, Edge and Safari) and speak naturally. Every word appears in an editable box, and when you stop speaking (or press Schedule) the app shows a dark **"Here's everything I heard"** card that repeats the full transcript and lists every task, date and time it understood. Typing in the box works the same way where voice input is unavailable.
  - Example: `read 20 pages of books at tomorrow till 2015` → **Read 20 pages of books**, tomorrow at **20:15**, tag *learn*.
  - Understands (in English, Russian and Uzbek): today / tonight / tomorrow / day after tomorrow, weekdays ("on Friday", "next Monday"), "in 3 days", "next week", dates ("25 December", "1st of January", "3/1"), times ("at 6 pm", "till 2015", "at 20:15", "half past seven", "quarter to six", "noon", "midnight", "in the morning"), durations ("for 45 minutes", "for an hour") and several clauses in one breath ("… and …", "then", "also", new lines).
  - Each clause becomes a scheduled task (if it has a day or time), a plain task, or a note ("note that …", "remember that …"). Edit the text and press "Schedule this again" to replace the batch, or press Undo to remove it. Tasks show a due chip ("Tomorrow · 20:15", red when overdue) and are sorted with open scheduled tasks first.
  - The parser lives in `src/schedule.ts` and runs entirely on the device, so scheduling works offline. Heuristics: hours 1–8 without am/pm are read as evening unless you say "morning"; a day without a time defaults to 09:00 (today: the next full hour, or 09:00 if still ahead).
- **Bill** — an AI chat companion. Card in the dashboard, opens a chat drawer with saved history (per account, last 60 messages, in `localStorage`). Suggested prompts cover study planning, procrastination, conflict and tawakkul. Bill is instructed to:
  - help with studies step by step (explanations, plans, quizzes, small next steps);
  - answer personal situations from three labelled angles — **Islamic** (Qur'an, authentic Sunnah, mainstream scholarship), **Dunya** (practical worldly considerations) and **Akhirah** (what pleases Allah, intention, character, lasting reward) — then give one clear recommendation and a next step;
  - never invent verses, hadith or fatwas, say when it is unsure, not pose as a mufti/doctor/lawyer/therapist, and point to qualified people or emergency help for serious matters;
  - reply in the language chosen in the app (English, Russian or Uzbek), briefly and respectfully.
  Chat messages are sent through the server (`/api/chat`) so the API key never reaches the browser. Bill needs an internet connection; the rest of the app does not.
- **Prayer times** — all 14 regions of Uzbekistan, calculated on the device (Fajr 18°, Isha 15°, Hanafi Asr, UTC+5) in `src/prayer.ts`. Hijri date via the browser's Umm al-Qura calendar.
- **Looks** — six warm colour palettes — Linen (default: paper, forest green and terracotta), Forest, Sea, Rose, Sunset and Night — and four themes (Girih stars, Mihrab arches, Arabesque, Plain), per account. Themes are SVG masks in `public/patterns.css`.
- **Music** — add MP3, M4A, OGG, WAV, AAC, OPUS or FLAC files; stored in IndexedDB and played from a built-in player bar.
- **Offline** — `public/sw.js` caches the app shell, hashed bundle, fonts and icons on the first visit and skips `/auth/*` and `/api/*`. Fonts are self-hosted in `public/fonts`.
- **Google sign-in** (optional) — OAuth code flow; the browser only receives a verified name and email.

## Server side and secrets

`src/worker.ts` (Freecode Worker) and `public/_worker.js` (Cloudflare Pages, advanced mode) contain the same logic — **keep them in sync**.

| Name | Kind | Purpose |
| --- | --- | --- |
| `AI_API_KEY` | secret | Key for UnoRouter (unorouter.com → API Keys). Never put it in a file. |
| `AI_BASE_URL` | variable (optional) | OpenAI-compatible base URL. Defaults to `https://api.unorouter.com/v1`. |
| `AI_MODEL` | variable (optional) | Model id Bill should use. Defaults to `free-auto`, which picks a free UnoRouter model that has room. Any id from UnoRouter's models page works (e.g. a paid model, or one ending in `:free` — those allow about one request per minute). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | secrets | Google Cloud OAuth "Web application" client. |
| `SESSION_SECRET` | secret | Any long random string for signing the short-lived Google cookie. |

- `GET /api/chat/status` returns `{ configured, model }` so you can check that the key is wired.
- `POST /api/chat` accepts `{ messages, name, lang }` (`lang` is `en`, `ru` or `uz` and makes Bill reply in that language), keeps the last 16 turns / 4000 chars each, sends them to `{AI_BASE_URL}/chat/completions` (i.e. `https://api.unorouter.com/v1/chat/completions` by default) with a system prompt for Bill, and returns `{ reply }`. The key is sent as `Authorization: Bearer …` from the server only. Errors are returned as `{ error: 'not_configured' | 'upstream_auth' | 'upstream_model' | 'rate_limited' | 'upstream' | 'network' | 'timeout' | 'empty_reply' }`. Upstream calls time out after 45 seconds (`timeout`, HTTP 504).
- Newer reasoning-style models (`o…`, `gpt-5…`) get `max_completion_tokens` instead of `max_tokens`/`temperature`.
- Set secrets with the secure Project Secrets form (Freecode) or **Settings → Variables and Secrets** (Cloudflare Pages). If a key has been pasted into a chat, rotate it with the provider afterwards.

## Deploying to GitHub and Cloudflare Pages

1. **GitHub** — create a new repository and push this folder to it (`git init`, `git add .`, `git commit`, `git remote add origin …`, `git push -u origin main`), or upload the project ZIP through GitHub's "upload files".
2. **Cloudflare Pages** — dash.cloudflare.com → Workers & Pages → Create → Pages → **Connect to Git** → pick the repository. Build command `npm run build`, output directory `dist`. Vite copies `public/` (including `_worker.js`) into `dist/`, so Pages picks up the Functions automatically in advanced mode.
3. **Variables and Secrets** (Pages project → Settings):
   - Secrets: `AI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (Google ones only if you want Google sign-in).
   - Variables (optional): `AI_BASE_URL`, `AI_MODEL` only if you want a different model or router than the UnoRouter defaults (`https://api.unorouter.com/v1`, `free-auto`).
4. Redeploy after changing variables. For Google sign-in, add the redirect URI `https://<your-pages-domain>/auth/google/callback` to the Google OAuth client.
5. Visit `/api/chat/status` on the new site: `configured: true` means the key is present. Then open Bill and send a message.

Pushing to the GitHub repo publishes future updates automatically.

### Option B — straight to Cloudflare from your computer (no GitHub needed)

`wrangler.jsonc` is already set up as a Worker that serves `dist/` as static assets, so the same folder can be deployed with Wrangler:

```bash
npx wrangler login          # once, opens Cloudflare in your browser
npm run deploy              # builds dist/ and runs wrangler deploy
npx wrangler secret put AI_API_KEY          # paste the UnoRouter key when prompted
# optional, only for Google sign-in:
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
```

`wrangler.jsonc` names the Worker `personalos` (an existing "Hello world" Worker in the account), so this replaces that placeholder. The first deploy prints your site address (`https://personalos.<your-subdomain>.workers.dev`). Open `/api/chat/status` there — it should show `{"configured":true,"model":"free-auto"}` — and then talk to Bill. For Google sign-in, add `https://<your-site-address>/auth/google/callback` as a redirect URI in the Google Cloud console.

### Option C — Cloudflare Pages, direct upload from your computer

Cloudflare's docs recommend Workers Static Assets for new CLI deployments, but Pages direct upload still works with this project's `dist/` folder (it contains `_worker.js`, which Pages runs in advanced mode):

```bash
npx wrangler login
npm run deploy:pages        # builds, then: wrangler pages deploy dist --project-name=personal-os
```

The first run offers to create the `personal-os` Pages project (accept the default production branch, e.g. `main`). Then add secrets in the dashboard: Workers & Pages → your Pages project → **Settings → Variables and Secrets** → `AI_API_KEY` (encrypt) and repeat a deployment so the Worker picks it up. If you would rather not use the CLI, the same dashboard has **Create application → Pages → Drag and drop your files** and you can drop the `dist` folder there (`_worker.js` is supported by drag-and-drop too).

Docs: [Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/), [Pages Advanced Mode](https://developers.cloudflare.com/pages/functions/advanced-mode/), [Pages secrets](https://developers.cloudflare.com/pages/functions/bindings/#secrets).

## Notes

- Local accounts and data live in this browser only. Signing in on another device will not show the same data.
- Speech recognition in Chrome/Edge uses the browser's speech service and usually needs internet; typing in the Dictafone box and scheduling always work offline. Firefox has no speech recognition, so the mic button is disabled there and typing is used instead.
- The mic button first asks the browser for microphone permission (`getUserMedia`), so a blocked, missing, busy or embedded-window microphone gives a specific message instead of failing silently. Microphone access is not allowed inside an embedded preview iframe — open the site in its own browser tab and allow the microphone. Tapping the mic while listening finishes the note and schedules what was heard (even words the browser had not marked as final yet). A speech-language picker (English, Oʻzbekcha, Русский) sits beside the mic.
- Bill checks `GET /api/chat/status` when the chat opens: if the deployment has no key (or the chat route is missing), the drawer shows a notice with a "Check again" button and pauses the composer instead of letting messages fail. A local preview has no secret and no outbound network, so Bill only answers on the published site.
- `pnpm run typecheck` runs `tsc --noEmit` (strict) over `src/` using `tsconfig.json`; `vite.config.ts` allows the Freecode preview host from `FREECODE_PREVIEW_HOST` and uses `strictPort`. Start the preview with `pnpm exec vite --port ${PORT:-3000} --host 0.0.0.0` (not `pnpm run dev -- …`, which passes `--` to Vite and drops the port).
- Bill's replies are AI-generated and can be wrong; the UI says so. For binding religious rulings or serious personal matters, ask a qualified scholar or professional.
- Prayer times can differ by a minute or two from a local mosque calendar.
- `freecode.jsonc` keeps the workspace runtime setting; `wrangler.jsonc` defines the Worker entry, asset binding, `/auth/*` + `/api/*` routes and required secrets.

## Development

`npm install`, then `npm run dev` (Vite). `npm run build` produces `dist/`.
# Lifeos
