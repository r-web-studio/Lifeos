import {
  parseUtterance, coerceDraft, scheduleLine, progressFor, streakFor, isHabitDueOn, dateKey,
  formatAmount, pluralUnit, formatClock,
} from "./parser.js";
import { store } from "./store.js";

/* --------------------------------- helpers -------------------------------- */

const $ = (id) => document.getElementById(id);

/** Tiny element builder. User text always goes through textContent. */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "html") node.innerHTML = v; // only used with static icon strings
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "checked" || k === "disabled" || k === "hidden" || k === "selected") node[k] = Boolean(v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child && child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

const ICON_CHECK = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.3 4.3L19 7.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const ICON_BACK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 7 4 12l5 5M5 12h9a5 5 0 0 1 5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const BUCKET = { habit: "Habits", task: "Tasks", note: "Notes" };
const BUCKET_OF = { habit: "Habit", task: "Task", note: "Note" };
const WEEKDAY_LABELS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const WEEKDAY_INDEX = [1, 2, 3, 4, 5, 6, 0];
const STOP_WORDS = new Set(["the", "a", "an", "to", "of", "for", "and", "or", "my", "in", "on", "at", "with", "some", "i", "is", "it"]);

function round2(n) {
  return Math.round(n * 100) / 100;
}

function normalizeText(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function tokens(s) {
  return normalizeText(s).split(" ").filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function wordRootMatch(a, b) {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4) return false;
  return a.slice(0, 5) === b.slice(0, 5) || a.startsWith(b) || b.startsWith(a);
}

/** 0..1: how much of the spoken hint shows up in the item title. */
function titleSimilarity(title, hint) {
  const hintTokens = tokens(hint);
  if (!hintTokens.length) return 0;
  const titleTokens = tokens(title);
  if (!titleTokens.length) return 0;
  let hits = 0;
  for (const hw of hintTokens) {
    if (titleTokens.some((tw) => wordRootMatch(tw, hw))) hits++;
  }
  return hits / hintTokens.length;
}

/* ---------------------------------- toasts -------------------------------- */

const toastsBox = $("toasts");

function toast(message, { tone = "ok", actionLabel = null, onAction = null, timeout } = {}) {
  const node = h("div", { class: `toast toast-${tone}` });
  node.append(h("span", { class: "toast-msg", text: message }));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    node.classList.add("leaving");
    setTimeout(() => node.remove(), 200);
  };
  if (actionLabel && onAction) {
    const btn = h("button", { class: "toast-action", type: "button", text: actionLabel });
    btn.addEventListener("click", () => {
      onAction();
      close();
    });
    node.append(btn);
  }
  toastsBox.append(node);
  while (toastsBox.children.length > 3) toastsBox.firstElementChild.remove();
  const timer = setTimeout(close, timeout ?? (actionLabel ? 7000 : 4500));
}

/* ------------------------------ status & deck ------------------------------ */

const micStatus = $("micStatus");
const transcriptBox = $("transcriptBox");
const transcriptText = $("transcript");
const deck = $("deck");
const fabMic = $("fabMic");
const micBtn = $("micBtn");
const reviewToggle = $("reviewToggle");

function setStatus(text, tone = "idle") {
  micStatus.textContent = text;
  micStatus.dataset.tone = tone;
}

function showTranscript(text) {
  if (!text) {
    transcriptBox.hidden = true;
    transcriptText.textContent = "";
    return;
  }
  transcriptBox.hidden = false;
  transcriptText.textContent = text;
}

function isMobile() {
  return window.matchMedia("(max-width: 900px)").matches;
}

function openDeck() {
  deck.classList.add("open");
  document.body.classList.add("deck-open");
}

function closeDeck() {
  deck.classList.remove("open");
  document.body.classList.remove("deck-open");
}

/* ---------------------------------- draft --------------------------------- */

const draftBox = $("draftBox");
const draftTitle = $("draftTitle");
const draftSummary = $("draftSummary");
const draftDetails = $("draftDetails");
const draftAmount = $("draftAmount");
const draftUnit = $("draftUnit");
const draftCadence = $("draftCadence");
const draftWeekdays = $("draftWeekdays");
const draftDate = $("draftDate");
const draftTime = $("draftTime");
const fieldAmount = $("fieldAmount");
const fieldCadence = $("fieldCadence");
const fieldWeekdays = $("fieldWeekdays");
const fieldDate = $("fieldDate");
const fieldTime = $("fieldTime");

let draft = null;

function buildWeekdayChips() {
  draftWeekdays.textContent = "";
  for (const wd of WEEKDAY_INDEX) {
    const chip = h("button", {
      type: "button",
      class: "weekday-chip",
      dataset: { day: String(wd) },
      "aria-pressed": "false",
      text: WEEKDAY_LABELS[WEEKDAY_INDEX.indexOf(wd)],
    });
    chip.addEventListener("click", () => {
      if (!draft) return;
      const days = new Set(draft.weekdays || []);
      if (days.has(wd)) days.delete(wd);
      else days.add(wd);
      draft.weekdays = days.size ? [...days].sort((a, b) => a - b) : null;
      draft.perPeriod = draft.weekdays ? draft.weekdays.length : null;
      refreshDraft();
    });
    draftWeekdays.append(chip);
  }
}

function syncDraftInputs() {
  draftTitle.value = draft?.title || "";
  draftAmount.value = draft?.amount ?? "";
  draftUnit.value = draft?.unit ?? "";
  draftCadence.value = ["daily", "weekly", "monthly"].includes(draft?.cadence) ? draft.cadence : "daily";
  draftDate.value = draft?.dueDate ?? "";
  draftTime.value = draft?.reminderTime ?? "";
}

/** Update the bits of the draft panel that depend on `draft` without stealing focus. */
function refreshDraft() {
  if (!draft) return;
  for (const btn of draftBox.querySelectorAll(".kind-btn")) {
    const active = btn.dataset.kind === draft.kind;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
  const isHabit = draft.kind === "habit";
  const isTask = draft.kind === "task";
  fieldAmount.hidden = !isHabit;
  fieldCadence.hidden = !isHabit;
  fieldWeekdays.hidden = !(isHabit && draft.cadence === "weekly");
  fieldDate.hidden = !isTask;
  fieldTime.hidden = !(isHabit || isTask);

  for (const chip of draftWeekdays.querySelectorAll(".weekday-chip")) {
    const day = Number(chip.dataset.day);
    const on = Boolean(draft.weekdays && draft.weekdays.includes(day));
    chip.classList.toggle("active", on);
    chip.setAttribute("aria-pressed", String(on));
  }

  const summary = scheduleLine(draft, new Date()) || "No schedule";
  draftSummary.textContent = draft.kind === "note"
    ? "Goes to Notes: kept exactly as you said it."
    : `Goes to ${BUCKET[draft.kind] || "Tasks"}: ${summary}`;
  draftSummary.dataset.kind = draft.kind;
}

function openDraft(parsed, message) {
  draft = coerceDraft({ ...parsed });
  if (draft.kind === "task" && !draft.dueDate) draft.dueDate = dateKey(new Date());
  if (draft.kind === "habit" && !["daily", "weekly", "monthly"].includes(draft.cadence)) draft.cadence = "daily";
  draftBox.hidden = false;
  transcriptBox.hidden = false;
  draftDetails.open = false;
  syncDraftInputs();
  refreshDraft();
  setStatus(message || "Check where it goes, then file it.", "working");
  if (isMobile()) openDeck();
  draftBox.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function closeDraft({ clearTranscript = false } = {}) {
  draft = null;
  draftBox.hidden = true;
  if (clearTranscript) showTranscript("");
}

function finalizeDraft() {
  const title = draftTitle.value.trim();
  if (!title) {
    draftTitle.focus();
    setStatus("Give it a title first.", "error");
    return null;
  }
  const out = { ...draft, title };
  const rawAmount = draftAmount.value.trim();
  const amountNum = rawAmount === "" ? null : Number(rawAmount);
  const unit = (draftUnit.value || "").trim().toLowerCase();

  if (out.kind === "habit") {
    out.amount = amountNum !== null && Number.isFinite(amountNum) && amountNum > 0 ? amountNum : null;
    out.unit = out.amount !== null ? unit || null : null;
    if (!["daily", "weekly", "monthly"].includes(out.cadence)) out.cadence = "daily";
    if (out.cadence === "weekly") {
      out.weekdays = out.weekdays && out.weekdays.length ? [...out.weekdays].sort((a, b) => a - b) : null;
      out.monthday = null;
      out.perPeriod = out.weekdays ? out.weekdays.length : out.perPeriod || 1;
      if (out.weekdays && out.perPeriod < out.weekdays.length) out.perPeriod = out.weekdays.length;
    } else if (out.cadence === "monthly") {
      out.weekdays = null;
      out.perPeriod = out.perPeriod || null;
    } else {
      out.weekdays = null;
      out.monthday = null;
      out.perPeriod = null;
    }
    out.dueDate = null;
    out.reminderTime = draftTime.value || null;
  } else if (out.kind === "task") {
    out.cadence = "once";
    out.amount = null;
    out.unit = null;
    out.weekdays = null;
    out.monthday = null;
    out.perPeriod = null;
    out.dueDate = draftDate.value || dateKey(new Date());
    out.reminderTime = draftTime.value || null;
  } else {
    out.kind = "note";
    out.cadence = "once";
    out.amount = null;
    out.unit = null;
    out.weekdays = null;
    out.monthday = null;
    out.perPeriod = null;
    out.dueDate = null;
    out.reminderTime = null;
  }
  return out;
}

/* ------------------------------ filing actions ----------------------------- */

function habitTarget(item) {
  const p = progressFor(item, store.logs, new Date());
  return p;
}

function progressText(item, suffix = true) {
  const p = habitTarget(item);
  const period = item.cadence === "daily" ? "today" : item.cadence === "weekly" ? "this week" : "this month";
  if (p.unit === "×") return `${formatAmount(p.done)} of ${formatAmount(p.target)}${suffix ? " " + period : ""}`;
  const unitLabel = p.unit ? " " + p.unit : "";
  return `${formatAmount(p.done)} of ${formatAmount(p.target)}${unitLabel}${suffix ? " " + period : ""}`;
}

/**
 * What a tap on the habit's check button logs.
 * Amount habits log whatever is left to hit the target (at least one unit);
 * count habits log one check-in.
 */
function remainingFor(item) {
  if (!item.amount) return 1;
  const p = progressFor(item, store.logs, new Date());
  const left = round2(p.target - p.done);
  return left > 0 ? left : item.amount;
}

function logHabit(item, amount) {
  const log = store.logProgress(item.id, amount);
  if (!log) return;
  const p = progressFor(item, store.logs, new Date());
  const amountLabel = item.amount ? `${formatAmount(amount)} ${pluralUnit(item.unit, amount)}` : "a check-in";
  const doneMsg = p.complete ? `Done for now — ${progressText(item)}.` : `${progressText(item)}.`;
  toast(`${item.title}: logged ${amountLabel}. ${doneMsg}`, {
    tone: p.complete ? "success" : "ok",
    actionLabel: "Undo",
    onAction: () => store.removeLog(log.id),
  });
  setStatus(`Logged ${amountLabel} to ${item.title}. ${doneMsg}`, "success");
}

function completeHabit(item) {
  const amount = remainingFor(item);
  const log = store.logProgress(item.id, amount);
  if (!log) return;
  const p = progressFor(item, store.logs, new Date());
  const amountLabel = item.amount ? `${formatAmount(amount)} ${pluralUnit(item.unit, amount)}` : "";
  toast(`${item.title}: ${amountLabel ? "logged " + amountLabel + ". " : ""}${progressText(item)}.`, {
    tone: "success",
    actionLabel: "Undo",
    onAction: () => store.removeLog(log.id),
  });
  setStatus(`${item.title} — ${progressText(item)}.`, "success");
}

function undoLastHabitCheck(item) {
  const logs = store.logsFor(item.id);
  const today = dateKey(new Date());
  let pool = logs.filter((l) => l.date === today);
  if (!pool.length && item.cadence === "weekly") pool = logs.filter((l) => sameWeekKey(l.date, today));
  if (!pool.length) return;
  pool.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  store.removeLog(pool[0].id);
}

function sameWeekKey(a, b) {
  const da = new Date(a + "T00:00:00");
  const db = new Date(b + "T00:00:00");
  const sa = new Date(da);
  sa.setDate(da.getDate() - da.getDay());
  const sb = new Date(db);
  sb.setDate(db.getDate() - db.getDay());
  return sa.getTime() === sb.getTime();
}

function fileDraft(manual = true) {
  const final = manual ? finalizeDraft() : draft;
  if (!final) return;
  const item = store.addItem(final);
  const summary = item.kind === "note" ? "" : scheduleLine(item, new Date());
  closeDraft();
  announceFiled(item, summary);
  if (isMobile() && !listening) closeDeck();
}

function announceFiled(item, summary) {
  const detail = summary ? `${item.title}, ${summary}` : item.title;
  toast(`Filed under ${BUCKET[item.kind]}: ${detail}.`, {
    tone: "success",
    actionLabel: "Undo",
    onAction: () => store.removeItem(item.id),
  });
  setStatus(`Filed under ${BUCKET[item.kind]}: ${detail}.`, "success");
}

function autoFile(parsed) {
  if (draft) closeDraft();
  const final = coerceDraft({ ...parsed });
  if (final.kind === "habit") {
    if (!["daily", "weekly", "monthly"].includes(final.cadence)) final.cadence = "daily";
    if (final.cadence === "weekly") {
      final.perPeriod = final.weekdays && final.weekdays.length ? Math.max(final.perPeriod || 0, final.weekdays.length) : final.perPeriod || 1;
    }
  }
  const item = store.addItem(final);
  const summary = item.kind === "note" ? "" : scheduleLine(item, new Date());
  announceFiled(item, summary);
  return item;
}

/* ----------------------------- intent resolution --------------------------- */

function handleLogIntent(parsed) {
  const habits = store.items.filter((it) => it.kind === "habit");
  const scored = [];
  for (const habit of habits) {
    const unitOk = habit.amount ? habit.unit === parsed.unit : habit.unit === null || habit.unit === parsed.unit;
    const sim = parsed.titleHint ? titleSimilarity(habit.title, parsed.titleHint) : 0;
    if (parsed.titleHint && sim === 0 && !unitOk) continue;
    if (!unitOk && sim < 0.5) continue;
    if (parsed.titleHint && sim === 0) continue;
    const p = progressFor(habit, store.logs, new Date());
    const dueToday = isHabitDueOn(habit, dateKey(new Date()));
    scored.push({ habit, score: sim * 5 + (unitOk ? 3 : 0) + (dueToday && !p.complete ? 2 : 0) + (p.complete ? 0 : 1) });
  }
  scored.sort((a, b) => b.score - a.score);
  if (scored.length) {
    const habit = scored[0].habit;
    const log = store.logProgress(habit.id, parsed.amount);
    const amountLabel = `${formatAmount(parsed.amount)} ${pluralUnit(parsed.unit, parsed.amount)}`;
    if (log) {
      const p = progressFor(habit, store.logs, new Date());
      const period = habit.cadence === "daily" ? "today" : habit.cadence === "weekly" ? "this week" : "this month";
      toast(`Logged ${amountLabel} to ${habit.title} — ${progressText(habit)}.`, {
        tone: p.complete ? "success" : "ok",
        actionLabel: "Undo",
        onAction: () => store.removeLog(log.id),
      });
      setStatus(`Logged ${amountLabel} to ${habit.title}. ${progressText(habit)}.`, p.complete ? "success" : "working");
      void period;
    }
    return;
  }
  // No habit tracks this yet: file it as a one-off task instead.
  if (parsed.fallback && parsed.fallback.ok) {
    const msg = `No habit tracks ${pluralUnit(parsed.unit, parsed.amount)} yet, so this went in as a task.`;
    const fb = { ...parsed.fallback, kind: "task", dueDate: dateKey(new Date()) };
    if (reviewToggle.checked) {
      openDraft(fb, msg + " Check it, then file it.");
    } else {
      autoFile(fb);
      setStatus(msg, "working");
    }
  } else {
    setStatus(`No habit tracks ${pluralUnit(parsed.unit, parsed.amount)} yet.`, "error");
  }
}

function handleCompleteIntent(parsed) {
  const hint = parsed.titleHint || "";
  const tasks = store.items.filter((it) => it.kind === "task" && !store.logsFor(it.id).length);
  const rankedTasks = tasks
    .map((task) => ({ task, sim: titleSimilarity(task.title, hint) }))
    .filter((x) => x.sim >= 0.5)
    .sort((a, b) => b.sim - a.sim);
  if (rankedTasks.length) {
    const task = rankedTasks[0].task;
    const log = store.logProgress(task.id, 1);
    toast(`Done: ${task.title}.`, {
      tone: "success",
      actionLabel: "Undo",
      onAction: () => log && store.removeLog(log.id),
    });
    setStatus(`Marked “${task.title}” done.`, "success");
    return;
  }
  const habits = store.items.filter((it) => it.kind === "habit");
  const rankedHabits = habits
    .map((habit) => ({ habit, sim: titleSimilarity(habit.title, hint) }))
    .filter((x) => x.sim >= 0.5)
    .sort((a, b) => b.sim - a.sim);
  if (rankedHabits.length) {
    const habit = rankedHabits[0].habit;
    const p = progressFor(habit, store.logs, new Date());
    if (p.complete) {
      setStatus(`${habit.title} is already complete — ${progressText(habit)}.`, "idle");
      return;
    }
    completeHabit(habit);
    return;
  }
  toast(`No open task or habit matches “${hint}”.`, { tone: "warn" });
  setStatus(`Nothing on your desk matches “${hint}”. Try the exact name, or say “add …” to create it.`, "error");
}

/* ------------------------------ text entry point --------------------------- */

function processText(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return;
  if (draft) closeDraft();
  showTranscript(text);
  const parsed = parseUtterance(text, new Date());
  if (!parsed.ok) {
    setStatus(parsed.error || "I could not understand that.", "error");
    return;
  }
  if (parsed.intent === "log") {
    handleLogIntent(parsed);
    return;
  }
  if (parsed.intent === "complete") {
    handleCompleteIntent(parsed);
    return;
  }
  if (reviewToggle.checked) {
    openDraft(parsed, "Select or review the destination, then file it.");
  } else {
    autoFile(parsed);
  }
}

/* ----------------------------------- mic ---------------------------------- */

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let listening = false;
let speechFinal = "";
let speechInterim = "";
let speechErrored = false;

const canvas = $("wave");
const waveCtx = canvas.getContext("2d");
let waveRaf = 0;
let waveStart = 0;
let analyser = null;
let audioCtx = null;
let micStream = null;
let meterData = null;

const SR_ERRORS = {
  "not-allowed": "Microphone access is blocked. Allow the microphone for this site in your browser settings, or type below instead.",
  "service-not-allowed": "Microphone access is blocked by the browser. Allow it in site settings, or type below instead.",
  "no-speech": "I didn't catch anything. Tap the mic and speak a little closer.",
  "audio-capture": "No microphone was found. Check that one is connected, or type below instead.",
  network: "Speech recognition needs an internet connection in this browser. Type below instead.",
  "language-not-supported": "This browser does not recognize your language for speech. Type below instead.",
  "bad-grammar": "Speech recognition could not use its grammar. Type below instead.",
};

function updateMicSupportNote() {
  const note = $("micSupport");
  if (!SpeechRecognitionCtor) {
    note.textContent = "Voice input is not supported in this browser. Typing below is parsed exactly the same way.";
  } else if (!window.isSecureContext) {
    note.textContent = "Voice input needs a secure (https) page. Typing below is parsed the same way.";
  } else {
    note.textContent = "Speech is recognized by your browser. Your items stay in your own private space.";
  }
}

function stopMeter() {
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  analyser = null;
  meterData = null;
}

async function startMeter() {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) return;
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!listening) {
      stopMeter();
      return;
    }
    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(micStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.75;
    source.connect(analyser);
    meterData = new Uint8Array(analyser.frequencyBinCount);
  } catch {
    // Meter is optional — recognition keeps working without it.
    stopMeter();
  }
}

function resizeWaveCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(200, canvas.clientWidth || 320);
  const hgt = canvas.clientHeight || 44;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hgt * dpr);
  }
}

