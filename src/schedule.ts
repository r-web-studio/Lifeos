// Turns dictated (or typed) natural language into scheduled tasks.
// Example: "read 20 pages of books at tomorrow till 2015"
//   -> { title: "Read 20 pages of books", dueAt: <tomorrow 20:15>, tag: "learn", ... }
// Everything runs on the device, so dictation scheduling works offline.
import type { Tag } from './data'

export type ParsedItem = {
  kind: 'task' | 'note'
  title: string
  dueAt?: number
  hasDate: boolean
  hasTime: boolean
  durationMin?: number
  tag: Tag
}

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6,
  july: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
}
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
}
const WEEKDAY_RE = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|')

const NUM_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
}
const NUM_RE = Object.keys(NUM_WORDS).sort((a, b) => b.length - a.length).join('|')

// Prep words people put in front of a time ("at 8", "till 2015", "by 9").
const TIME_PREP = '(?:at|till|until|til|by|around|about|before|after|from|to|@)'
// Prep words that can sit in front of a day ("on Friday", "at tomorrow").
const DATE_PREP = '(?:on|at|by|for|from|this|next|coming)'

type Hit = { index: number; length: number }

function cut(text: string, hit: Hit) {
  return text.slice(0, hit.index) + ' ' + text.slice(hit.index + hit.length)
}

/* --------------------------------- time ---------------------------------- */

type Clock = Hit & { h: number; m: number }

// 1-8 with no am/pm are read as evening ("till 5" -> 17:00, "at 8" -> 20:00).
function normaliseHour(h: number, ampm: string | undefined, text: string) {
  if (ampm) {
    const pm = ampm.startsWith('p')
    if (pm && h < 12) return h + 12
    if (!pm && h === 12) return 0
    return h
  }
  if (h >= 1 && h <= 8 && !/\b(morning|breakfast|early)\b/.test(text)) return h + 12
  return h
}

function validClock(h: number, m: number) {
  return Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59
}

function wordValues(phrase: string): number[] {
  const values: number[] = []
  for (const token of phrase.split(/[\s-]+/)) {
    if (!token || token === 'oh' || token === 'and') continue
    const n = NUM_WORDS[token]
    if (n === undefined) return []
    // "twenty one" / "thirty five": a unit after a tens word adds to it.
    const prev = values[values.length - 1]
    if (prev !== undefined && prev >= 20 && prev % 10 === 0 && n < 10) values[values.length - 1] = prev + n
    else values.push(n)
  }
  return values
}

