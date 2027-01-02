import { translate, type Lang } from './i18n'

export const brand = 'Personal OS'
export const heading = 'Today'

export type Tag = 'work' | 'life' | 'health' | 'learn'
export const TAGS: Tag[] = ['work', 'life', 'health', 'learn']

// dueAt (epoch ms) and durationMin are optional so older saved tasks still load unchanged.
export type Task = { id: string; title: string; done: boolean; tag: Tag; dueAt?: number; durationMin?: number; source?: 'dictation' }
export type Habit = { id: string; name: string; history: Record<string, boolean> }
export type Note = { id: string; text: string; at: number; pinned: boolean }
export type Store = { tasks: Task[]; habits: Habit[]; notes: Note[] }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

// Local calendar date as YYYY-MM-DD, so days match the person's own clock.
export function dateKey(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return d.getFullYear() + '-' + m + '-' + day
}

// Noon of today shifted by n days (DST-safe and easy to format).
export function dayOffset(n: number) {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + n)
  return d
}

// Turn a 13-day pattern into dated history for the days before today.
function history(filled: number[], todayDone: boolean): Record<string, boolean> {
  const h: Record<string, boolean> = {}
  filled.forEach((v, i) => {
    if (v) h[dateKey(dayOffset(i - filled.length))] = true
  })
  if (todayDone) h[dateKey(dayOffset(0))] = true
  return h
}

// Sample data shown on first visit: the last two weeks of habits plus a few tasks and notes.
// Names are written in the language the app was first opened in; after that they are the user's own data.
export function seed(lang: Lang = 'en'): Store {
  const s = (key: Parameters<typeof translate>[1]) => translate(lang, key)
  return {
    habits: [
      { id: 'h1', name: s('seed.h1'), history: history([1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1], true) },
      { id: 'h2', name: s('seed.h2'), history: history([1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1], true) },
      { id: 'h3', name: s('seed.h3'), history: history([0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1], false) },
      { id: 'h4', name: s('seed.h4'), history: history([1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1], true) },
      { id: 'h5', name: s('seed.h5'), history: history([1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1], false) },
    ],
    tasks: [
      { id: 't1', title: s('seed.t1'), tag: 'work', done: false },
      { id: 't2', title: s('seed.t2'), tag: 'life', done: false },
      { id: 't3', title: s('seed.t3'), tag: 'health', done: true },
      { id: 't4', title: s('seed.t4'), tag: 'learn', done: false },
      { id: 't5', title: s('seed.t5'), tag: 'life', done: false },
    ],
    notes: [
      { id: 'n1', text: s('seed.n1'), at: Date.now() - 1000 * 60 * 60 * 20, pinned: true },
      { id: 'n2', text: s('seed.n2'), at: Date.now() - 1000 * 60 * 60 * 44, pinned: false },
    ],
  }
}