function drawWave(now) {
  resizeWaveCanvas();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.width;
  const H = canvas.height;
  waveCtx.clearRect(0, 0, W, H);
  const bars = 28;
  const gap = W / bars;
  const barW = Math.max(2 * dpr, gap * 0.34);
  const t = (now - waveStart) / 1000;

  let energy = 0;
  if (analyser && meterData) {
    analyser.getByteFrequencyData(meterData);
    let sum = 0;
    for (let i = 0; i < 40; i++) sum += meterData[i];
    energy = Math.min(1, sum / (40 * 150));
  }

  for (let i = 0; i < bars; i++) {
    const center = Math.abs(i - (bars - 1) / 2) / ((bars - 1) / 2); // 1 at edges, 0 center
    const envelope = Math.cos((center * Math.PI) / 2);
    let amp;
    if (listening) {
      const wobble = Math.sin(t * 5.2 + i * 0.72) * 0.35 + Math.sin(t * 2.3 + i * 1.31) * 0.25 + 0.45;
      const reactive = energy > 0 ? 0.25 + energy * 1.9 * wobble : wobble;
      amp = Math.max(0.06, Math.min(1, reaction(reactive, envelope)));
    } else {
      amp = 0.08 + 0.04 * envelope;
    }
    const bh = Math.max(3 * dpr, amp * envelope * H * 0.86 + 2 * dpr * envelope);
    const x = i * gap + (gap - barW) / 2;
    const y = (H - bh) / 2;
    waveCtx.fillStyle = listening ? "#ff3d6e" : "rgba(74, 93, 102, 0.35)";
    waveCtx.beginPath();
    const r = barW / 2;
    waveCtx.roundRect(x, y, barW, bh, Math.min(r, bh / 2));
    waveCtx.fill();
  }
  if (listening) waveRaf = requestAnimationFrame(drawWave);
}

