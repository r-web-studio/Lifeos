/**
 * Filed — natural language parser.
 * Turns spoken phrases into structured items:
 *   "I want to read 20 pages of book everyday"
 *     -> habit "Read book", 20 pages, every day
 *   "call mom tomorrow at 6pm"
 *     -> task "Call mom", due tomorrow, 18:00
 *   "log 10 pages"  -> progress for the habit that tracks pages
 *   "mark taxes done" -> completes a task
 * Pure ES module, no DOM or network access, so it can be unit-tested in Node.
 */

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_MAP = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6,
};
const MONTH_MAP = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3,
  may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7,
  september: 8, sep: 8, sept: 8, october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
};

const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const UNIT_GROUPS = [
  ["page", ["pages", "page", "pgs", "pg"]],
  ["minute", ["minutes", "minute", "mins", "min"]],
  ["hour", ["hours", "hour", "hrs", "hr"]],
  ["glass", ["glasses", "glass"]],
  ["cup", ["cups", "cup"]],
  ["km", ["kilometres", "kilometers", "kilometre", "kilometer", "kms", "km"]],
  ["mile", ["miles", "mile"]],
  ["step", ["steps", "step"]],
  ["rep", ["repetitions", "repetition", "reps", "rep"]],
  ["set", ["sets", "set"]],
  ["lap", ["laps", "lap"]],
  ["word", ["words", "word"]],
  ["chapter", ["chapters", "chapter", "chaps", "chap"]],
  ["liter", ["litres", "liters", "litre", "liter"]],
  ["pushup", ["push-ups", "push-ups", "pushups", "pushup", "press-ups", "pressups"]],
  ["pullup", ["pull-ups", "pullups", "pullup"]],
  ["squat", ["squats", "squat"]],
  ["situp", ["sit-ups", "situps", "situp"]],
  ["exercise", ["exercises", "exercise"]],
  ["problem", ["problems", "problem"]],
  ["lesson", ["lessons", "lesson"]],
  ["episode", ["episodes", "episode"]],
  ["verse", ["verses", "verse"]],
  ["paragraph", ["paragraphs", "paragraph"]],
  ["session", ["sessions", "session"]],
  ["calorie", ["calories", "calorie", "kcal", "cals", "cal"]],
  ["bottle", ["bottles", "bottle"]],
  ["dollar", ["dollars", "dollar", "bucks", "buck", "usd"]],
  ["euro", ["euros", "euro"]],
  ["pound", ["pounds", "pound", "gbp"]],
];
const UNIT_LOOKUP = new Map();
const UNIT_WORDS = [];
for (const [canonical, words] of UNIT_GROUPS) {
  for (const w of words) {
    if (!UNIT_LOOKUP.has(w)) {
      UNIT_LOOKUP.set(w, canonical);
      UNIT_WORDS.push(w);
    }
  }
}
UNIT_WORDS.sort((a, b) => b.length - a.length);
const UNIT_PATTERN = UNIT_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const NUM_PATTERN = "(?:\\d+(?:\\.\\d+)?|" + Object.keys(NUMBER_WORDS).join("|") + ")";