function findTime(raw: string): Clock | null {
  let ampm: string | undefined
  let h = 0
  let m = 0
  let hit: Hit | null = null
  let match: RegExpMatchArray | null

  // "at 20:15", "till 8.30 pm", "at 2015", "until 930"
  if ((match = raw.match(new RegExp(`\\b${TIME_PREP}\\s+(\\d{1,2})[:.](\\d{2})\\s*(am|pm|a\\.m\\.|p\\.m\\.)?`)))) {
    h = Number(match[1]); m = Number(match[2]); ampm = match[3]?.replace(/\./g, '').toLowerCase()
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\b(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?/))) {
    // "meeting 14:30" without a prep word (colons only, so decimals stay safe)
    h = Number(match[1]); m = Number(match[2]); ampm = match[3]?.replace(/\./g, '').toLowerCase()
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(new RegExp(`\\b${TIME_PREP}\\s+(\\d{1,2})\\s*(am|pm|a\\.m\\.|p\\.m\\.)`)))) {
    h = Number(match[1]); ampm = match[2].replace(/\./g, '').toLowerCase()
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\b(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)/))) {
    // "read at 5pm" or just "5pm"
    h = Number(match[1]); ampm = match[2].replace(/\./g, '').toLowerCase()
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(new RegExp(`\\b${TIME_PREP}\\s+(\\d{3,4})\\b`)))) {
    // Spoken / plain numbers: 2015 -> 20:15, 930 -> 9:30, 845 -> 8:45
    const digits = match[1]
    h = Number(digits.slice(0, digits.length - 2)); m = Number(digits.slice(-2))
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\bhalf\s+past\s+([a-z]+(?:\s+[a-z]+)?)/))) {
    const vals = wordValues(match[1])
    if (vals.length) { h = vals[0]; m = 30; hit = { index: match.index!, length: match[0].length } }
  } else if ((match = raw.match(/\bquarter\s+(past|to)\s+([a-z]+(?:\s+[a-z]+)?)/))) {
    const vals = wordValues(match[2])
    if (vals.length) {
      if (match[1] === 'past') { h = vals[0]; m = 15 } else { h = (vals[0] + 11) % 12 || 12; m = 45 }
      hit = { index: match.index!, length: match[0].length }
    }
  } else if ((match = raw.match(new RegExp(`\\b${TIME_PREP}\\s+((?:${NUM_RE})(?:[\\s-]+(?:${NUM_RE}|and|oh))*)\\s*(am|pm|o'?clock)?\\b`)))) {
    // "at eight", "till eight thirty", "at ten oh five"
    const vals = wordValues(match[1])
    ampm = match[2]?.replace(/\./g, '').replace("'", '').toLowerCase()
    if (ampm === 'oclock') ampm = undefined
    if (vals.length) { h = vals[0]; m = vals[1] ?? 0; hit = { index: match.index!, length: match[0].length } }
  } else if ((match = raw.match(new RegExp(`\\b((?:${NUM_RE})(?:[\\s-]+(?:${NUM_RE}|oh))*)\\s*o'?clock\\b`)))) {
    const vals = wordValues(match[1])
    if (vals.length) { h = vals[0]; m = 0; hit = { index: match.index!, length: match[0].length } }
  } else if ((match = raw.match(new RegExp(`\\b${TIME_PREP}\\s+(\\d{1,2})\\b`)))) {
    // "till 9", "at 20" (hour only)
    h = Number(match[1]); m = 0
    if (h <= 23) hit = { index: match.index!, length: match[0].length }
  }

  if (hit) {
    h = normaliseHour(h, ampm, raw)
    if (validClock(h, m)) return { ...hit, h, m }
  }

  // Words that name a time of day on their own.
  const named: Array<[RegExp, number, number]> = [
    [/\b(?:noon|midday)\b/, 12, 0],
    [/\bmidnight\b/, 0, 0],
    [/\btonight\b/, 20, 0],
    [/\bthis evening\b|\bin the evening\b|\bevening\b/, 19, 0],
    [/\bthis afternoon\b|\bin the afternoon\b|\bafternoon\b/, 15, 0],
    [/\bthis morning\b|\bin the morning\b|\bmorning\b/, 9, 0],
  ]
  for (const [re, hh, mm] of named) {
    const found = raw.match(re)
    if (found) return { index: found.index!, length: found[0].length, h: hh, m: mm }
  }
  return null
}

/* --------------------------------- date ---------------------------------- */

type Day = Hit & { date: Date; word: 'today' | 'future'; timeOnly?: boolean }

