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
export function seed(): Store {
  return {
    habits: [
      { id: 'h1', name: 'Morning pages', history: history([1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1], true) },
      { id: 'h2', name: 'Move for 30 minutes', history: history([1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1], true) },
      { id: 'h3', name: 'Deep work, 90 minutes', history: history([0, 1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1], false) },
      { id: 'h4', name: 'Read 20 pages', history: history([1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1], true) },
      { id: 'h5', name: 'Lights out by 11', history: history([1, 1, 0, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1], false) },
    ],
    tasks: [
      { id: 't1', title: "Sketch the week's three outcomes", tag: 'work', done: false },
      { id: 't2', title: 'Book dentist appointment', tag: 'life', done: false },
      { id: 't3', title: 'Walk after lunch', tag: 'health', done: true },
      { id: 't4', title: 'Finish chapter 4 notes', tag: 'learn', done: false },
      { id: 't5', title: 'Reply to Sam about Saturday', tag: 'life', done: false },
    ],
    notes: [
      { id: 'n1', text: 'Weekly review on Sundays: what moved, what stalled, what to drop.', at: Date.now() - 1000 * 60 * 60 * 20, pinned: true },
      { id: 'n2', text: 'Books to look up: Four Thousand Weeks, Slow Productivity.', at: Date.now() - 1000 * 60 * 60 * 44, pinned: false },
    ],
  }
}