function reaction(v, envelope) {
  return v * (0.35 + envelope * 0.85);
}

function startWave() {
  waveStart = performance.now();
  cancelAnimationFrame(waveRaf);
  waveRaf = requestAnimationFrame(drawWave);
}

function stopWave() {
  cancelAnimationFrame(waveRaf);
  waveRaf = 0;
  drawWave(performance.now());
}

function setRecordingUi(on) {
  document.body.classList.toggle("is-listening", on);
  micBtn.setAttribute("aria-pressed", String(on));
  micBtn.setAttribute("aria-label", on ? "Stop listening" : "Start listening");
  if (on) startWave();
}

function startListening() {
  if (!SpeechRecognitionCtor) {
    setStatus("Voice input isn't available in this browser. Type below — it parses the same way.", "error");
    $("typeInput").focus();
    return;
  }
  if (!window.isSecureContext) {
    setStatus("Voice input needs an https page. Type below — it parses the same way.", "error");
    $("typeInput").focus();
    return;
  }
  if (listening && recognition) {
    try {
      recognition.stop();
    } catch {
      /* ignore */
    }
    return;
  }
  closeDraft();
  speechFinal = "";
  speechInterim = "";
  speechErrored = false;
  showTranscript("");
  try {
    recognition = new SpeechRecognitionCtor();
  } catch {
    setStatus("Voice input could not start in this browser. Type below instead.", "error");
    return;
  }
  recognition.lang = navigator.language || "en-US";
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    listening = true;
    setRecordingUi(true);
    setStatus("Listening… speak naturally, then pause.", "listening");
    startMeter();
  };

  recognition.onresult = (event) => {
    speechInterim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const chunk = result[0] ? result[0].transcript : "";
      if (result.isFinal) speechFinal += chunk;
      else speechInterim += chunk;
    }
    const live = (speechFinal + " " + speechInterim).trim();
    if (live) showTranscript(live);
  };

  recognition.onerror = (event) => {
    const code = event.error || "unknown";
    if (code === "aborted") return;
    speechErrored = true;
    const msg = SR_ERRORS[code] || `Voice input stopped (${code}). Type below instead.`;
    setStatus(msg, "error");
  };

  recognition.onend = () => {
    listening = false;
    setRecordingUi(false);
    stopMeter();
    const heard = speechFinal.trim();
    const live = heard || speechInterim.trim();
    if (heard) {
      speechInterim = "";
      processText(heard);
    } else if (!speechErrored) {
      if (live) {
        processText(live);
      } else {
        setStatus("I didn't catch anything. Tap the mic and speak a little closer.", "error");
      }
    }
  };

  try {
    recognition.start();
  } catch {
    listening = false;
    setRecordingUi(false);
    setStatus("Voice input is already busy in this tab. Wait a second and tap again.", "error");
  }
}