function atMidnight(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function addDays(now: Date, days: number) {
  const d = atMidnight(now)
  d.setDate(d.getDate() + days)
  return d
}

function dayFromDate(now: Date, year: number, month: number, day: number) {
  let d = new Date(year, month - 1, day)
  // A month/day without a year that has already passed means next year.
  if (d.getTime() < atMidnight(now).getTime()) d = new Date(year + 1, month - 1, day)
  return d
}

function findDate(raw: string, now: Date): Day | null {
  let match: RegExpMatchArray | null

  if ((match = raw.match(/\b(?:(?:on|at|for|by)\s+)?(day\s+after\s+tomorrow|tomorrow|today)\b/))) {
    const days = match[1].startsWith('day') ? 2 : match[1] === 'tomorrow' ? 1 : 0
    return { index: match.index!, length: match[0].length, date: addDays(now, days), word: days === 0 ? 'today' : 'future' }
  }

  if ((match = raw.match(new RegExp(`\\b(?:${DATE_PREP}\\s+)?(${WEEKDAY_RE})\\b`)))) {
    const target = WEEKDAYS[match[1]]
    const delta = (target - now.getDay() + 7) % 7 || 7
    return { index: match.index!, length: match[0].length, date: addDays(now, delta), word: 'future' }
  }

  if ((match = raw.match(new RegExp(`\\bin\\s+(\\d{1,3}|${NUM_RE})\\s+(day|days|week|weeks)\\b`)))) {
    const n = /^\d+$/.test(match[1]) ? Number(match[1]) : (wordValues(match[1])[0] ?? 1)
    const days = match[2].startsWith('week') ? n * 7 : n
    if (days > 0 && days <= 366) return { index: match.index!, length: match[0].length, date: addDays(now, days), word: 'future' }
  }

  if ((match = raw.match(new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b`)))) {
    const day = Number(match[1])
    if (day >= 1 && day <= 31) {
      return { index: match.index!, length: match[0].length, date: dayFromDate(now, now.getFullYear(), MONTHS[match[2]], day), word: 'future' }
    }
  }

  if ((match = raw.match(new RegExp(`\\b(?:on\\s+)?(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`)))) {
    const day = Number(match[2])
    if (day >= 1 && day <= 31) {
      return { index: match.index!, length: match[0].length, date: dayFromDate(now, now.getFullYear(), MONTHS[match[1]], day), word: 'future' }
    }
  }

  if ((match = raw.match(/\b(?:on\s+)?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/))) {
    const day = Number(match[1]); const month = Number(match[2])
    const yearGiven = match[3] ? (match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3])) : now.getFullYear()
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      const d = match[3] ? new Date(yearGiven, month - 1, day) : dayFromDate(now, yearGiven, month, day)
      return { index: match.index!, length: match[0].length, date: atMidnight(d), word: 'future' }
    }
  }

  if ((match = raw.match(/\b(?:by\s+|on\s+|at\s+)?next\s+week\b/))) {
    const monday = (8 - now.getDay()) % 7 || 7
    return { index: match.index!, length: match[0].length, date: addDays(now, monday), word: 'future' }
  }

  // "tonight" on its own names today; findTime already read the evening hour.
  if ((match = raw.match(/\btonight\b/))) {
    return { index: match.index!, length: match[0].length, date: addDays(now, 0), word: 'today' }
  }

  return null
}

/* ------------------------------- duration -------------------------------- */

function findDuration(raw: string): (Hit & { minutes: number }) | null {
  let match = raw.match(new RegExp(`\\b(?:for\\s+)?(half\\s+an?|an?|one|\\d+(?:\\.\\d+)?|(?:${NUM_RE}))\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b`))
  if (!match) return null
  const amount = match[1]
  const unit = match[2]
  let n: number
  if (/^\d/.test(amount)) n = Number(amount)
  else if (amount.startsWith('half')) n = 0.5
  else if (amount === 'a' || amount === 'an' || amount === 'one') n = 1
  else n = wordValues(amount)[0] ?? 0
  if (!n) return null
  const minutes = Math.round(unit.startsWith('h') ? n * 60 : n)
  if (minutes < 5 || minutes > 24 * 60) return null
  return { index: match.index!, length: match[0].length, minutes }
}

/* ---------------------------------- tags ---------------------------------- */

const TAG_RULES: Array<[Tag, RegExp]> = [
  ['learn', /\b(read|reading|study|studying|revise|revision|homework|assignment|lesson|lessons|chapter|book|books|page|pages|course|exam|exams|test|quiz|learn|learn|practice|essay|thesis|research|vocab|vocabulary|memori[sz]e|maths?|physics|chemistry|biology|history|english|arabic|duolingo|lecture|notes?)\b/],
  ['health', /\b(run|running|jog|walk|gym|workout|exercise|sport|football|stretch|yoga|swim|sleep|water|doctor|dentist|medicine|push-?ups?|cycle|bike)\b/],
  ['work', /\b(work|email|emails|meeting|project|report|presentation|client|boss|deadline|colleague|office|code|coding|deploy|invoice|budget|interview|cv|resume)\b/],
]

function inferTag(title: string): Tag {
  const lower = title.toLowerCase()
  for (const [tag, re] of TAG_RULES) if (re.test(lower)) return tag
  return 'life'
}

/* --------------------------------- title ---------------------------------- */

const LEAD_FILLER = /^(?:please|kindly|ok(?:ay)?|so|and|also|then|um+|uh+|er+|hey(?:\s+bill)?|bill|right)\b[\s,]*/i
const LEAD_IN = /^(?:i\s+(?:need|have|want|should|must|gotta|got|would like)\s+to|i(?:'ll| will| am going to|'m going to| wanna| want to)|remind\s+me\s+to|don'?t\s+forget\s+to|remember\s+to|make\s+sure\s+(?:to|i)|schedule|add|plan\s+to|set\s+up)\b[\s,]*/i

function cleanTitle(text: string) {
  let title = text.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 3; i++) {
    const before = title
    title = title.replace(LEAD_FILLER, '').replace(LEAD_IN, '').trim()
    if (title === before) break
  }
  // Prepositions left dangling where a date or time was cut out.
  title = title.replace(/(?:[\s,]+(?:at|on|by|till|until|til|in|to|from|around|about|before|after|for|of|the|next|this|and|then))+$/i, '').trim()
  title = title.replace(/^[\s,.;:!?–—-]+|[\s,.;:!?–—-]+$/g, '').trim()
  if (!title) return ''
  title = title.replace(/\bi\b/g, 'I')
  title = title.charAt(0).toUpperCase() + title.slice(1)
  return title.length >= 2 ? title : ''
}

/* -------------------------------- clauses -------------------------------- */

export function splitClauses(text: string) {
  return text
    .split(/\s*(?:[;!\n]+|\.(?=\s|$)|\b(?:and\s+then|then|and\s+also|also|and)\b)\s*/i)
    .map(part => part.trim())
    .filter(Boolean)
}

function parseClause(input: string, now: Date): ParsedItem | null {
  let raw = input.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!raw) return null

  // "note that …" / "remember that …" become notes instead of tasks, with the text kept whole.
  const noteMatch = raw.match(/^(?:please\s+)?(?:make\s+a\s+note(?:\s+that)?|note\s+to\s+self|remember\s+that|note(?:\s+that)?)\b[:,]?\s*/)
  if (noteMatch) {
    const noteText = cleanTitle(raw.slice(noteMatch[0].length))
    return noteText ? { kind: 'note', title: noteText, hasDate: false, hasTime: false, tag: 'life' } : null
  }

  const duration = findDuration(raw)
  if (duration) raw = cut(raw, duration)

  const time = findTime(raw)
  if (time) raw = cut(raw, time)

  const date = findDate(raw, now)
  if (date) raw = cut(raw, date)

  const title = cleanTitle(raw)
  if (!title) return null

  let due: Date | undefined
  if (date) {
    due = new Date(date.date)
    if (time) due.setHours(time.h, time.m, 0, 0)
    else if (/\btonight\b/.test(input.toLowerCase())) due.setHours(20, 0, 0, 0)
    else if (date.word === 'today') {
      // No time given for today: the next full hour, or 09:00 if it is still ahead.
      const nine = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0, 0)
      if (nine.getTime() > now.getTime()) due.setHours(9, 0, 0, 0)
      else due.setHours(Math.min(now.getHours() + 1, 23), 0, 0, 0)
    } else due.setHours(9, 0, 0, 0)
  } else if (time) {
    due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), time.h, time.m, 0, 0)
    if (due.getTime() <= now.getTime()) due.setDate(due.getDate() + 1)
  }

  return {
    kind: 'task',
    title,
    dueAt: due ? due.getTime() : undefined,
    hasDate: !!date,
    hasTime: !!time,
    durationMin: duration?.minutes,
    tag: inferTag(title),
  }
}

// Parse a whole dictation into one item per clause ("… then …", "… and …", new lines).
export function parseDictation(text: string, now: Date = new Date()): ParsedItem[] {
  const items: ParsedItem[] = []
  for (const clause of splitClauses(text)) {
    const item = parseClause(clause, now)
    if (item) items.push(item)
  }
  return items
}

/* -------------------------------- display -------------------------------- */

const pad = (n: number) => String(n).padStart(2, '0')

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function clockText(d: Date) {
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}

// "Today · 20:15", "Tomorrow · 09:00", "Mon 5 Jan · 09:00"
export function formatDue(dueAt: number, now: Date = new Date(), withTime = true) {
  const d = new Date(dueAt)
  const tomorrow = addDays(now, 1)
  let day: string
  if (sameDay(d, now)) day = 'Today'
  else if (sameDay(d, tomorrow)) day = 'Tomorrow'
  else day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return withTime ? day + ' · ' + clockText(d) : day
}

export function isOverdue(dueAt: number, now: Date = new Date()) {
  return dueAt < now.getTime()
}

// "Tomorrow at 20:15" — used in the "here's everything" confirmation.
export function dueSentence(dueAt: number, now: Date = new Date(), withTime = true) {
  return formatDue(dueAt, now, withTime).replace(' · ', ' at ')
}
