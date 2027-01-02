// Prayer times for Uzbekistan, calculated on the device from the sun's position.
// No network is needed. Uzbekistan uses UTC+5 all year and has no daylight saving.

import { localeFor, translate, type Lang } from './i18n.ts'

export type Region = { id: string; name: string; city: string; lat: number; lng: number }

export const REGIONS: Region[] = [
  { id: 'tashkent-city', name: 'Tashkent city', city: 'Tashkent', lat: 41.2995, lng: 69.2401 },
  { id: 'tashkent-region', name: 'Tashkent region', city: 'Nurafshon', lat: 41.0186, lng: 69.3583 },
  { id: 'andijan', name: 'Andijan region', city: 'Andijan', lat: 40.7829, lng: 72.3442 },
  { id: 'bukhara', name: 'Bukhara region', city: 'Bukhara', lat: 39.7747, lng: 64.4286 },
  { id: 'fergana', name: 'Fergana region', city: 'Fergana', lat: 40.3842, lng: 71.7843 },
  { id: 'jizzakh', name: 'Jizzakh region', city: 'Jizzakh', lat: 40.1158, lng: 67.8422 },
  { id: 'khorezm', name: 'Khorezm region', city: 'Urgench', lat: 41.55, lng: 60.6333 },
  { id: 'namangan', name: 'Namangan region', city: 'Namangan', lat: 40.9983, lng: 71.6726 },
  { id: 'navoiy', name: 'Navoiy region', city: 'Navoiy', lat: 40.0844, lng: 65.3792 },
  { id: 'kashkadarya', name: 'Kashkadarya region', city: 'Karshi', lat: 38.8667, lng: 65.8 },
  { id: 'karakalpakstan', name: 'Karakalpakstan', city: 'Nukus', lat: 42.4531, lng: 59.6103 },
  { id: 'samarkand', name: 'Samarkand region', city: 'Samarkand', lat: 39.6542, lng: 66.9597 },
  { id: 'syrdarya', name: 'Syrdarya region', city: 'Gulistan', lat: 40.4897, lng: 68.7842 },
  { id: 'surkhandarya', name: 'Surkhandarya region', city: 'Termez', lat: 37.2242, lng: 67.2783 },
]

export type PrayerKey = 'fajr' | 'sunrise' | 'dhuhr' | 'asr' | 'maghrib' | 'isha'
export const PRAYER_KEYS: PrayerKey[] = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha']

export const PRAYER_INFO: Record<PrayerKey, { label: string; arabic: string }> = {
  fajr: { label: 'Fajr', arabic: 'الفجر' },
  sunrise: { label: 'Sunrise', arabic: 'الشروق' },
  dhuhr: { label: 'Dhuhr', arabic: 'الظهر' },
  asr: { label: 'Asr', arabic: 'العصر' },
  maghrib: { label: 'Maghrib', arabic: 'المغرب' },
  isha: { label: 'Isha', arabic: 'العشاء' },
}

/** Minutes after midnight in Uzbekistan (UTC+5). */
export const UZ_OFFSET = 5 * 60
const DAY = 1440

// Sun position and hour-angle maths follow the standard PrayTimes approach.
const d2r = Math.PI / 180
const r2d = 180 / Math.PI
const sin = (deg: number) => Math.sin(deg * d2r)
const cos = (deg: number) => Math.cos(deg * d2r)
const tan = (deg: number) => Math.tan(deg * d2r)
const asin = (x: number) => r2d * Math.asin(x)
const acos = (x: number) => r2d * Math.acos(Math.min(1, Math.max(-1, x)))
const atan2 = (y: number, x: number) => r2d * Math.atan2(y, x)
const mod = (a: number, n: number) => ((a % n) + n) % n

function julianDay(year: number, month: number, day: number) {
  let y = year
  let m = month
  if (m <= 2) {
    y -= 1
    m += 12
  }
  const a = Math.floor(y / 100)
  const b = 2 - a + Math.floor(a / 4)
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + b - 1524.5
}

function sunPosition(jd: number) {
  const d = jd - 2451545.0
  const g = mod(357.529 + 0.98560028 * d, 360)
  const q = mod(280.459 + 0.98564736 * d, 360)
  const l = mod(q + 1.915 * sin(g) + 0.02 * sin(2 * g), 360)
  const e = 23.439 - 0.00000036 * d
  const ra = atan2(cos(e) * sin(l), cos(l)) / 15
  const decl = asin(sin(e) * sin(l))
  const eqt = q / 15 - mod(ra, 24)
  return { decl, eqt }
}

