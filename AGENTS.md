# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## Decisions to keep

- Stack: React dashboard (Vite) in Freecode Cloud; Worker `src/worker.ts` + `wrangler.jsonc` for server routes; local-first data in localStorage/IndexedDB per account.
- Never put API keys in project files, env files, shell commands or chat replies. Bill's key is the secret `AI_API_KEY`; the provider is UnoRouter (unorouter.com, OpenAI-compatible at `https://api.unorouter.com/v1`; the user calls it "Uno Router"). Plain variables `AI_BASE_URL` and `AI_MODEL` override the built-in defaults (`https://api.unorouter.com/v1`, `free-auto`). Do not swap in OpenAI defaults. Free UnoRouter models allow about one request per minute; 429 maps to `rate_limited`.
- `src/worker.ts` and `public/_worker.js` (Cloudflare Pages advanced mode) hold the same `/auth/*` and `/api/chat*` logic — change both together.
- `public/sw.js` cache name must be bumped on releases (now `personal-os-v4`) and must keep skipping `/auth/` and `/api/`.
- Mic flow in `src/Dictafone.tsx`: `requestMic()` (getUserMedia) runs before SpeechRecognition so the real reason (blocked / embedded iframe / missing / busy mic) is shown; `stop()` lets `onend` commit final-or-interim words; only cancel/abort sets `stoppedRef`; sessions are guarded by `sessionRef`. Speech language is stored in `localStorage` key `personal-os-speech-lang`. Never re-hardcode `en-US`.
- Bill's drawer checks `/api/chat/status` on open and on "Check again"; when unavailable it shows `.bill-banner` and disables the composer. A preview without secrets shows this — expected, not a bug. Upstream fetch has a 45 s AbortController timeout → `{ error: 'timeout' }` 504.
- Commands: `pnpm run typecheck` (strict tsc, `tsconfig.json`), `pnpm run build`, `pnpm run deploy` (Worker `personalos`), `pnpm run deploy:pages`. Preview: `pnpm exec vite --port ${PORT:-3000} --host 0.0.0.0`; `vite.config.ts` sets `allowedHosts` from `FREECODE_PREVIEW_HOST`.
- `run_worker_first` in `wrangler.jsonc` covers `/auth/*` and `/api/*`.
- Dictation parsing lives in `src/schedule.ts` (pure, on-device); the Dictafone UI is `src/Dictafone.tsx`; Bill is `src/Bill.tsx`; chat storage key `personal-os-chat:<userId>`.
- Keep `max_tokens`/`temperature` for classic models and `max_completion_tokens` for `o…`/`gpt-5…` models in the chat proxy.
- The workspace `.git` has no remote and no GitHub credentials (GitHub MCP is not installed; Cloudflare MCP has no deploy tool). Pushing/deploying therefore needs the owner (download ZIP → GitHub upload or local git push → Cloudflare Pages/`wrangler`, or Freecode Publish). Target repo given by the owner: https://github.com/r-web-studio/Lifeos.git (public, default branch `main`).
