# Filed — say it, it gets filed

A voice-first planner PWA. Tap the mic and say what you want to do; Filed parses the
phrase and puts it in the right tray with the target, date and rhythm you said.

- **Habits** — recurring intentions, with progress, streaks and a target.
  “I want to read 20 pages of book everyday” → Habit **Read book**, 20 pages, every day.
- **Tasks** — one-off to-dos with an optional due date and time.
  “call mom tomorrow at 6pm” → Task **Call mom**, tomorrow at 6 PM.
- **Notes** — anything you want kept as spoken.
  “note: gift ideas for Sam” → Note **Gift ideas for Sam**.

It also understands follow-up commands once things exist:

| Say | What happens |
| --- | --- |
| “read 20 pages of book everyday” | New daily habit: Read book, 20 pages |
| “go to the gym every monday and thursday” | Weekly habit on Mon & Thu |
| “run 5 km three times a week” | Weekly habit, 5 km three times a week |
| “meditate 10 minutes every morning” | Daily habit with an 8 AM nudge time |
| “pay rent every month on the 1st” | Monthly habit on the 1st |
| “log 10 pages” / “I read 10 pages of the book” | Logs progress on the habit that tracks pages |
| “mark taxes done” | Completes the matching open task |

## Try it

Open the preview, then either:

1. Tap the round mic button in the dark panel and speak (desktop: press <kbd>Space</kbd>),
   or
2. Type the same sentence into “Or type it” and press Enter, or
3. Click one of the example chips.

Everything is filed immediately (with **Undo** in the toast). Turn on **Review before
filing** to check or change the tray, title, target, repeat days, date and time first.

## Microphone & browser notes

- Speech recognition uses the browser’s `SpeechRecognition` / `webkitSpeechRecognition`
  API, so voice works in Chrome, Edge and Safari over https. Firefox does not expose it —
  typing is parsed by the exact same parser.
- In Chrome, speech recognition is processed by the browser’s speech service (Google),
  so it needs a connection; the rest of the app keeps working offline.
- When the page is opened in a sandboxed preview without a microphone, the mic button
  explains that and typing remains available. Everything else works the same.
- The waveform reactivates to real microphone level when the browser allows an
  `AnalyserNode` on the mic stream; otherwise it falls back to an animated pattern.

## PWA

- `public/manifest.webmanifest` — installable, standalone, themed, with maskable icons.
- `public/sw.js` — caches the app shell (installable and usable offline); API calls stay
  network-only and are handled by the store’s outbox.
- `public/icons/` — 192/512 PNGs, a maskable 512 and an Apple touch icon.

Install: on Android/desktop Chrome use the install icon in the address bar (or the
**Install app** button that appears in the header when the browser offers it); on iOS
Safari use Share → Add to Home Screen.

## Architecture

| File | Role |
| --- | --- |
| `src/worker.ts` | Worker API (`/api/state`, `/api/ops`, `/api/health`) + static assets |
| `wrangler.jsonc` | Worker + assets + D1 binding (`DB`) |
| `public/index.html` | App shell: voice deck (left) and desk (right) |
| `public/css/styles.css` | Styling, responsive layout, motion, reduced-motion support |
| `public/js/parser.js` | Natural-language parser, schedule/progress/streak helpers |
| `public/js/store.js` | Local-first store (localStorage cache + outbox + sync) |
| `public/js/app.js` | UI rendering, mic handling, draft editing, toasts, PWA hooks |

### Data & privacy

- Each browser generates its own private **space id** (`localStorage`); the API requires
  it in `X-Space-Id` and every row in D1 is keyed by it, so a shared deployment never
  mixes two people’s items.
- Items (`habits`, `tasks`, `notes`) and check-in `logs` are stored in D1 with a lazy
  `CREATE TABLE IF NOT EXISTS` on first request.
- Changes are applied locally first and queued as operations; they are flushed to
  `/api/ops` in batches and retried on reconnect / next visit. The header chip shows
  Saved, Syncing or Offline.

### Parsing cheat sheet

The parser in `public/js/parser.js` is pure and dependency-free:

- leading fillers: “I want to”, “I need to”, “remind me to”, “add a habit to”, “set a
  goal to”, “please” …
- quantities: digits or number words + units (pages, minutes, glasses, km, steps, reps, …)
- cadences: every day / everyday / daily / “3 times a week” / “twice a week” /
  “every monday and thursday” / weekdays / weekends / every morning / every month on
  the 15th …
- dates & times: today, tonight, tomorrow, “in 3 days”, weekdays, “Jan 5”, “at 6pm”,
  “at noon” …
- intents: add (habit/task/note), log progress, mark done.

Run a quick check yourself with Node:

```bash
node --input-type=module -e "import('./public/js/parser.js').then(m => console.log(m.parseUtterance('I want to read 20 pages of book everyday')))"
```

## Development

```bash
npm install                 # not required for the Worker assets
npx wrangler dev            # local Worker + D1 (or use the Freecode preview)
npx wrangler deploy         # publish Worker, assets and D1 binding
```

Schema (created automatically by the Worker):

```sql
CREATE TABLE IF NOT EXISTS items (
  space_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  amount REAL, unit TEXT, cadence TEXT, weekdays TEXT, monthday INTEGER,
  per_period REAL, reminder_time TEXT, due_date TEXT, raw_text TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (space_id, id)
);
CREATE TABLE IF NOT EXISTS logs (
  space_id TEXT NOT NULL, id TEXT NOT NULL, item_id TEXT NOT NULL, date TEXT NOT NULL,
  amount REAL NOT NULL DEFAULT 1, created_at TEXT NOT NULL, PRIMARY KEY (space_id, id)
);
```

The `PersonalOS-main/` folder is the unrelated WordPress plugin monorepo that was in
this workspace first; this app does not modify or depend on it.
# Lifeos