function stopListening() {
  if (recognition && listening) {
    try {
      recognition.stop();
    } catch {
      /* ignore */
    }
  }
}

/* --------------------------------- rendering ------------------------------- */

const syncChip = $("syncChip");
const syncText = $("syncText");
const deskTitle = $("deskTitle");
const deskSummary = $("deskSummary");
const todayList = $("todayList");
const todayEmpty = $("todayEmpty");
const todayCount = $("todayCount");
const habitsList = $("habitsList");
const habitsEmpty = $("habitsEmpty");
const habitsCount = $("habitsCount");
const tasksList = $("tasksList");
const tasksEmpty = $("tasksEmpty");
const tasksCount = $("tasksCount");
const notesList = $("notesList");
const notesEmpty = $("notesEmpty");
const notesCount = $("notesCount");

function resolveItem(id) {
  return store.items.find((it) => it.id === id) || null;
}

function taskDone(task) {
  return store.logsFor(task.id).length > 0;
}

function makeMeter(ratio, kind, label) {
  const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return h("div", {
    class: `meter meter-${kind}`,
    role: "progressbar",
    "aria-label": label,
    "aria-valuemin": "0",
    "aria-valuemax": "100",
    "aria-valuenow": String(pct),
  }, h("span", { class: "meter-fill", style: { width: pct + "%" } }));
}