const LEADING_FILLERS = [
  /^(?:please|hey|ok(?:ay)?|so|um+|uh+|well)[,\s]+/i,
  /^(?:can you|could you|would you|will you)\s+/i,
  /^(?:i\s+would\s+like|i'd\s+like|i\s+would\s+love|i'd\s+love)\s+to\s+/i,
  /^i\s+(?:really\s+)?(?:want|wanna|need|plan|intend|have|gotta|got|am\s+going|'m\s+going|'m\s+gonna|am\s+gonna)\s+(?:to\s+)?/i,
  /^i\s+(?:should|must|will|'ll|want|wanna)\s+(?:to\s+)?/i,
  /^(?:gonna|going\s+to|gotta|got\s+to|gonna\s+go)\s+/i,
  /^(?:remind\s+me\s+to|remember\s+to|don'?t\s+forget\s+to|make\s+sure\s+(?:to|i)|be\s+sure\s+to)\s+/i,
  /^(?:set|create|make|add|new)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:reminder|goal|habit|task|todo|to-do|note|item|entry)\s*(?:to|:)?\s*/i,
  /^(?:add|create|make|put|new)\s+(?:a\s+|an\s+)?(?:reminder|goal|habit|task|todo|to-do|note|item|entry)\s*(?:to|:)?\s*/i,
  /^(?:track|start)\s+(?:a\s+)?(?:new\s+)?(?:habit|goal)\s*(?:to|:)?\s*/i,
  /^(?:todo|to-do|task|habit|reminder)\s*[:,-]\s*/i,
];

const TYPE_PREFIXES = [
  [/^(?:note|notes|memo|idea|jot(?:\s+down)?|remember\s+(?:this|that)|save\s+this)\b\s*[:,-]?\s*/i, "note"],
  [/^(?:habit|goal)\b\s*[:,-]\s*/i, "habit"],
  [/^(?:task|todo|to-do|reminder)\b\s*[:,-]\s*/i, "task"],
];
const NOTE_PREFIX = /^(?:note|notes|memo|idea|jot(?:\s+down)?|remember\s+(?:this|that)|save\s+this)\b\s*[:,-]?\s*/i;

const UNIT_GUARD = "(?!(?:\\s*(?:" + UNIT_PATTERN + "|days?|weeks?|months?|years?|times?|o'?clock|am|pm)\\b))";

/* ----------------------------- small helpers ----------------------------- */

function toNumber(token) {
  const t = String(token).toLowerCase();
  if (t in NUMBER_WORDS) return NUMBER_WORDS[t];
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function dateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function cleanTitle(text) {
  let t = " " + text + " ";
  t = t.replace(/\s+/g, " ");
  // remove dangling connectors left behind after stripping phrases
  for (let i = 0; i < 4; i++) {
    const before = t;
    t = t.replace(/\s(?:to|on|at|by|of|for|and|&|,|in|the|a|an)\s+(?=\s*$)/i, " ");
    t = t.replace(/^\s*(?:to|on|at|by|of|for|and|&|,|in)\s+/i, " ");
    t = t.replace(/\s(?:to|on|at|by|of|for|with|in)\s+(?=\s*(?:at|on|by|in)\s)/i, " ");
    if (t === before) break;
  }
  t = t.replace(/\s+/g, " ").trim();
  t = t.replace(/^[\s,;:.\-–—]+|[\s,;:.\-–—]+$/g, "");
  if (!t) return "";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function stripLeadingFillers(text) {
  let t = text.trim();
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 8) {
    changed = false;
    for (const re of LEADING_FILLERS) {
      const next = t.replace(re, "");
      if (next !== t) {
        t = next;
        changed = true;
      }
    }
  }
  return t;
}

/* ------------------------------- recurrence ------------------------------ */

function parseWeekdayList(listText) {
  const out = [];
  const re = /(sun|mon|tue|wed|thu|fri|sat)[a-z]*/gi;
  let m;
  while ((m = re.exec(listText))) {
    const wd = WEEKDAY_MAP[m[0].toLowerCase()];
    if (wd !== undefined && !out.includes(wd)) out.push(wd);
  }
  out.sort((a, b) => a - b);
  return out;
}

function detectRecurrence(work) {
  const rec = {
    found: false, cadence: null, weekdays: null, monthday: null,
    perPeriod: null, reminderTime: null, matched: [],
  };

  // "3 times a week", "twice a day", "5x per week"
  let m = work.match(new RegExp(`\\b(${NUM_PATTERN}|once|twice|thrice)\\s*(?:times|x)\\s*(?:a|per|each|every)\\s+(day|week|month)\\b`, "i"));
  if (!m) m = work.match(/\b(once|twice|thrice)\s+(?:a|per|each|every)\s+(day|week|month)\b/i);
  if (m) {
    const wordMap = { once: 1, twice: 2, thrice: 3 };
    const count = wordMap[(m[1] || "").toLowerCase()] ?? toNumber(m[1]) ?? 1;
    const period = m[2].toLowerCase();
    rec.found = true;
    rec.cadence = period === "day" ? "daily" : period === "week" ? "weekly" : "monthly";
    rec.perPeriod = count;
    rec.matched.push(m[0]);
  }

  // weekdays list: "every monday and thursday", "on mondays", "every weekday"
  let wm = work.match(/\b(?:every|each|on)\s+((?:sun|mon|tue|wed|thu|fri|sat)[a-z]*s?(?:(?:\s*,\s*|\s+and\s+|\s*&\s*)(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*s?)*)\b/i);
  if (!wm) wm = work.match(/\b((?:sun|mon|tue|wed|thu|fri|sat)[a-z]*s(?:\s*(?:,|and|&)\s*(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*s?)+)\b/i);
  if (wm) {
    const days = parseWeekdayList(wm[1]);
    if (days.length) {
      rec.found = true;
      rec.cadence = rec.cadence || "weekly";
      rec.weekdays = days;
      if (rec.perPeriod === null) rec.perPeriod = days.length;
      rec.matched.push(wm[0]);
    }
  } else if (/\b(?:every|each)\s+weekday\b/i.test(work)) {
    rec.found = true;
    rec.cadence = rec.cadence || "weekly";
    rec.weekdays = [1, 2, 3, 4, 5];
    rec.perPeriod = rec.perPeriod ?? 5;
    rec.matched.push(work.match(/\b(?:every|each)\s+weekday\b/i)[0]);
  } else if (/\b(?:every|each|on)\s+weekend\b/i.test(work)) {
    rec.found = true;
    rec.cadence = rec.cadence || "weekly";
    rec.weekdays = [0, 6];
    rec.perPeriod = rec.perPeriod ?? 2;
    rec.matched.push(work.match(/\b(?:every|each|on)\s+weekend\b/i)[0]);
  }

  const cadencePatterns = [
    ["daily", /\b(?:every\s*single\s+day|every\s*day|everyday|each\s+day|daily|once\s+a\s+day|a\s+day|per\s+day)\b/i],
    ["weekly", /\b(?:every\s*week|each\s+week|weekly|once\s+a\s+week|a\s+week|per\s+week)\b/i],
    ["monthly", /\b(?:every\s*month|each\s+month|monthly|once\s+a\s+month|a\s+month|per\s+month)\b/i],
  ];
  for (const [cadence, re] of cadencePatterns) {
    const hit = work.match(re);
    if (hit) {
      rec.found = true;
      if (!rec.cadence) rec.cadence = cadence;
      rec.matched.push(hit[0]);
    }
  }

  // "every morning" / "every night" -> daily with a sensible reminder time
  const timeOfDay = work.match(/\b(?:every|each)\s+(morning|afternoon|evening|night)\b/i);
  if (timeOfDay) {
    rec.found = true;
    if (!rec.cadence) rec.cadence = "daily";
    const times = { morning: "08:00", afternoon: "14:00", evening: "19:00", night: "21:00" };
    rec.reminderTime = rec.reminderTime || times[timeOfDay[1].toLowerCase()];
    rec.matched.push(timeOfDay[0]);
  }

  // "every month on the 15th"
  const monthday = work.match(/\b(?:every\s+month|monthly|each\s+month)\s+(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\b/i);
  if (monthday) {
    const d = Number(monthday[1]);
    if (d >= 1 && d <= 31) {
      rec.found = true;
      rec.cadence = "monthly";
      rec.monthday = d;
      rec.matched.push(monthday[0]);
    }
  }

  return rec;
}

/* ---------------------------------- time --------------------------------- */

function parseClock(hour, minute, meridiem) {
  let h = hour;
  const m = minute ?? 0;
  if (h > 23 || m > 59) return null;
  const mer = (meridiem || "").toLowerCase().replace(/\./g, "");
  if (mer === "am") {
    if (h === 12) h = 0;
  } else if (mer === "pm") {
    if (h < 12) h += 12;
  } else {
    // no meridiem: small hours in spoken plans ("at 6") usually mean evening
    if (h >= 1 && h <= 6) h += 12;
  }
  return `${pad2(h)}:${pad2(m)}`;
}

function detectTime(work) {
  let reminderTime = null;
  const removed = [];

  const named = work.match(/\b(?:at|by|around|before|after)?\s*(noon|midnight|midday)\b/i);
  if (named) {
    const w = named[1].toLowerCase();
    reminderTime = w === "midnight" ? "00:00" : "12:00";
    removed.push(named[0]);
  }

  if (!reminderTime) {
    const m = work.match(/\b(?:at|by|around|before|after)\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\b/i);
    if (m) {
      const after = work.slice(m.index + m[0].length);
      const isUnitNext = new RegExp("^\\s*(?:" + UNIT_PATTERN + ")\\b", "i").test(after);
      if (!isUnitNext) {
        const t = parseClock(Number(m[1]), m[2] ? Number(m[2]) : 0, m[3]);
        if (t) {
          reminderTime = t;
          removed.push(m[0]);
        }
      }
    }
  }
  if (!reminderTime) {
    const m = work.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
    if (m) {
      const t = parseClock(Number(m[1]), m[2] ? Number(m[2]) : 0, m[3]);
      if (t) {
        reminderTime = t;
        removed.push(m[0]);
      }
    }
  }
  // "tonight" / "this morning" also imply a time
  if (!reminderTime) {
    const tod = work.match(/\b(tonight|this\s+morning|this\s+afternoon|this\s+evening)\b/i);
    if (tod) {
      const times = { tonight: "20:00", morning: "08:00", afternoon: "14:00", evening: "19:00" };
      const key = tod[1].toLowerCase().replace("this ", "");
      reminderTime = times[key];
      removed.push(tod[0]);
    }
  }
  return { reminderTime, removed };
}

/* ---------------------------------- date --------------------------------- */

function weekdayOccurrence(now, weekday, forceNext) {
  const today = startOfDay(now);
  let delta = (weekday - today.getDay() + 7) % 7;
  if (delta === 0 && forceNext) delta = 7;
  return addDays(today, delta);
}

function detectDate(work, now) {
  const removed = [];
  let due = null;
  const take = (re, fn) => {
    const m = work.match(re);
    if (m) {
      removed.push(m[0]);
      const r = fn(m);
      if (r) due = r;
      return true;
    }
    return false;
  };

  if (/\btonight\b/i.test(work)) {
    due = startOfDay(now);
    removed.push("tonight");
  }

  if (!due) {
    take(/\b(?:the\s+)?day\s+after\s+tomorrow\b/i, () => addDays(startOfDay(now), 2));
  }
  if (!due) {
    take(/\b(?:tomorrow|tmrw|tmr|tomoz)\b/i, () => addDays(startOfDay(now), 1));
  }
  if (!due) {
    take(/\b(?:today|this\s+evening)\b/i, () => startOfDay(now));
  }
  if (!due) {
    take(/\bin\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(day|days|week|weeks|month|months)\b/i, (m) => {
      const n = toNumber(m[1]) ?? 1;
      const unit = m[2].toLowerCase();
      const d = startOfDay(now);
      if (unit.startsWith("day")) d.setDate(d.getDate() + n);
      else if (unit.startsWith("week")) d.setDate(d.getDate() + n * 7);
      else d.setMonth(d.getMonth() + n);
      return d;
    });
  }
  if (!due) {
    take(/\bnext\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i, (m) => weekdayOccurrence(now, WEEKDAY_MAP[m[1].toLowerCase()], true));
  }
  if (!due) {
    take(/\b(?:on|this|by|coming)?\s*(sunday|sun|monday|mon|tuesday|tues?|tue|wednesday|wed|thursday|thurs?|thu|friday|fri|saturday|sat)\b/i, (m) => {
      const wd = WEEKDAY_MAP[m[1].toLowerCase()];
      return wd === undefined ? null : weekdayOccurrence(now, wd, false);
    });
  }
  if (!due) {
    take(/\b(?:on\s+)?(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept?|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i, (m) => {
      const month = MONTH_MAP[m[1].toLowerCase()];
      const day = Number(m[2]);
      const d = new Date(now.getFullYear(), month, day);
      if (d.getTime() < startOfDay(now).getTime()) d.setFullYear(d.getFullYear() + 1);
      return d;
    });
  }
  if (!due) {
    take(/\bnext\s+week\b/i, () => addDays(startOfDay(now), 7));
  }
  if (!due) {
    take(/\bnext\s+month\b/i, () => {
      const d = startOfDay(now);
      d.setMonth(d.getMonth() + 1);
      return d;
    });
  }

  return { due, removed };
}

/* -------------------------------- quantity ------------------------------- */

function detectQuantity(work) {
  const re = new RegExp(`\\b(${NUM_PATTERN})\\s*(${UNIT_PATTERN})\\b(?:\\s+of\\b)?`, "i");
  const m = work.match(re);
  if (!m) return { amount: null, unit: null, removed: null, matchedText: null };
  const amount = toNumber(m[1]);
  const unit = UNIT_LOOKUP.get(m[2].toLowerCase()) || null;
  if (amount === null || unit === null) return { amount: null, unit: null, removed: null, matchedText: null };
  return { amount, unit, removed: m[0], matchedText: m[0].trim() };
}

/* ----------------------------- command intents --------------------------- */

function detectLogIntent(text, now) {
  // "log 10 pages", "log 20 minutes of reading", "I read 10 pages of the book"
  let body = text.trim();
  let explicit = false;
  const logPrefix = body.match(/^(?:log|logged|record|track)\b\s*[:\-]?\s*/i);
  if (logPrefix) {
    body = body.slice(logPrefix[0].length);
    explicit = true;
  }
  const verbed = body.match(/^(?:i\s+)?(?:just\s+)?(?:read|did|finished|completed|walked|ran|drank|wrote|studied|practiced|practised|exercised|swam|cycled|biked|meditated|cleaned|worked\s+out)\b\s*/i);
  if (!explicit && !verbed) return null;
  const afterVerb = verbed && !explicit ? body.slice(verbed[0].length) : body;
  const q = detectQuantity(afterVerb);
  if (q.amount === null || !q.unit) return null;
  // if it carries a recurring phrase it is a new habit, not a log
  const rec = detectRecurrence(text);
  if (rec.found && !explicit) return null;
  let rest = afterVerb.replace(q.removed, " ");
  rest = rest.replace(/^\s*of\b/i, " ");
  const titleHint = cleanTitle(rest)
    .replace(/^(?:the|my|a|an)\b\s*/i, "")
    .trim();
  return {
    intent: "log",
    amount: q.amount,
    unit: q.unit,
    titleHint: /^(?:today|now|just|so\s+far)$/i.test(titleHint) ? "" : titleHint,
    quantityText: q.matchedText,
    rawText: text,
    // If no habit matches, the app can still file this as a one-off task.
    fallback: buildAdd(text, now, { forceKind: "task", amountOverride: q.amount, unitOverride: q.unit, titleOverride: titleHint || null, skipStrips: true }),
  };
}

function detectCompleteIntent(text) {
  const m =
    text.match(/^mark\s+(.+?)\s+(?:as\s+)?(?:done|complete|completed|finished)\b/i) ||
    text.match(/^(.+?)\s+(?:is\s+)?(?:done|completed|finished)\b/i) ||
    text.match(/^check\s+off\s+(.+)$/i) ||
    text.match(/^tick\s+off\s+(.+)$/i);
  if (!m) return null;
  const hint = cleanTitle(m[1]);
  if (!hint) return null;
  return { intent: "complete", titleHint: hint, rawText: text };
}

/* --------------------------------- add ----------------------------------- */

function buildAdd(text, now, overrides = {}) {
  let work = text.trim();

  let forcedKind = overrides.forceKind || null;
  if (!forcedKind) {
    for (const [re, kind] of TYPE_PREFIXES) {
      const m = work.match(re);
      if (m) {
        forcedKind = kind;
        work = work.slice(m[0].length);
        break;
      }
    }
  }
  if (NOTE_PREFIX.test(work)) {
    forcedKind = forcedKind || "note";
    work = work.replace(NOTE_PREFIX, "");
  }
  work = stripLeadingFillers(work);

  // Notes keep their text almost untouched.
  if (forcedKind === "note") {
    return {
      ok: true,
      intent: "add",
      kind: "note",
      title: cleanTitle(work) || cleanTitle(text),
      amount: null, unit: null, cadence: "once", weekdays: null, monthday: null, perPeriod: null,
      reminderTime: null, dueDate: null, rawText: text, quantityText: null,
      schedule: { kind: "note" },
    };
  }

  // Recurrence
  const rec = detectRecurrence(work);
  for (const piece of [...rec.matched].sort((a, b) => b.length - a.length)) {
    work = work.replace(piece, " ");
  }
  let cadence = rec.cadence;
  let weekdays = rec.weekdays;
  let monthday = rec.monthday;
  let perPeriod = rec.perPeriod;
  let reminderTime = rec.reminderTime;

  // Time (on the remaining text)
  const timeRes = detectTime(work);
  for (const piece of timeRes.removed) work = work.replace(piece, " ");
  reminderTime = reminderTime || timeRes.reminderTime;

  // Date
  const dateRes = detectDate(work, now);
  for (const piece of dateRes.removed) work = work.replace(piece, " ");
  const due = dateRes.due;

  // Quantity
  let amount = overrides.amountOverride ?? null;
  let unit = overrides.unitOverride ?? null;
  let quantityText = null;
  if (amount === null) {
    const q = detectQuantity(work);
    if (q.amount !== null) {
      amount = q.amount;
      unit = q.unit;
      quantityText = q.matchedText;
      work = work.replace(q.removed, " ");
      // "read 20 pages of book" -> "read book"; "drink 8 glasses of water" -> "drink water" handled by regex
      work = work.replace(/^\s*of\b/i, " ");
    }
  }

  // Decide the kind
  let kind;
  if (forcedKind) kind = forcedKind;
  else if (rec.found) kind = "habit";
  else if (due) kind = "task";
  else kind = amount !== null ? "habit" : "task";

  if (kind === "habit") {
    cadence = cadence || "daily";
  } else if (kind === "task") {
    cadence = "once";
    weekdays = null;
    monthday = null;
    perPeriod = null;
  }

  let title = cleanTitle(overrides.titleOverride || work);
  // "do 20 pushups every day" -> the verb adds nothing; name it after the thing
  if (/^(?:do|does|complete|finish|perform)$/i.test(title) && unit) {
    const plural = pluralUnit(unit, 2);
    title = plural.charAt(0).toUpperCase() + plural.slice(1);
  }
  if (!title) title = cleanTitle(text);
  if (!title) title = kind === "habit" ? "New habit" : kind === "task" ? "New task" : "New note";

  let dueDate = null;
  if (kind === "task") {
    dueDate = dateKey(due || startOfDay(now));
  } else if (kind === "habit") {
    dueDate = null;
  }

  // A habit needs a cadence; tasks/notes never recur.
  if (kind === "habit" && !["daily", "weekly", "monthly"].includes(cadence)) cadence = "daily";

  return {
    ok: true,
    intent: "add",
    kind,
    title,
    amount: kind === "note" ? null : amount,
    unit: kind === "note" ? null : unit,
    cadence,
    weekdays: kind === "habit" ? weekdays : null,
    monthday: kind === "habit" ? monthday : null,
    perPeriod: kind === "habit" ? perPeriod : null,
    reminderTime,
    dueDate,
    rawText: text,
    quantityText,
    schedule: { kind },
  };
}

/* -------------------------------- public API ----------------------------- */

export function parseUtterance(rawText, now = new Date()) {
  const text = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, error: "Nothing was said.", rawText: text };

  const complete = detectCompleteIntent(text);
  if (complete) return { ok: true, ...complete };

  const log = detectLogIntent(text, now);
  if (log) return { ok: true, ...log };

  return buildAdd(text, now);
}

/** Apply the user's manual edits (kind/cadence dropdowns) to a parsed draft. */
export function coerceDraft(draft, patch = {}) {
  const next = { ...draft, ...patch };
  if (next.kind === "task") {
    next.cadence = "once";
    next.weekdays = null;
    next.monthday = null;
    next.perPeriod = null;
    next.dueDate = next.dueDate || dateKey(new Date());
  } else if (next.kind === "habit") {
    next.dueDate = null;
    if (!["daily", "weekly", "monthly"].includes(next.cadence)) next.cadence = "daily";
    if (next.cadence === "daily") {
      next.weekdays = null;
      next.monthday = null;
    }
  } else if (next.kind === "note") {
    next.cadence = "once";
    next.weekdays = null;
    next.monthday = null;
    next.perPeriod = null;
    next.amount = null;
    next.unit = null;
    next.dueDate = null;
    next.reminderTime = null;
  }
  return next;
}

/* ------------------------------ display helpers -------------------------- */

export function formatAmount(amount) {
  if (amount === null || amount === undefined) return "";
  return Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 100) / 100);
}

export function pluralUnit(unit, amount) {
  if (!unit) return "";
  if (amount === 1) return unit;
  if (unit === "km") return "km";
  if (unit === "glass") return "glasses";
  return unit + "s";
}

export function formatClock(hhmm) {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "AM" : "PM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${hour12}:${pad2(m)} ${suffix}` : `${hour12} ${suffix}`;
}

export function weekdaySummary(weekdays) {
  if (!weekdays || !weekdays.length) return "";
  if (weekdays.length === 7) return "Every day";
  if (weekdays.length === 5 && [1, 2, 3, 4, 5].every((d) => weekdays.includes(d))) return "Weekdays";
  if (weekdays.length === 2 && weekdays.includes(0) && weekdays.includes(6)) return "Weekends";
  return weekdays.map((d) => WEEKDAY_SHORT[d]).join(" & ");
}

/** One-line description of when something happens, e.g. "20 pages · every day". */
export function scheduleLine(item, now = new Date()) {
  if (!item) return "";
  if (item.kind === "note") return "Note";
  if (item.kind === "task") {
    const parts = [];
    if (item.dueDate) parts.push(dueLabel(item.dueDate, now));
    if (item.reminderTime) parts.push(formatClock(item.reminderTime));
    return parts.join(", ") || "No date";
  }
  // habit
  const parts = [];
  let target = "";
  if (item.amount) target = `${formatAmount(item.amount)} ${pluralUnit(item.unit, item.amount)}`;
  let cadence = "";
  if (item.weekdays && item.weekdays.length && item.weekdays.length < 7) {
    cadence = weekdaySummary(item.weekdays);
    if ((item.perPeriod || 0) > item.weekdays.length) cadence += ` (${item.perPeriod}× a week)`;
  } else if (item.cadence === "weekly") {
    cadence = item.perPeriod && item.perPeriod !== 1 ? `${item.perPeriod}× a week` : "Every week";
  } else if (item.cadence === "monthly") {
    cadence = item.monthday ? `Monthly on the ${ordinal(item.monthday)}` : item.perPeriod && item.perPeriod !== 1 ? `${item.perPeriod}× a month` : "Every month";
  } else {
    cadence = "Every day";
  }
  if (target) parts.push(target);
  parts.push(cadence);
  if (item.reminderTime) parts.push(formatClock(item.reminderTime));
  return parts.join(", ");
}

export function ordinal(n) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function dueLabel(dateStr, now = new Date()) {
  if (!dateStr) return "No date";
  const [y, m, d] = dateStr.split("-").map(Number);
  const target = new Date(y, m - 1, d);
  const today = startOfDay(now);
  const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) return WEEKDAY_NAMES[target.getDay()];
  return target.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function isHabitDueOn(item, dateStr) {
  if (!item || item.kind !== "habit") return false;
  if (item.cadence === "weekly" && item.weekdays && item.weekdays.length && item.weekdays.length < 7) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const wd = new Date(y, m - 1, d).getDay();
    return item.weekdays.includes(wd);
  }
  if (item.cadence === "monthly" && item.monthday) {
    const [, , d] = dateStr.split("-").map(Number);
    return Number(dateStr.slice(8, 10)) === item.monthday || (item.monthday > daysInMonth(dateStr) && Number(dateStr.slice(8, 10)) === daysInMonth(dateStr));
  }
  return true;
}

function daysInMonth(dateStr) {
  const [y, m] = dateStr.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

/**
 * Progress for a habit or task.
 * Returns { done, target, unit, ratio, complete }.
 */
export function progressFor(item, logs, now = new Date()) {
  const today = dateKey(now);
  const itemLogs = (logs || []).filter((l) => (l.itemId ?? l.item_id) === item.id);
  if (item.kind === "task") {
    const done = itemLogs.length > 0;
    return { done: done ? 1 : 0, target: 1, unit: "", ratio: done ? 1 : 0, complete: done };
  }
  if (item.kind === "note") return { done: 0, target: 0, unit: "", ratio: 0, complete: false };

  let relevant;
  if (item.cadence === "weekly") relevant = itemLogs.filter((l) => sameWeek(l.date, today));
  else if (item.cadence === "monthly") relevant = itemLogs.filter((l) => l.date.slice(0, 7) === today.slice(0, 7));
  else relevant = itemLogs.filter((l) => l.date === today);

  const sum = relevant.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
  let target;
  const periods = item.cadence === "weekly" || item.cadence === "monthly" ? item.perPeriod || null : null;
  if (item.amount) target = item.cadence === "daily" ? item.amount : item.amount * (periods || (item.cadence === "weekly" && item.weekdays ? item.weekdays.length : 1));
  else target = item.perPeriod || 1;
  const unit = item.amount ? pluralUnit(item.unit, item.amount) : item.cadence === "daily" ? "×" : "× this " + (item.cadence === "weekly" ? "week" : "month");
  return { done: Math.round(sum * 100) / 100, target, unit, ratio: target > 0 ? Math.min(1, sum / target) : 0, complete: sum >= target };
}

function sameWeek(dateStr, todayStr) {
  const a = new Date(dateStr + "T00:00:00");
  const b = new Date(todayStr + "T00:00:00");
  const startA = addDays(a, -a.getDay());
  const startB = addDays(b, -b.getDay());
  return startA.getTime() === startB.getTime();
}

/** Current streak in periods (days/weeks/months) for a habit. */
export function streakFor(item, logs, now = new Date()) {
  if (!item || item.kind !== "habit") return 0;
  const itemLogs = (logs || []).filter((l) => (l.itemId ?? l.item_id) === item.id);
  const byDay = new Map();
  for (const l of itemLogs) byDay.set(l.date, (byDay.get(l.date) || 0) + (Number(l.amount) || 0));
  if (item.cadence === "weekly") {
    const target = item.amount
      ? item.amount * (item.perPeriod || (item.weekdays ? item.weekdays.length : 1))
      : item.perPeriod || 1;
    // count consecutive weeks (ending this week or last week) that reached the target
    let streak = 0;
    let cursor = startOfDay(now);
    const weekStart = (d) => addDays(d, -d.getDay());
    let ws = weekStart(cursor);
    const thisWeekSum = () => {
      let sum = 0;
      for (let i = 0; i < 7; i++) sum += byDay.get(dateKey(addDays(ws, i))) || 0;
      return sum;
    };
    if (thisWeekSum() < target) ws = addDays(ws, -7);
    while (thisWeekSum() >= target && streak < 520) {
      streak++;
      ws = addDays(ws, -7);
    }
    return streak;
  }
  if (item.cadence === "monthly") {
    const target = item.amount || item.perPeriod || 1;
    let streak = 0;
    let cursor = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthSum = (d) => {
      const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
      let sum = 0;
      for (const [date, amt] of byDay) if (date.startsWith(key)) sum += amt;
      return sum;
    };
    if (monthSum(cursor) < target) cursor.setMonth(cursor.getMonth() - 1);
    while (monthSum(cursor) >= target && streak < 240) {
      streak++;
      cursor.setMonth(cursor.getMonth() - 1);
    }
    return streak;
  }
  // daily
  const target = item.amount || item.perPeriod || 1;
  let streak = 0;
  let cursor = startOfDay(now);
  const scheduled = (d) => {
    const k = dateKey(d);
    if (item.weekdays && item.weekdays.length && item.weekdays.length < 7 && !item.weekdays.includes(d.getDay())) return null;
    return k;
  };
  const todayKey = scheduled(cursor);
  if (todayKey && (byDay.get(todayKey) || 0) < target) cursor = addDays(cursor, -1);
  let guard = 0;
  while (guard++ < 1000) {
    const k = scheduled(cursor);
    if (k) {
      if ((byDay.get(k) || 0) >= target) streak++;
      else break;
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}
