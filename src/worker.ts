/**
 * Filed — voice-first planner API.
 * Each browser gets a private "space" id; all rows are keyed by it, so a
 * published app never mixes one person's notes with another's.
 */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

type Json = Record<string, unknown>;

const SPACE_RE = /^[A-Za-z0-9_-]{8,64}$/;
const KINDS = new Set(["habit", "task", "note"]);
const CADENCES = new Set(["daily", "weekly", "monthly", "once"]);

let schemaReady: Promise<void> | null = null;

function ensureSchema(db: D1Database): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.batch([
        db.prepare(
          `CREATE TABLE IF NOT EXISTS items (
            space_id TEXT NOT NULL,
            id TEXT NOT NULL,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            amount REAL,
            unit TEXT,
            cadence TEXT,
            weekdays TEXT,
            monthday INTEGER,
            per_period REAL,
            reminder_time TEXT,
            due_date TEXT,
            raw_text TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            archived INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (space_id, id)
          )`
        ),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS logs (
            space_id TEXT NOT NULL,
            id TEXT NOT NULL,
            item_id TEXT NOT NULL,
            date TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            PRIMARY KEY (space_id, id)
          )`
        ),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_items_space ON items(space_id)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_logs_space_item ON logs(space_id, item_id)`),
      ]);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