function habitActionButton(item, { compact = false } = {}) {
  const p = progressFor(item, store.logs, new Date());
  if (p.complete) {
    return h("button", {
      type: "button",
      class: "check-btn done",
      dataset: { action: item.cadence === "daily" ? "undo-habit" : "undo-habit", id: item.id },
      "aria-label": `${item.title} is complete. Undo last check-in.`,
      html: ICON_CHECK,
    });
  }
  const left = round2(p.target - p.done);
  const amount = item.amount ? (left > 0 ? left : item.amount) : 1;
  const label = item.amount
    ? `${formatAmount(amount)} ${pluralUnit(item.unit, amount)}`
    : p.target > 1 ? "Check in" : "Mark done";
  return h("button", {
    type: "button",
    class: "check-btn",
    dataset: { action: "complete-habit", id: item.id },
    "aria-label": `Log progress for ${item.title}`,
    html: ICON_PLUS + (compact ? "" : `<span class="check-btn-label">${escapeText(label)}</span>`),
  });
}

function escapeText(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function streakLabel(item) {
  const s = streakFor(item, store.logs, new Date());
  if (!s) return "";
  const unit = item.cadence === "weekly" ? (s === 1 ? "week" : "weeks") : item.cadence === "monthly" ? (s === 1 ? "month" : "months") : s === 1 ? "day" : "days";
  return `${s} ${unit} in a row`;
}

function renderToday(now) {
  const today = dateKey(now);
  const habits = store.items.filter((it) => it.kind === "habit" && isHabitDueOn(it, today));
  const tasks = store.items.filter((it) => it.kind === "task");
  const dueTasks = tasks
    .filter((t) => !taskDone(t) && (!t.dueDate || t.dueDate <= today))
    .sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || "")) || String(a.reminderTime || "99").localeCompare(String(b.reminderTime || "99")));

  const habitTiles = habits
    .map((item) => ({ item, p: progressFor(item, store.logs, now) }))
    .sort((a, b) => Number(a.p.complete) - Number(b.p.complete));

  todayList.textContent = "";
  for (const { item, p } of habitTiles) {
    const li = h("li", { class: `today-item habit-tile${p.complete ? " is-complete" : ""}`, dataset: { id: item.id } });
    const left = h("div", { class: "tile-body" },
      h("div", { class: "tile-top" },
        h("span", { class: "tile-kind tag-habit", text: "Habit" }),
        h("span", { class: "tile-title", text: item.title }),
      ),
      h("div", { class: "tile-progress" },
        makeMeter(p.ratio, "habit", `${item.title}: ${progressText(item)}`),
        h("span", { class: "tile-meta", text: progressText(item) }),
      ),
    );
    const right = h("div", { class: "tile-side" }, habitActionButton(item));
    li.append(left, right);
    todayList.append(li);
  }

  for (const task of dueTasks) {
    const li = h("li", { class: "today-item task-tile", dataset: { id: task.id } });
    const overdue = task.dueDate && task.dueDate < today;
    li.append(
      h("button", {
        type: "button",
        class: "round-check task-check",
        dataset: { action: "toggle-task", id: task.id },
        "aria-label": `Mark ${task.title} done`,
        html: ICON_CHECK,
      }),
      h("div", { class: "tile-body" },
        h("span", { class: "tile-title", text: task.title }),
        h("span", { class: `tile-meta${overdue ? " overdue" : ""}`, text: taskMeta(task, now) }),
      ),
    );
    todayList.append(li);
  }

  const total = habitTiles.length + dueTasks.length;
  todayCount.textContent = total ? `${total} ${total === 1 ? "item" : "items"}` : "";
  todayEmpty.hidden = total > 0;
  if (store.items.length === 0) {
    todayEmpty.textContent = "Nothing filed yet. Tap the mic and say something like “read 20 pages of book everyday” — or type it on the left.";
  } else {
    todayEmpty.textContent = "Nothing due today. Say something like “walk 10,000 steps every day” and it will show up here.";
  }
}

