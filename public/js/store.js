/**
 * Filed — local-first store with a tiny outbox.
 * State is cached in localStorage so the app opens instantly and works
 * offline. Every change is appended to an outbox of operations and flushed
 * to the Worker API (D1) when a connection is available.
 */
import { dateKey } from "./parser.js";

const SPACE_KEY = "filed.space.v1";
const CACHE_KEY = "filed.cache.v1";
const OUTBOX_KEY = "filed.outbox.v1";

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const val = JSON.parse(raw);
    return val ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked — app still works in memory */
  }
}

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getSpaceId() {
  let id = null;
  try {
    id = localStorage.getItem(SPACE_KEY);
  } catch {
    /* ignore */
  }
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = "sp-" + uid();
    try {
      localStorage.setItem(SPACE_KEY, id);
    } catch {
      /* ignore */
    }
  }
  return id;
}

export const store = {
  spaceId: getSpaceId(),
  items: [],
  logs: [],
  outbox: [],
  status: "loading", // loading | syncing | synced | offline | error
  loaded: false,
  listeners: new Set(),
  _flushing: false,
  _again: false,

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  },

  emit() {
    for (const fn of this.listeners) {
      try {
        fn(this);
      } catch (err) {
        console.error(err);
      }
    }
  },

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.emit();
  },

  loadLocal() {
    const cache = readJSON(CACHE_KEY, null);
    if (cache && cache.spaceId === this.spaceId) {
      this.items = Array.isArray(cache.items) ? cache.items : [];
      this.logs = Array.isArray(cache.logs) ? cache.logs : [];
    }
    const outbox = readJSON(OUTBOX_KEY, null);
    if (outbox && outbox.spaceId === this.spaceId) {
      this.outbox = Array.isArray(outbox.ops) ? outbox.ops : [];
    }
    this.loaded = true;
  },

  persist() {
    writeJSON(CACHE_KEY, { spaceId: this.spaceId, items: this.items, logs: this.logs });
    writeJSON(OUTBOX_KEY, { spaceId: this.spaceId, ops: this.outbox });
  },

  queue(op) {
    this.outbox.push(op);
    this.persist();
  },

  /* ------------------------------ mutations ----------------------------- */

  addItem(draft) {
    const nowIso = new Date().toISOString();
    const item = {
      id: uid(),
      kind: draft.kind || "task",
      title: draft.title || "Untitled",
      amount: draft.amount ?? null,
      unit: draft.unit ?? null,
      cadence: draft.cadence || (draft.kind === "habit" ? "daily" : "once"),
      weekdays: draft.weekdays ?? null,
      monthday: draft.monthday ?? null,
      perPeriod: draft.perPeriod ?? null,
      reminderTime: draft.reminderTime ?? null,
      dueDate: draft.dueDate ?? null,
      rawText: draft.rawText ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
      archived: false,
    };
    this.items.push(item);
    this.queue({ type: "upsertItem", item });
    this.emit();
    this.flush();
    return item;
  },

  updateItem(id, patch) {
    const item = this.items.find((it) => it.id === id);
    if (!item) return null;
    Object.assign(item, patch, { updatedAt: new Date().toISOString() });
    this.queue({ type: "upsertItem", item: { ...item } });
    this.emit();
    this.flush();
    return item;
  },

  removeItem(id) {
    this.items = this.items.filter((it) => it.id !== id);
    this.logs = this.logs.filter((l) => l.itemId !== id);
    this.queue({ type: "deleteItem", id });
    this.persist();
    this.emit();
    this.flush();
  },

  restoreItem(item, logs = []) {
    this.items.push(item);
    logs.forEach((l) => {
      if (!this.logs.some((x) => x.id === l.id)) this.logs.push(l);
    });
    this.queue({ type: "upsertItem", item: { ...item } });
    logs.forEach((l) => this.queue({ type: "upsertLog", log: { ...l } }));
    this.persist();
    this.emit();
    this.flush();
  },

  logsFor(itemId) {
    return this.logs.filter((l) => l.itemId === itemId);
  },

  /** Adds a check-in. For tasks, a log means "completed". */
  logProgress(itemId, amount, date = dateKey(new Date())) {
    const item = this.items.find((it) => it.id === itemId);
    if (!item) return null;
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    if (item.kind === "task") {
      const existing = this.logs.find((l) => l.itemId === itemId);
      if (existing) return existing;
    }
    const log = { id: uid(), itemId, date, amount: amt, createdAt: new Date().toISOString() };
    this.logs.push(log);
    this.queue({ type: "upsertLog", log });
    this.persist();
    this.emit();
    this.flush();
    return log;
  },

  removeLog(logId) {
    const log = this.logs.find((l) => l.id === logId);
    if (!log) return null;
    this.logs = this.logs.filter((l) => l.id !== logId);
    this.queue({ type: "deleteLog", id: logId });
    this.persist();
    this.emit();
    this.flush();
    return log;
  },

  /* --------------------------------- sync -------------------------------- */

  async api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: {
        "content-type": "application/json",
        "x-space-id": this.spaceId,
        ...(options.headers || {}),
      },
      cache: "no-store",
    });
    if (!res.ok) {
      let detail = "";
      try {
        detail = (await res.json()).error || "";
      } catch {
        /* ignore */
      }
      throw new Error(detail || `Request failed (${res.status})`);
    }
    return res.json();
  },

  applyOpsLocally(ops) {
    for (const op of ops) {
      if (op.type === "upsertItem" && op.item) {
        const idx = this.items.findIndex((it) => it.id === op.item.id);
        if (idx >= 0) this.items[idx] = { ...this.items[idx], ...op.item };
        else this.items.push({ ...op.item });
      } else if (op.type === "deleteItem") {
        this.items = this.items.filter((it) => it.id !== op.id);
        this.logs = this.logs.filter((l) => l.itemId !== op.id);
      } else if (op.type === "upsertLog" && op.log) {
        const idx = this.logs.findIndex((l) => l.id === op.log.id);
        if (idx >= 0) this.logs[idx] = { ...op.log };
        else this.logs.push({ ...op.log });
      } else if (op.type === "deleteLog") {
        this.logs = this.logs.filter((l) => l.id !== op.id);
      }
    }
  },

  async flush() {
    if (this._flushing) {
      this._again = true;
      return;
    }
    if (!this.outbox.length) return;
    this._flushing = true;
    const batch = this.outbox.slice(0, 100);
    this.setStatus("syncing");
    try {
      const data = await this.api("/api/ops", { method: "POST", body: JSON.stringify({ ops: batch }) });
      const pending = this.outbox.slice(batch.length);
      // Trust the server's view, then replay anything queued while we waited.
      this.items = Array.isArray(data.items) ? data.items : this.items;
      this.logs = Array.isArray(data.logs) ? data.logs : this.logs;
      this.outbox = pending;
      if (pending.length) this.applyOpsLocally(pending);
      this.persist();
      this._flushing = false;
      if (this.outbox.length) {
        this.flush();
      } else {
        this.setStatus("synced");
      }
      this.emit();
    } catch (err) {
      this._flushing = false;
      this.persist();
      this.setStatus(navigator.onLine === false ? "offline" : "offline");
      this.emit();
    }
    if (this._again) {
      this._again = false;
      if (this.outbox.length) this.flush();
    }
  },

  async pull() {
    if (this.outbox.length) {
      await this.flush();
      if (this.outbox.length) return; // still offline
    }
    if (navigator.onLine === false) {
      this.setStatus("offline");
      return;
    }
    this.setStatus("syncing");
    try {
      const data = await this.api("/api/state");
      this.items = Array.isArray(data.items) ? data.items : [];
      this.logs = Array.isArray(data.logs) ? data.logs : [];
      this.persist();
      this.setStatus("synced");
      this.emit();
    } catch (err) {
      this.setStatus("offline");
      this.emit();
    }
  },

  async init() {
    this.loadLocal();
    this.emit();
    if (navigator.onLine === false) {
      this.status = "offline";
      this.emit();
    } else {
      await this.pull();
    }
    window.addEventListener("online", () => {
      this.setStatus("syncing");
      this.pull();
    });
    window.addEventListener("offline", () => this.setStatus("offline"));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) this.pull();
    });
  },
};