function str(v: unknown, max = 500): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  return t.slice(0, max);
}

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function intOrNull(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : Math.round(n);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

interface ItemRow {
  id: string;
  kind: string;
  title: string;
  amount: number | null;
  unit: string | null;
  cadence: string | null;
  weekdays: number[] | null;
  monthday: number | null;
  per_period: number | null;
  reminder_time: string | null;
  due_date: string | null;
  raw_text: string | null;
  created_at: string;
  updated_at: string;
  archived: number;
}

interface LogRow {
  id: string;
  item_id: string;
  date: string;
  amount: number;
  created_at: string;
}

async function readState(db: D1Database, space: string) {
  const [items, logs] = await db.batch<ItemRow | LogRow>([
    db
      .prepare(
        `SELECT id, kind, title, amount, unit, cadence, weekdays, monthday, per_period,
                reminder_time, due_date, raw_text, created_at, updated_at, archived
         FROM items WHERE space_id = ? ORDER BY created_at ASC`
      )
      .bind(space),
    db
      .prepare(`SELECT id, item_id, date, amount, created_at FROM logs WHERE space_id = ? ORDER BY created_at ASC`)
      .bind(space),
  ]);
  const itemRows = (items.results || []) as ItemRow[];
  const logRows = (logs.results || []) as LogRow[];
  return {
    items: itemRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      amount: r.amount,
      unit: r.unit,
      cadence: r.cadence,
      weekdays: r.weekdays ? safeJson(r.weekdays) : null,
      monthday: r.monthday,
      perPeriod: r.per_period,
      reminderTime: r.reminder_time,
      dueDate: r.due_date,
      rawText: r.raw_text,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      archived: Boolean(r.archived),
    })),
    logs: logRows.map((l) => ({
      id: l.id,
      itemId: l.item_id,
      date: l.date,
      amount: l.amount,
      createdAt: l.created_at,
    })),
  };
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function applyOps(db: D1Database, space: string, ops: unknown[]): Promise<number> {
  const stmts: D1PreparedStatement[] = [];
  const nowIso = new Date().toISOString();

  for (const raw of ops) {
    if (!raw || typeof raw !== "object") continue;
    const op = raw as Json;
    const type = op.type;

    if (type === "upsertItem" && op.item && typeof op.item === "object") {
      const it = op.item as Json;
      const id = str(it.id, 80);
      const kind = str(it.kind, 20);
      const title = str(it.title, 300);
      if (!id || !kind || !KINDS.has(kind) || !title) continue;
      const weekdaysArr = Array.isArray(it.weekdays)
        ? it.weekdays.map((d) => Math.round(Number(d))).filter((d) => d >= 0 && d <= 6)
        : null;
      const cadenceRaw = str(it.cadence, 20);
      const cadence = cadenceRaw && CADENCES.has(cadenceRaw) ? cadenceRaw : kind === "habit" ? "daily" : "once";
      const createdAt = str(it.createdAt, 40) || nowIso;
      stmts.push(
        db
          .prepare(
            `INSERT INTO items (space_id, id, kind, title, amount, unit, cadence, weekdays, monthday,
                                per_period, reminder_time, due_date, raw_text, created_at, updated_at, archived)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(space_id, id) DO UPDATE SET
               kind = excluded.kind, title = excluded.title, amount = excluded.amount, unit = excluded.unit,
               cadence = excluded.cadence, weekdays = excluded.weekdays, monthday = excluded.monthday,
               per_period = excluded.per_period, reminder_time = excluded.reminder_time,
               due_date = excluded.due_date, raw_text = excluded.raw_text,
               updated_at = excluded.updated_at, archived = excluded.archived`
          )
          .bind(
            space,
            id,
            kind,
            title,
            num(it.amount),
            str(it.unit, 40),
            cadence,
            weekdaysArr && weekdaysArr.length ? JSON.stringify(weekdaysArr) : null,
            intOrNull(it.monthday),
            num(it.perPeriod),
            str(it.reminderTime, 10),
            str(it.dueDate, 12),
            str(it.rawText, 1000),
            createdAt,
            str(it.updatedAt, 40) || nowIso,
            it.archived ? 1 : 0
          )
      );
    } else if (type === "deleteItem") {
      const id = str(op.id, 80);
      if (!id) continue;
      stmts.push(db.prepare(`DELETE FROM logs WHERE space_id = ? AND item_id = ?`).bind(space, id));
      stmts.push(db.prepare(`DELETE FROM items WHERE space_id = ? AND id = ?`).bind(space, id));
    } else if (type === "upsertLog" && op.log && typeof op.log === "object") {
      const lg = op.log as Json;
      const id = str(lg.id, 80);
      const itemId = str(lg.itemId, 80);
      const date = str(lg.date, 12);
      const amount = num(lg.amount);
      if (!id || !itemId || !date || amount === null || amount <= 0) continue;
      stmts.push(
        db
          .prepare(
            `INSERT INTO logs (space_id, id, item_id, date, amount, created_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(space_id, id) DO UPDATE SET item_id = excluded.item_id, date = excluded.date,
               amount = excluded.amount, created_at = excluded.created_at`
          )
          .bind(space, id, itemId, date, amount, str(lg.createdAt, 40) || nowIso)
      );
    } else if (type === "deleteLog") {
      const id = str(op.id, 80);
      if (!id) continue;
      stmts.push(db.prepare(`DELETE FROM logs WHERE space_id = ? AND id = ?`).bind(space, id));
    }
  }

  if (stmts.length) await db.batch(stmts);
  return stmts.length;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    if (url.pathname === "/api/health") {
      return json({ ok: true, service: "filed" });
    }

    if (!env.DB) return json({ error: "Database binding DB is missing." }, 500);

    const space = request.headers.get("x-space-id") || "";
    if (!SPACE_RE.test(space)) {
      return json({ error: "Missing or invalid X-Space-Id header." }, 400);
    }

    try {
      await ensureSchema(env.DB);

      if (url.pathname === "/api/state" && request.method === "GET") {
        const state = await readState(env.DB, space);
        return json(state);
      }

      if (url.pathname === "/api/ops" && request.method === "POST") {
        let body: Json;
        try {
          body = (await request.json()) as Json;
        } catch {
          return json({ error: "Body must be JSON." }, 400);
        }
        const ops = Array.isArray(body.ops) ? body.ops : [];
        if (ops.length > 200) return json({ error: "Too many operations in one batch (max 200)." }, 413);
        const applied = await applyOps(env.DB, space, ops);
        const state = await readState(env.DB, space);
        return json({ applied, ...state });
      }

      return json({ error: "Not found." }, 404);
    } catch (err) {
      return json({ error: "Server error.", detail: err instanceof Error ? err.message : String(err) }, 500);
    }
  },
};