function taskMeta(task, now) {
  return scheduleLine(task, now) || "Today";
}

function renderHabits(now) {
  const habits = store.items
    .filter((it) => it.kind === "habit")
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  habitsList.textContent = "";
  habitsCount.textContent = String(habits.length);
  habitsEmpty.hidden = habits.length > 0;
  for (const item of habits) {
    const p = progressFor(item, store.logs, now);
    const streak = streakLabel(item);
    const li = h("li", { class: `row row-habit${p.complete ? " is-complete" : ""}`, dataset: { id: item.id } });
    const meta = h("p", { class: "row-meta" },
      h("span", { text: scheduleLine(item, now) }),
      streak ? h("span", { class: "streak", text: streak }) : null,
    );
    li.append(
      habitActionButton(item, { compact: true }),
      h("div", { class: "row-body" },
        h("p", { class: "row-title", text: item.title }),
        meta,
        makeMeter(p.ratio, "habit", `${item.title}: ${progressText(item)}`),
      ),
      h("span", { class: "row-progress", text: item.amount ? `${formatAmount(p.done)}/${formatAmount(p.target)}` : `${formatAmount(p.done)}/${formatAmount(p.target)}` }),
      h("button", { type: "button", class: "row-del", dataset: { action: "delete-item", id: item.id }, "aria-label": `Delete ${item.title}`, html: ICON_X }),
    );
    habitsList.append(li);
  }
}

