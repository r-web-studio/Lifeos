// Turns dictated (or typed) natural language into scheduled tasks.
// Example: "read 20 pages of books at tomorrow till 2015"
//   -> { title: "Read 20 pages of books", dueAt: <tomorrow 20:15>, tag: "learn", ... }
// Everything runs on the device, so dictation scheduling works offline.
import type { Tag } from './data'
import { translate, type Lang } from './i18n.ts'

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

// JavaScript's \b only understands ASCII letters, so Russian and Uzbek words need explicit
// letter boundaries: NB = not preceded by a letter/digit, NA = not followed by one.
const NB = '(?<![\\p{L}\\p{N}])'
const NA = '(?![\\p{L}\\p{N}])'
const ux = (source: string) => new RegExp(source, 'iu')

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
  // Russian "утра" / Uzbek "ertalab" mean morning even though they are not am/pm markers.
  if (h >= 1 && h <= 8 && !/(?:morning|breakfast|early|утр|завтрак|рано|ertalab|tong)/iu.test(text)) return h + 12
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

  // ---- Russian and Uzbek clock forms (Cyrillic / Uzbek Latin), checked before the English ones ----
  // "в 20:15", "к 9 утра", "в 8 вечера", "в 9 часов"
  const RU_PREP = '(?:в|во|к|до|после|около)'
  if ((match = raw.match(ux(NB + RU_PREP + '\\s+(\\d{1,2})[:.](\\d{2})(?!\\d)')))) {
    h = Number(match[1]); m = Number(match[2])
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(ux(NB + RU_PREP + '\\s+(\\d{1,2})(?:\\s*(?:час(?:ов|а)?|ч))?\\s*(утра|вечера|дня|ночи)' + NA)))) {
    h = Number(match[1]); m = 0
    ampm = match[2] === 'вечера' || match[2] === 'дня' ? 'pm' : 'am'
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(ux(NB + RU_PREP + '\\s+(\\d{1,2})(?:\\s*(?:час(?:ов|а)?|ч))?' + NA)))) {
    h = Number(match[1]); m = 0
    if (h <= 23) hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\b(?:soat\s+)?(\d{1,2})[:.](\d{2})\s*(?:da|gacha|dan)\b/))) {
    // "20:15 da", "soat 9:30 gacha"
    h = Number(match[1]); m = Number(match[2])
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\bsoat\s+(\d{1,2})[:.](\d{2})\b/))) {
    // "soat 20:15"
    h = Number(match[1]); m = Number(match[2])
    hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\bsoat\s+(\d{1,2})\s*(?:(da|gacha|dan)\b)?/))) {
    // "soat 8 da", "soat 20 gacha"
    h = Number(match[1]); m = 0
    if (h <= 23) hit = { index: match.index!, length: match[0].length }
  } else if ((match = raw.match(/\b(\d{1,2})\s*(?:da|gacha)\b/)) && /\p{L}/u.test(raw)) {
    // "8 da" (Uzbek "at 8") — only when the clause has letters, so English "20 da…" never matches.
    h = Number(match[1]); m = 0
    const before = raw.slice(Math.max(0, match.index! - 6), match.index!)
    if (h <= 23 && !/\b(?:kun|kunda|yil|oy|hafta|daqiqa|minut)\s*$/i.test(before)) hit = { index: match.index!, length: match[0].length }
  }
  // "at 20:15", "till 8.30 pm", "at 2015", "until 930"
  if (hit) {
    // A Russian/Uzbek form matched above: normalise and return straight away.
    h = normaliseHour(h, ampm, raw)
    return validClock(h, m) ? { ...hit, h, m } : null
  }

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

  // Words that name a time of day on their own (English, Russian, Uzbek).
  const named: Array<[RegExp, number, number]> = [
    [/\b(?:noon|midday)\b|\btush payti\b/iu, 12, 0],
    [ux(NB + 'полдень' + NA), 12, 0],
    [/\bmidnight\b|\byarim tun\b/iu, 0, 0],
    [ux(NB + 'полночь' + NA), 0, 0],
    [/\btonight\b|\bbugun kechqurun\b/iu, 20, 0],
    [ux(NB + 'сегодня\\s+вечером' + NA), 20, 0],
    [/\bthis evening\b|\bin the evening\b|\bevening\b|\bkechqurun\b/iu, 19, 0],
    [ux(NB + 'вечером' + NA), 19, 0],
    [/\bthis afternoon\b|\bin the afternoon\b|\bafternoon\b|\btushda\b/iu, 15, 0],
    [ux(NB + '(?:днём|днем)' + NA), 15, 0],
    [/\bthis morning\b|\bin the morning\b|\bmorning\b|\bertalab\b/iu, 9, 0],
    [ux(NB + 'утром' + NA), 9, 0],
    [/\bkechasi\b/iu, 23, 0],
    [ux(NB + 'ночью' + NA), 23, 0],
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

const RU_DAYS: Record<string, number> = {
  понедельник: 1, вторник: 2, среда: 3, среду: 3, четверг: 4,
  пятница: 5, пятницу: 5, суббота: 6, субботу: 6, воскресенье: 0,
}
const UZ_DAYS: Record<string, number> = {
  dushanba: 1, seshanba: 2, chorshanba: 3, payshanba: 4, juma: 5, shanba: 6, yakshanba: 0,
}

function findDate(raw: string, now: Date): Day | null {
  let match: RegExpMatchArray | null

  // ---- Russian day words (Cyrillic: letter boundaries instead of \b) ----
  if ((match = raw.match(ux(NB + '(?:на\\s+|во\\s+|в\\s+)?(послезавтра|завтра|сегодня)' + NA)))) {
    const days = match[1] === 'послезавтра' ? 2 : match[1] === 'завтра' ? 1 : 0
    return { index: match.index!, length: match[0].length, date: addDays(now, days), word: days === 0 ? 'today' : 'future' }
  }
  if ((match = raw.match(ux(NB + '(?:во?\\s+|на\\s+)?(понедельник|вторник|среду|среда|четверг|пятницу|пятница|субботу|суббота|воскресенье)(?:\\s+kuni)?' + NA)))) {
    const delta = (RU_DAYS[match[1]] - now.getDay() + 7) % 7 || 7
    return { index: match.index!, length: match[0].length, date: addDays(now, delta), word: 'future' }
  }
  if ((match = raw.match(ux(NB + 'через\\s+(\\d{1,2})\\s*(день|дня|дней|неделю|недели|недель)' + NA)))) {
    const n = Number(match[1])
    const days = match[2].startsWith('недел') ? n * 7 : n
    if (days > 0 && days <= 366) return { index: match.index!, length: match[0].length, date: addDays(now, days), word: 'future' }
  }
  if ((match = raw.match(ux(NB + 'на\\s+следующ(?:ей|ую)\\s+недел(?:е|ю)' + NA)))) {
    const monday = (8 - now.getDay()) % 7 || 7
    return { index: match.index!, length: match[0].length, date: addDays(now, monday), word: 'future' }
  }

  // ---- Uzbek day words (Latin script) ----
  if ((match = raw.match(/\b(indinga|indin|ertaga|bugun)\b/))) {
    const days = /^(?:indinga|indin)$/.test(match[1]) ? 2 : match[1] === 'ertaga' ? 1 : 0
    return { index: match.index!, length: match[0].length, date: addDays(now, days), word: days === 0 ? 'today' : 'future' }
  }
  if ((match = raw.match(/\b(dushanba|seshanba|chorshanba|payshanba|juma|shanba|yakshanba)(?:da|ga)?(?:\s+kuni)?\b/))) {
    const delta = (UZ_DAYS[match[1]] - now.getDay() + 7) % 7 || 7
    return { index: match.index!, length: match[0].length, date: addDays(now, delta), word: 'future' }
  }
  if ((match = raw.match(/\b(\d{1,2})\s*(kun|hafta)(?:dan)?\s+(?:keyin|so[ʻ'‘’]ng)\b/))) {
    const n = Number(match[1])
    const days = match[2] === 'hafta' ? n * 7 : n
    if (days > 0 && days <= 366) return { index: match.index!, length: match[0].length, date: addDays(now, days), word: 'future' }
  }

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
  // Russian / Uzbek durations: "на 30 минут", "2 часа", "полчаса", "30 daqiqa", "2 soat", "yarim soat".
  const local = raw.match(ux(NB + '(?:на\\s+|for\\s+)?(полчаса|полтора\\s+часа|полтора|час|yarim|bir|\\d+(?:[.,]\\d+)?)\\s*(час(?:а|ов)?|ч|минут(?:ы|у)?|мин|soat|daqiqa|minut)' + NA))
  // "в 9 часов" is a clock time, not a nine-hour duration: leave it to findTime.
  const beforeLocal = local ? raw.slice(0, local.index!) : ''
  const clockish = !!local && !/^\s*на\b/i.test(local[0]) && /(?:^|\s)(?:в|во|к|до|после|около|soat)\s*$/iu.test(beforeLocal)
  if (local && !clockish && /[а-яё]|soat|daqiqa|minut|yarim/i.test(local[0])) {
    const amount = local[1].replace(',', '.')
    let n: number
    if (amount === 'полчаса' || amount === 'yarim') n = 0.5
    else if (amount.startsWith('полтора')) n = 1.5
    else if (amount === 'час' || amount === 'bir') n = 1
    else n = Number(amount)
    const unit = local[2]
    if (n > 0) {
      const minutes = Math.round(unit.startsWith('ч') || unit === 'soat' ? n * 60 : n)
      if (minutes >= 5 && minutes <= 24 * 60) return { index: local.index!, length: local[0].length, minutes }
    }
  }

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
  ['learn', /\b(read|reading|study|studying|revise|revision|homework|assignment|lesson|lessons|chapter|book|books|page|pages|course|exam|exams|test|quiz|learn|practice|essay|thesis|research|vocab|vocabulary|memori[sz]e|maths?|physics|chemistry|biology|history|english|arabic|duolingo|lecture|notes?)\b|(?:читать|прочитать|прочесть|книг|страниц|учёб|учеб|учить|выучить|занят|урок|лекци|экзамен|конспект|домашк|курс|реферат|эссе|повторить|задани)|(?:\bo[ʻ'‘’]qi|kitob|\d+\s*bet\b|betni|dars|tayyorla|imtihon|konspekt|referat|takrorla|o[ʻ'‘’]rgan)/i],
  ['health', /\b(run|running|jog|walk|gym|workout|exercise|sport|football|stretch|yoga|swim|sleep|water|doctor|dentist|medicine|push-?ups?|cycle|bike)\b|(?:бег|пробежк|прогул|гулять|зарядк|тренировк|спорт|футбол|растяжк|йог|плавать|бассейн|врач|стоматолог|таблетк|велосипед|отжимани)|(?:yugur|sayr|mashq|sport|futbol|cho[ʻ'‘’]zil|yoga|suzish|uxla|shifokor|dori|velosiped)/i],
  ['work', /\b(work|email|emails|meeting|project|report|presentation|client|boss|deadline|colleague|office|code|coding|deploy|invoice|budget|interview|cv|resume)\b|(?:работ|почт|письм|встреч|проект|отчёт|отчет|презентац|клиент|начальник|дедлайн|офис|созвон|собеседован|резюме|бюджет)|(?:\bish(?:lar|ni|im)?\b|email|xat\b|uchrashuv|loyiha|hisobot|taqdimot|mijoz|xo[ʻ'‘’]jayin|deadline|ofis|kod\b|suhbat|rezyume|byudjet)/i],
]

function inferTag(title: string): Tag {
  const lower = title.toLowerCase()
  for (const [tag, re] of TAG_RULES) if (re.test(lower)) return tag
  return 'life'
}

/* --------------------------------- title ---------------------------------- */

const LEAD_FILLER = /^(?:please|kindly|ok(?:ay)?|so|and|also|then|um+|uh+|er+|hey(?:\s+bill)?|bill|right|пожалуйста|ну|так|и|а|ещё|еще|iltimos|xo[ʻ'‘’]p|va|yana)(?![\p{L}\p{N}])[\s,]*/iu
const LEAD_IN = /^(?:i\s+(?:need|have|want|should|must|gotta|got|would like)\s+to|i(?:'ll| will| am going to|'m going to| wanna| want to)|remind\s+me\s+to|don'?t\s+forget\s+to|remember\s+to|make\s+sure\s+(?:to|i)|schedule|add|plan\s+to|set\s+up|напомни(?:\s+мне)?|запиши(?:\s+что)?|мне\s+нужно|нужно|надо|поставь\s+задачу|запланируй|добавь|eslatib\s+qo[ʻ'‘’]y(?:\s+menga)?|menga\s+eslat|rejalashtir|qo[ʻ'‘’]sh)(?![\p{L}\p{N}])[\s,]*/iu

function cleanTitle(text: string) {
  let title = text.replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 3; i++) {
    const before = title
    title = title.replace(LEAD_FILLER, '').replace(LEAD_IN, '').trim()
    if (title === before) break
  }
  // Prepositions left dangling where a date or time was cut out.
  title = title.replace(/(?:[\s,]+(?:at|on|by|till|until|til|in|to|from|around|about|before|after|for|of|the|next|this|and|then|в|во|на|к|до|после|около|через|утром|вечером|днём|днем|ночью|сегодня|завтра|zavtra|segodnya|utrom|vecherom|v|da|gacha|soat|uchun|keyin))+$/iu, '').trim()
  // Leftover day or time-of-day words in the middle: "… утром в 9 часов …", "… сегодня …".
  title = title.replace(/(?:^|\s)(?:утром|вечером|днём|днем|ночью|сегодня|завтра|ertalab|kechqurun|tushda|bugun|ertaga|today|tomorrow)(?=$|[\s,.;:!?])/giu, ' ').replace(/\s+/g, ' ').trim()
  // A second day phrase that did not win the date slot ("в пятницу на следующей неделе").
  title = title.replace(/(?:^|\s)(?:на\s+следующей\s+неделе|на\s+следующую\s+неделю)(?=$|[\s,.;:!?])/giu, ' ').replace(/\s+/g, ' ').trim()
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
  // Same text with the speaker's own capitals, so names like "Азиза" survive into the title.
  let orig = input.replace(/\s+/g, ' ').trim()
  if (!raw) return null

  // "note that …" / "remember that …" (also Russian "заметка …" and Uzbek "eslatma …") become notes instead of tasks.
  const noteMatch = raw.match(/^(?:please\s+)?(?:make\s+a\s+note(?:\s+that)?|note\s+to\s+self|remember\s+that|note(?:\s+that)?|(?:сделай\s+)?заметк[ау]?(?:\s+что)?|запиши(?=\s*[:,]|\s+что)|запомни|(?:eslatma|yozib\s+qo[ʻ'‘’]y|eslab\s+qol))(?!\p{L})[:,]?\s*/u)
  if (noteMatch) {
    const noteText = cleanTitle(orig.slice(noteMatch[0].length) || raw.slice(noteMatch[0].length))
    return noteText ? { kind: 'note', title: noteText, hasDate: false, hasTime: false, tag: 'life' } : null
  }

  const duration = findDuration(raw)
  if (duration) { raw = cut(raw, duration); orig = cut(orig, duration) }

  const time = findTime(raw)
  if (time) { raw = cut(raw, time); orig = cut(orig, time) }

  const date = findDate(raw, now)
  if (date) { raw = cut(raw, date); orig = cut(orig, date) }

  const title = cleanTitle(orig)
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

const LOCALES: Record<Lang, string> = { en: 'en-GB', ru: 'ru-RU', uz: 'uz-UZ' }

// "Today · 20:15", "Tomorrow · 09:00", "Пн, 5 янв. · 09:00" — day words follow the chosen language.
export function formatDue(dueAt: number, now: Date = new Date(), withTime = true, lang: Lang = 'en') {
  const d = new Date(dueAt)
  const tomorrow = addDays(now, 1)
  let day: string
  if (sameDay(d, now)) day = translate(lang, 'due.today')
  else if (sameDay(d, tomorrow)) day = translate(lang, 'due.tomorrow')
  else {
    try {
      day = d.toLocaleDateString(LOCALES[lang] || 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
    } catch {
      day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
    }
  }
  return withTime ? day + ' · ' + clockText(d) : day
}

export function isOverdue(dueAt: number, now: Date = new Date()) {
  return dueAt < now.getTime()
}

// "Tomorrow at 20:15" / "Завтра в 20:15" / "Ertaga, soat 20:15" — used in the "here's everything" confirmation.
export function dueSentence(dueAt: number, now: Date = new Date(), withTime = true, lang: Lang = 'en') {
  const d = new Date(dueAt)
  const day = formatDue(dueAt, now, false, lang)
  if (!withTime) return day
  return translate(lang, 'due.sentence', { day, time: clockText(d) })
}