function midDay(jd: number, t: number) {
  return mod(12 - sunPosition(jd + t).eqt, 24)
}

// Time (in solar hours) when the sun is `angle` degrees below the horizon.
function sunAngleTime(jd: number, lat: number, angle: number, t: number, beforeNoon: boolean) {
  const decl = sunPosition(jd + t).decl
  const noon = midDay(jd, t)
  const c = (-sin(angle) - sin(decl) * sin(lat)) / (cos(decl) * cos(lat))
  const hours = acos(c) / 15
  return noon + (beforeNoon ? -hours : hours)
}

// Hanafi Asr: shadow length equals twice the object's length.
function asrTime(jd: number, lat: number, factor: number, t: number) {
  const decl = sunPosition(jd + t).decl
  const angle = -r2d * Math.atan(1 / (factor + tan(Math.abs(lat - decl))))
  return sunAngleTime(jd, lat, angle, t, false)
}

/** The civil date in Uzbekistan for a given instant. */
export function uzDate(now = new Date()) {
  return new Date(now.getTime() + UZ_OFFSET * 60000)
}

/** Minutes since midnight in Uzbekistan. */
export function uzMinutes(now = new Date()) {
  const uz = uzDate(now)
  return uz.getUTCHours() * 60 + uz.getUTCMinutes()
}

export type PrayerTimes = Record<PrayerKey, number>

/**
 * Prayer times for one calendar day in Uzbekistan (minutes after local midnight).
 * Fajr 18°, Isha 15°, Hanafi Asr. The date is read in Uzbekistan time.
 */
export function prayerTimes(date: Date, region: Region): PrayerTimes {
  const uz = uzDate(date)
  const jd = julianDay(uz.getUTCFullYear(), uz.getUTCMonth() + 1, uz.getUTCDate()) - region.lng / (15 * 24)
  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 19 }
  for (let i = 0; i < 3; i++) {
    t = {
      fajr: sunAngleTime(jd, region.lat, 18, t.fajr / 24, true),
      sunrise: sunAngleTime(jd, region.lat, 0.833, t.sunrise / 24, true),
      dhuhr: midDay(jd, t.dhuhr / 24) + 1 / 60,
      asr: asrTime(jd, region.lat, 2, t.asr / 24),
      maghrib: sunAngleTime(jd, region.lat, 0.833, t.maghrib / 24, false),
      isha: sunAngleTime(jd, region.lat, 15, t.isha / 24, false),
    }
  }
  const toZone = (hours: number) => Math.round(mod(hours * 60 + (UZ_OFFSET - region.lng * 4), DAY)) % DAY
  return {
    fajr: toZone(t.fajr),
    sunrise: toZone(t.sunrise),
    dhuhr: toZone(t.dhuhr),
    asr: toZone(t.asr),
    maghrib: toZone(t.maghrib),
    isha: toZone(t.isha),
  }
}

export function formatClock(minutes: number) {
  const m = mod(Math.round(minutes), DAY)
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
}

export function durationText(minutes: number, lang: Lang = 'en') {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h && m) return translate(lang, 'dur.hm', { h, m })
  if (h) return translate(lang, 'dur.h', { h })
  return translate(lang, 'dur.m', { m })
}

/** The next obligatory prayer after `nowMinutes`, wrapping to tomorrow's Fajr. */
export function nextPrayer(times: PrayerTimes, nowMinutes: number): { key: PrayerKey; inMinutes: number; tomorrow: boolean } {
  const order: PrayerKey[] = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']
  for (const key of order) {
    if (times[key] > nowMinutes) return { key, inMinutes: times[key] - nowMinutes, tomorrow: false }
  }
  return { key: 'fajr', inMinutes: DAY - nowMinutes + times.fajr, tomorrow: true }
}

/** Hijri date from the browser's built-in Umm al-Qura calendar (works offline). */
export function hijriDate(now = new Date(), lang: Lang = 'en') {
  try {
    const text = new Intl.DateTimeFormat(localeFor(lang) + '-u-ca-islamic-umalqura', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Tashkent',
    }).format(now)
    return lang === 'en' ? text.replace(/\s*AH$/, ' AH') : text
  } catch {
    return ''
  }
}

export function uzLongDate(now = new Date(), lang: Lang = 'en') {
  try {
    return new Intl.DateTimeFormat(localeFor(lang), {
      weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Tashkent',
    }).format(now)
  } catch {
    return ''
  }
}