function renderTasks(now) {
  const tasks = store.items.filter((it) => it.kind === "task");
  const open = tasks
    .filter((t) => !taskDone(t))
    .sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")) || String(a.reminderTime || "99").localeCompare(String(b.reminderTime || "99")));
  const done = tasks
    .filter((t) => taskDone(t))
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  const today = dateKey(now);
  tasksList.textContent = "";
  tasksCount.textContent = String(open.length);
  tasksEmpty.hidden = tasks.length > 0;

  const addRow = (task, isDone) => {
    const overdue = !isDone && task.dueDate && task.dueDate < today;
    const li = h("li", { class: `row row-task${isDone ? " is-complete" : ""}`, dataset: { id: task.id } });
    li.append(
      h("button", {
        type: "button",
        class: `round-check task-check${isDone ? " done" : ""}`,
        dataset: { action: "toggle-task", id: task.id },
        role: "checkbox",
        "aria-checked": String(isDone),
        "aria-label": `${isDone ? "Reopen" : "Complete"} ${task.title}`,
        html: ICON_CHECK,
      }),
      h("div", { class: "row-body" },
        h("p", { class: "row-title", text: task.title }),
        h("p", { class: `row-meta${overdue ? " overdue" : ""}`, text: taskMeta(task, now) }),
      ),
      h("button", { type: "button", class: "row-del", dataset: { action: "delete-item", id: task.id }, "aria-label": `Delete ${task.title}`, html: ICON_X }),
    );
    tasksList.append(li);
  };
  open.forEach((t) => addRow(t, false));
  if (done.length) {
    tasksList.append(h("li", { class: "tray-divider", "aria-hidden": "true", text: `Done (${done.length})` }));
    done.forEach((t) => addRow(t, true));
  }
}

function renderNotes() {
  const notes = store.items
    .filter((it) => it.kind === "note")
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  notesList.textContent = "";
  notesCount.textContent = String(notes.length);
  notesEmpty.hidden = notes.length > 0;
  for (const note of notes) {
    let added = "";
    if (note.createdAt) {
      const d = new Date(note.createdAt);
      if (!Number.isNaN(d.getTime())) added = "Added " + d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }
    const li = h("li", { class: "row row-note", dataset: { id: note.id } });
    li.append(
      h("span", { class: "note-mark", "aria-hidden": "true" }),
      h("div", { class: "row-body" },
        h("p", { class: "row-title note-text", text: note.title }),
        added ? h("p", { class: "row-meta", text: added }) : null,
      ),
      h("button", { type: "button", class: "row-del", dataset: { action: "delete-item", id: note.id }, "aria-label": `Delete note: ${note.title}`, html: ICON_X }),
    );
    notesList.append(li);
  }
}

function renderSync() {
  const map = {
    loading: ["syncing", "Loading…"],
    syncing: ["syncing", "Syncing…"],
    synced: ["synced", "Saved"],
    offline: ["offline", "Offline — changes saved on this device"],
    error: ["offline", "Sync issue — changes saved on this device"],
  };
  const [state, label] = map[store.status] || map.loading;
  syncChip.dataset.state = state;
  syncText.textContent = label;
  syncChip.title = state === "offline" ? "Changes are stored on this device and sent to your space as soon as you are back online." : "Your items are stored in your own private space.";
}

function renderDeskHeader(now) {
  deskTitle.textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const hasAny = store.items.length > 0;
  if (!store.loaded) {
    deskSummary.textContent = "Loading your desk…";
    return;
  }
  if (!hasAny) {
    deskSummary.textContent = "A clear desk. Speak or type something and it lands in the right tray.";
    return;
  }
  const today = dateKey(now);
  const habitCount = store.items.filter((it) => it.kind === "habit" && isHabitDueOn(it, today)).length;
  const openTaskCount = store.items.filter((it) => it.kind === "task" && !taskDone(it)).length;
  const parts = [];
  if (habitCount) parts.push(`${habitCount} ${habitCount === 1 ? "habit" : "habits"}`);
  if (openTaskCount) parts.push(`${openTaskCount} open ${openTaskCount === 1 ? "task" : "tasks"}`);
  deskSummary.textContent = parts.length ? `On the desk: ${parts.join(" and ")}.` : "Everything is checked off for now.";
}

function render() {
  const now = new Date();
  renderSync();
  renderDeskHeader(now);
  renderToday(now);
  renderHabits(now);
  renderTasks(now);
  renderNotes();
}

/* ---------------------------------- events --------------------------------- */

// Desk actions (delegated)
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  const item = resolveItem(target.dataset.id);
  if (!item) return;
  if (action === "complete-habit") completeHabit(item);
  else if (action === "undo-habit") undoLastHabitCheck(item);
  else if (action === "toggle-task") {
    const existing = store.logsFor(item.id)[0];
    if (existing) {
      const log = store.removeLog(existing.id);
      setStatus(`Reopened: ${item.title}.`, "idle");
      void log;
    } else {
      const log = store.logProgress(item.id, 1);
      toast(`Done: ${item.title}.`, {
        tone: "success",
        actionLabel: "Undo",
        onAction: () => log && store.removeLog(log.id),
      });
      setStatus(`Done: ${item.title}.`, "success");
    }
  } else if (action === "delete-item") {
    const logs = store.logsFor(item.id).map((l) => ({ ...l }));
    const snapshot = { ...item };
    store.removeItem(item.id);
    toast(`Removed “${item.title}” from ${BUCKET[item.kind]}.`, {
      tone: "ok",
      actionLabel: "Undo",
      onAction: () => store.restoreItem(snapshot, logs),
    });
    setStatus(`Removed “${item.title}”.`, "idle");
  }
});

// Mic
micBtn.addEventListener("click", startListening);

// Mobile deck
fabMic.addEventListener("click", () => {
  openDeck();
  if (!draft) startListening();
});
$("deckClose").addEventListener("click", () => {
  stopListening();
  closeDeck();
});

// Type form
$("typeForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("typeInput");
  const value = input.value.trim();
  if (!value) {
    input.focus();
    return;
  }
  input.value = "";
  processText(value);
  if (isMobile() && !draft && !listening) closeDeck();
});

// Example chips
$("examplesList").addEventListener("click", (event) => {
  const chip = event.target.closest(".example-chip");
  if (!chip) return;
  processText(chip.dataset.text || chip.textContent);
});

// Draft kind switch
for (const btn of draftBox.querySelectorAll(".kind-btn")) {
  btn.addEventListener("click", () => {
    if (!draft) return;
    const kind = btn.dataset.kind;
    if (!["habit", "task", "note"].includes(kind)) return;
    const patch = { kind };
    if (kind === "task" && !draft.dueDate) patch.dueDate = dateKey(new Date());
    if (kind === "habit" && !["daily", "weekly", "monthly"].includes(draft.cadence)) patch.cadence = "daily";
    draft = coerceDraft(draft, patch);
    if (draft.kind === "habit" && draft.cadence !== "weekly") draft.weekdays = null;
    syncDraftInputs();
    refreshDraft();
  });
}

draftTitle.addEventListener("input", () => {
  if (draft) draft.title = draftTitle.value;
  refreshDraft();
});
draftAmount.addEventListener("input", () => {
  if (!draft) return;
  const raw = draftAmount.value.trim();
  draft.amount = raw === "" ? null : Number(raw);
  draft.unit = draft.unit || (raw !== "" ? draft.unit : null);
  refreshDraft();
});
draftUnit.addEventListener("input", () => {
  if (!draft) return;
  draft.unit = draftUnit.value.trim().toLowerCase() || null;
  refreshDraft();
});
draftCadence.addEventListener("change", () => {
  if (!draft) return;
  const cadence = draftCadence.value;
  draft.cadence = cadence;
  if (cadence === "weekly") {
    if (!draft.weekdays) draft.weekdays = null;
  } else if (cadence === "monthly") {
    draft.weekdays = null;
    draft.perPeriod = draft.monthday ? null : draft.perPeriod;
  } else {
    draft.weekdays = null;
    draft.monthday = null;
    draft.perPeriod = null;
  }
  refreshDraft();
});
draftDate.addEventListener("change", () => {
  if (!draft) return;
  draft.dueDate = draftDate.value || null;
  refreshDraft();
});
draftTime.addEventListener("change", () => {
  if (!draft) return;
  draft.reminderTime = draftTime.value || null;
  refreshDraft();
});
$("fileDraftBtn").addEventListener("click", () => fileDraft(true));
$("discardDraftBtn").addEventListener("click", () => {
  closeDraft({ clearTranscript: true });
  setStatus("Discarded. Tap the mic whenever you are ready.", "idle");
});

// Keyboard: Space toggles the mic when not typing; Escape stops listening or closes the sheet.
document.addEventListener("keydown", (event) => {
  const t = event.target;
  const typing = Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || (t.closest && t.closest("button, a, summary"))));
  if (event.code === "Space" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (!isMobile()) {
      event.preventDefault();
      startListening();
    }
  } else if (event.key === "Escape") {
    if (listening) stopListening();
    else if (draft) {
      closeDraft({ clearTranscript: true });
      setStatus("Discarded. Tap the mic whenever you are ready.", "idle");
    } else if (isMobile() && deck.classList.contains("open")) closeDeck();
  }
});

/* ------------------------------- PWA plumbing ------------------------------ */

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline shell is a progressive enhancement */
    });
  });
}

let deferredInstall = null;
const installBtn = $("installBtn");
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstall = event;
  installBtn.hidden = false;
});
installBtn.addEventListener("click", async () => {
  if (!deferredInstall) return;
  installBtn.hidden = true;
  deferredInstall.prompt();
  try {
    await deferredInstall.userChoice;
  } catch {
    /* ignore */
  }
  deferredInstall = null;
});
window.addEventListener("appinstalled", () => {
  installBtn.hidden = true;
  deferredInstall = null;
});

/* ----------------------------------- boot ---------------------------------- */

buildWeekdayChips();
updateMicSupportNote();
window.addEventListener("resize", () => {
  if (!listening) stopWave();
});
store.subscribe(render);
store.init();
stopWave();
