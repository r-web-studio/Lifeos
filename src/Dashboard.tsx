import React, { useEffect, useMemo, useRef, useState } from 'react'
import { brand, heading, TAGS, dateKey, dayOffset, newId, seed, type Habit, type Note, type Store, type Tag, type Task } from './data'
import Bill from './Bill'
import Dictafone from './Dictafone'
import { formatDue, isOverdue, parseDictation, type ParsedItem } from './schedule'
import { DEFAULT_SETTINGS, PALETTES, THEMES, applyLook, type Settings } from './palettes'
import {
  PRAYER_INFO, PRAYER_KEYS, REGIONS, durationText, formatClock, hijriDate, nextPrayer,
  prayerTimes, uzLongDate, uzMinutes,
} from './prayer'
import {
  AUDIO_ACCEPT, addTracks, formatBytes, formatTime, getTrackBlob, listTracks, musicSupported,
  removeTrack, type TrackMeta,
} from './music'
import type { SessionUser } from './auth'

const STORE_PREFIX = 'personal-os-store:'
const SETTINGS_PREFIX = 'personal-os-settings:'
const LEGACY_STORE_KEY = 'personal-os-v1'

function isStore(value: unknown): value is Store {
  const s = value as Store
  return !!s && Array.isArray(s.tasks) && Array.isArray(s.habits) && Array.isArray(s.notes)
}

function loadStore(userId: string): Store {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + userId)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (isStore(parsed)) return parsed
    }
    // First account on this device: carry over the data from the single-user version.
    const legacy = localStorage.getItem(LEGACY_STORE_KEY)
    if (legacy) {
      const parsed = JSON.parse(legacy)
      if (isStore(parsed)) {
        localStorage.removeItem(LEGACY_STORE_KEY)
        return parsed
      }
    }
  } catch (err) {
    // Storage unavailable or unreadable: start from the sample day.
  }
  return seed()
}

function loadSettings(userId: string): Settings {
  const next: Settings = { ...DEFAULT_SETTINGS }
  try {
    const raw = localStorage.getItem(SETTINGS_PREFIX + userId)
    if (!raw) return next
    const saved = JSON.parse(raw) as Partial<Settings>
    if (saved.palette && PALETTES.some(p => p.id === saved.palette)) next.palette = saved.palette
    if (saved.theme && THEMES.some(t => t.id === saved.theme)) next.theme = saved.theme
    if (saved.region && REGIONS.some(r => r.id === saved.region)) next.region = saved.region
  } catch (err) {
    // Ignore broken settings and use the defaults.
  }
  return next
}

/* ---------------------------------- icons ---------------------------------- */

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
const IconCheck = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></svg>
const IconSliders = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.4" /><circle cx="8" cy="17" r="2.4" /></svg>
const IconClose = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M6 6l12 12M18 6L6 18" /></svg>
const IconPlay = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
const IconPause = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>
const IconPrev = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14" {...stroke} strokeWidth={2} /><path d="M19 6v12l-9-6z" fill="currentColor" /></svg>
const IconNext = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 5v14" {...stroke} strokeWidth={2} /><path d="M5 6v12l9-6z" fill="currentColor" /></svg>
const IconShuffle = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M3 7h3.5l3 4M3 17h3.5l10-10H20M14 14l2.5 3H20" /><path d="M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5" /></svg>
const IconMusic = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></svg>

/* ---------------------------------- music ---------------------------------- */

function useMusic() {
  const [tracks, setTracks] = useState<TrackMeta[]>([])
  const [ready, setReady] = useState(false)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [duration, setDuration] = useState(0)
  const [shuffle, setShuffle] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef<string | null>(null)
  const currentIdRef = useRef<string | null>(null)
  const tracksRef = useRef<TrackMeta[]>([])
  tracksRef.current = tracks
  currentIdRef.current = currentId

  useEffect(() => {
    let cancelled = false
    if (!musicSupported()) {
      setReady(true)
      return
    }
    listTracks()
      .then(list => { if (!cancelled) { setTracks(list); setReady(true) } })
      .catch(() => { if (!cancelled) { setError('Saved music could not be loaded in this browser.'); setReady(true) } })
    return () => { cancelled = true }
  }, [])

  useEffect(() => () => {
    audioRef.current?.pause()
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
  }, [])

  function releaseUrl() {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current)
      urlRef.current = null
    }
  }

  async function playTrack(id: string) {
    const audio = audioRef.current
    if (!audio) return
    setError('')
    try {
      const blob = await getTrackBlob(id)
      if (!blob) {
        setError('That track is no longer in storage. Add the file again.')
        return
      }
      releaseUrl()
      const url = URL.createObjectURL(blob)
      urlRef.current = url
      audio.src = url
      currentIdRef.current = id
      setCurrentId(id)
      setElapsed(0)
      setDuration(0)
      try {
        await audio.play()
      } catch (err) {
        setError('This file could not be played. Your browser may not support its format.')
      }
    } catch (err) {
      setError('This file could not be opened from storage.')
    }
  }

  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    const list = tracksRef.current
    if (!list.length) return
    if (!currentIdRef.current) {
      playTrack(list[0].id)
      return
    }
    if (audio.paused) audio.play().catch(() => setError('This file could not be played.'))
    else audio.pause()
  }

  function neighbour(dir: 1 | -1) {
    const list = tracksRef.current
    if (!list.length) return null
    const cur = list.findIndex(t => t.id === currentIdRef.current)
    if (shuffle && list.length > 1) {
      let i = Math.floor(Math.random() * list.length)
      if (i === cur) i = (i + 1) % list.length
      return list[i].id
    }
    if (cur === -1) return dir === 1 ? list[0].id : list[list.length - 1].id
    return list[(cur + dir + list.length) % list.length].id
  }

  function next() {
    const id = neighbour(1)
    if (id) playTrack(id)
  }

  function prev() {
    const audio = audioRef.current
    if (audio && currentIdRef.current && audio.currentTime > 3) {
      audio.currentTime = 0
      return
    }
    const id = neighbour(-1)
    if (id) playTrack(id)
  }

  function seek(value: number) {
    const audio = audioRef.current
    if (audio && currentIdRef.current) {
      audio.currentTime = value
      setElapsed(value)
    }
  }

  async function add(files: File[]) {
    if (!files.length) return
    setAdding(true)
    setError('')
    try {
      const result = await addTracks(files)
      setTracks(await listTracks())
      if (result.added === 0) setError('No audio files were found in that selection. Try MP3, M4A, OGG, WAV or FLAC.')
      else if (result.skipped > 0) setError(result.added + ' added, ' + result.skipped + ' skipped because they were not audio.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the music.')
    }
    setAdding(false)
  }

  async function remove(id: string) {
    try {
      if (currentIdRef.current === id) {
        const audio = audioRef.current
        audio?.pause()
        if (audio) {
          audio.removeAttribute('src')
          audio.load()
        }
        releaseUrl()
        currentIdRef.current = null
        setCurrentId(null)
        setPlaying(false)
        setElapsed(0)
        setDuration(0)
      }
      await removeTrack(id)
      setTracks(await listTracks())
    } catch (err) {
      setError('That track could not be removed.')
    }
  }

  const audioProps = {
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onTimeUpdate: (e: React.SyntheticEvent<HTMLAudioElement>) => setElapsed(e.currentTarget.currentTime || 0),
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLAudioElement>) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0),
    onEnded: () => next(),
    onError: () => { if (currentIdRef.current) setError('This file could not be played. Your browser may not support its format.') },
  }

  const current = tracks.find(t => t.id === currentId) || null
  return {
    tracks, ready, adding, error, currentId, current, playing, elapsed, duration, shuffle, setShuffle,
    audioRef, audioProps, add, remove, playTrack, toggle, next, prev, seek, dismissError: () => setError(''),
  }
}

/* --------------------------------- helpers --------------------------------- */

const fmtDay = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const fmtLong = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

// Days in a row ending today; an unchecked today does not break the streak yet.
function streakOf(habit: Habit) {
  let n = 0
  for (let i = 0; i >= -3650; i--) {
    if (habit.history[dateKey(dayOffset(i))]) n++
    else if (i !== 0) break
  }
  return n
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/* ------------------------------- prayer panel ------------------------------ */

function PrayerPanel({ regionId, onRegion, now }: { regionId: string; onRegion: (id: string) => void; now: Date }) {
  const region = REGIONS.find(r => r.id === regionId) || REGIONS[0]
  const dayStamp = dateKey(new Date(now.getTime() + 5 * 3600000))
  // Recalculate when the region changes or the Uzbekistan date rolls over.
  const times = useMemo(() => prayerTimes(now, region), [dayStamp, region.id])
  const nowMin = uzMinutes(now)
  const next = nextPrayer(times, nowMin)
  const hijri = hijriDate(now)
  const longDate = uzLongDate(now)

  return <section className="prayer" aria-labelledby="prayer-title">
    <div className="prayer-head">
      <div>
        <h2 id="prayer-title">Prayer times</h2>
        <p className="prayer-sub">{longDate}{hijri ? ' · ' + hijri : ''}</p>
      </div>
      <label className="region-pick">
        <span className="visually-hidden">Region in Uzbekistan</span>
        <select value={region.id} onChange={e => onRegion(e.target.value)} aria-label="Region in Uzbekistan">
          {REGIONS.map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}</option>)}
        </select>
      </label>
    </div>
    <ol className="prayer-times">
      {PRAYER_KEYS.map(key => {
        const isNext = next.key === key
        const passed = times[key] <= nowMin && !isNext
        return <li key={key} className={'prayer-tile' + (isNext ? ' next' : passed ? ' passed' : '') + (key === 'sunrise' ? ' info' : '')}>
          <span className="p-ar" lang="ar" dir="rtl">{PRAYER_INFO[key].arabic}</span>
          <span className="p-label">{PRAYER_INFO[key].label}</span>
          <b>{formatClock(times[key])}</b>
        </li>
      })}
    </ol>
    <p className="prayer-next">
      <span className="prayer-dot" aria-hidden="true" />
      Next: <b>{PRAYER_INFO[next.key].label}</b>{next.tomorrow ? ' tomorrow' : ''} in {durationText(next.inMinutes)}
      <span className="prayer-method">Fajr 18° · Isha 15° · Hanafi Asr · {region.city}</span>
    </p>
  </section>
}

/* ---------------------------------- drawer --------------------------------- */

function SettingsDrawer({ settings, user, onChange, onClose, onSignOut }: {
  settings: Settings
  user: SessionUser
  onChange: (patch: Partial<Settings>) => void
  onClose: () => void
  onSignOut: () => void
}) {
  const initial = user.name.trim().charAt(0).toUpperCase() || '?'
  return <div className="drawer-backdrop" onClick={onClose}>
    <aside className="drawer" role="dialog" aria-modal="true" aria-label="Appearance and account" onClick={e => e.stopPropagation()}>
      <div className="drawer-head">
        <h2>Make it yours</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings"><IconClose /></button>
      </div>

      <div className="drawer-section">
        <h3>Colour palette</h3>
        <div className="palette-grid">
          {PALETTES.map(p => <button key={p.id} type="button" className="palette-option" aria-pressed={settings.palette === p.id}
            onClick={() => onChange({ palette: p.id })}>
            <span className="swatch" aria-hidden="true">{p.swatch.map(c => <i key={c} style={{ background: c }} />)}</span>
            <span className="option-text"><strong>{p.name}</strong><em>{p.note}</em></span>
          </button>)}
        </div>
      </div>

      <div className="drawer-section">
        <h3>Islamic theme</h3>
        <div className="theme-grid">
          {THEMES.map(t => <button key={t.id} type="button" className="theme-option" aria-pressed={settings.theme === t.id}
            onClick={() => onChange({ theme: t.id })}>
            <span className="theme-swatch" data-preview={t.id} aria-hidden="true" />
            <span className="option-text"><strong>{t.name}</strong><em>{t.note}</em></span>
          </button>)}
        </div>
      </div>

      <div className="drawer-section">
        <h3>Prayer region</h3>
        <select className="region-select" aria-label="Prayer region" value={settings.region}
          onChange={e => onChange({ region: e.target.value })}>
          {REGIONS.map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}</option>)}
        </select>
        <p className="drawer-note">Times are calculated on your device from each region's coordinates, so they also work offline. They can differ by a minute or two from your local mosque calendar.</p>
      </div>

      <div className="drawer-section">
        <h3>Account</h3>
        <div className="account-box">
          <span className="avatar" aria-hidden="true">{initial}</span>
          <div><strong>{user.name}</strong><em>{user.email} · {user.provider === 'google' ? 'Google account' : 'Local account'}</em></div>
        </div>
        <button type="button" className="btn ghost" onClick={onSignOut}>Sign out</button>
        <p className="drawer-note">Your data stays on this device after signing out, and comes back when you sign in again.</p>
      </div>
    </aside>
  </div>
}

/* -------------------------------- dashboard -------------------------------- */

export default function Dashboard({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const [settings, setSettings] = useState<Settings>(() => loadSettings(user.id))
  const [drawer, setDrawer] = useState(false)
  const [store, setStore] = useState<Store>(() => loadStore(user.id))
  const [range, setRange] = useState(7)
  const [selected, setSelected] = useState<number | null>(null)
  const [habitName, setHabitName] = useState('')
  const [taskTitle, setTaskTitle] = useState('')
  const [taskTag, setTaskTag] = useState<Tag>('work')
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all')
  const [query, setQuery] = useState('')
  const [noteText, setNoteText] = useState('')
  const [now, setNow] = useState(() => new Date())
  const music = useMusic()
  // Ids of the tasks/notes added by the latest dictation, so it can be undone or replaced.
  const dictationBatch = useRef<string[]>([])

  useEffect(() => {
    applyLook(settings)
  }, [settings.palette, settings.theme])

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_PREFIX + user.id, JSON.stringify(settings))
    } catch (err) {
      // Storage full or private mode: settings still apply for this visit.
    }
  }, [settings, user.id])

  useEffect(() => {
    try {
      localStorage.setItem(STORE_PREFIX + user.id, JSON.stringify(store))
    } catch (err) {
      // Storage full or private mode: the page still works for this visit.
    }
  }, [store, user.id])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 20000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer])

  const updateSettings = (patch: Partial<Settings>) => setSettings(s => ({ ...s, ...patch }))

  const todayKey = dateKey(now)
  const { tasks, habits, notes } = store

  const days = Array.from({ length: range }, (_, i) => {
    const d = dayOffset(i - range + 1)
    const key = dateKey(d)
    return { d, key, done: habits.filter(h => h.history[key]).length }
  })
  const active = clamp(selected ?? days.length - 1, 0, days.length - 1)
  const peak = Math.max(1, ...days.map(x => x.done))
  const doneToday = habits.filter(h => h.history[todayKey]).length
  const score = habits.length ? Math.round(doneToday / habits.length * 100) : 0
  const avg = habits.length ? Math.round(days.reduce((a, x) => a + x.done, 0) / days.length / habits.length * 100) : 0
  const doneTasks = tasks.filter(t => t.done).length

  const q = query.trim().toLowerCase()
  // Open tasks first, scheduled ones in time order, then the rest; finished tasks at the end.
  const visibleTasks = tasks
    .filter(t => (filter === 'all' || (filter === 'done') === t.done) && t.title.toLowerCase().includes(q))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity))
  const scheduledOpen = tasks.filter(t => !t.done && t.dueAt).length
  const sortedNotes = [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)

  function toggleHabit(id: string) {
    setStore(s => ({ ...s, habits: s.habits.map(h => h.id === id ? { ...h, history: { ...h.history, [todayKey]: !h.history[todayKey] } } : h) }))
  }
  function addHabit(e: React.FormEvent) {
    e.preventDefault()
    const name = habitName.trim()
    if (!name) return
    setStore(s => s.habits.some(h => h.name.toLowerCase() === name.toLowerCase())
      ? s
      : { ...s, habits: [...s.habits, { id: newId(), name, history: {} }] })
    setHabitName('')
  }
  function removeHabit(id: string) {
    setStore(s => ({ ...s, habits: s.habits.filter(h => h.id !== id) }))
  }
  function addTask(e: React.FormEvent) {
    e.preventDefault()
    const title = taskTitle.trim()
    if (!title) return
    setStore(s => ({ ...s, tasks: [{ id: newId(), title, tag: taskTag, done: false }, ...s.tasks] }))
    setTaskTitle('')
  }
  function toggleTask(id: string) {
    setStore(s => ({ ...s, tasks: s.tasks.map(t => t.id === id ? { ...t, done: !t.done } : t) }))
  }
  function removeTask(id: string) {
    setStore(s => ({ ...s, tasks: s.tasks.filter(t => t.id !== id) }))
  }
  // Dictation: parse every clause, add scheduled tasks / plain tasks / notes, and remember the
  // batch so "Undo" can take it back or a correction can replace it without duplicates.
  function scheduleDictation(text: string): ParsedItem[] {
    const items = parseDictation(text, new Date())
    if (!items.length) return []
    const previous = new Set(dictationBatch.current)
    const stamp = Date.now()
    const newTasks: Task[] = items.filter(i => i.kind === 'task').map(i => ({
      id: newId(), title: i.title, tag: i.tag, done: false, dueAt: i.dueAt, durationMin: i.durationMin, source: 'dictation' as const,
    }))
    const newNotes: Note[] = items.filter(i => i.kind === 'note').map((i, n) => ({
      id: newId(), text: i.title, at: stamp + n, pinned: false,
    }))
    dictationBatch.current = [...newTasks.map(t => t.id), ...newNotes.map(n => n.id)]
    setStore(s => ({
      ...s,
      tasks: [...newTasks, ...s.tasks.filter(t => !previous.has(t.id))],
      notes: [...newNotes, ...s.notes.filter(n => !previous.has(n.id))],
    }))
    return items
  }
  function undoDictation() {
    const previous = new Set(dictationBatch.current)
    dictationBatch.current = []
    setStore(s => ({
      ...s,
      tasks: s.tasks.filter(t => !previous.has(t.id)),
      notes: s.notes.filter(n => !previous.has(n.id)),
    }))
  }
  function keepDictation() {
    dictationBatch.current = []
  }
  function addNote(e: React.FormEvent) {
    e.preventDefault()
    const text = noteText.trim()
    if (!text) return
    setStore(s => ({ ...s, notes: [{ id: newId(), text, at: Date.now(), pinned: false }, ...s.notes] }))
    setNoteText('')
  }
  function togglePin(id: string) {
    setStore(s => ({ ...s, notes: s.notes.map(n => n.id === id ? { ...n, pinned: !n.pinned } : n) }))
  }
  function removeNote(id: string) {
    setStore(s => ({ ...s, notes: s.notes.filter(n => n.id !== id) }))
  }
  function clearAll() {
    if (window.confirm('Clear all habits, tasks and notes for this account on this device? This cannot be undone.')) {
      setStore({ tasks: [], habits: [], notes: [] })
    }
  }
  function chooseFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget
    const files = Array.from(input.files || [])
    input.value = ''
    music.add(files)
  }

  const initial = user.name.trim().charAt(0).toUpperCase() || '?'
  const totalMusicBytes = music.tracks.reduce((a, t) => a + t.size, 0)
  const currentTrackIndex = music.tracks.findIndex(t => t.id === music.currentId)

  return <main className={'dashboard' + (music.tracks.length ? ' has-player' : '')}>
    <header className="bar">
      <div className="brand"><i aria-hidden="true" /><strong>{brand}</strong></div>
      <div className="bar-right">
        <span className="date-pill">{fmtLong(now)}</span>
        <span className="user-chip"><span className="avatar" aria-hidden="true">{initial}</span>{user.name}</span>
        <button type="button" className="icon-btn bordered" onClick={() => setDrawer(true)} aria-label="Appearance and account settings" aria-haspopup="dialog"><IconSliders /></button>
      </div>
    </header>

    <section className="intro">
      <div>
        <h1>{heading}</h1>
        <p>Dictate your day, think it through with Bill, and keep habits, notes, prayer times and music in one place.</p>
      </div>
      <div className="switch" role="group" aria-label="Chart range">
        {[7, 14, 30].map(n => <button key={n} type="button" aria-pressed={range === n}
          onClick={() => { setSelected(null); setRange(n) }}>{n} days</button>)}
      </div>
    </section>

    <article className="hero" aria-label="Today at a glance">
      <div className="hero-left">
        <div className="ring" style={{ '--p': score } as React.CSSProperties}>
          <div className="ring-in">
            <b>{score}%</b>
            <span>daily routine</span>
          </div>
        </div>
        <p className="ring-cap">{habits.length ? doneToday + ' of ' + habits.length + ' habits done today' : 'No habits yet. Add one below.'}</p>
      </div>
      <div className="hero-right">
        <div className="stats">
          <div><span>Habits today</span><b>{doneToday}<small> / {habits.length}</small></b></div>
          <div><span>Tasks done</span><b>{doneTasks}<small> / {tasks.length}</small></b></div>
          <div><span>{range}-day average</span><b>{avg}%</b></div>
        </div>
        <div className="chart">
          <div className="chart-head">
            <h2>Routine over time</h2>
            <output>{fmtDay(days[active].d)}: {days[active].done} of {habits.length} habits</output>
          </div>
          <div className={'bars' + (range === 7 ? '' : ' compact')} role="group" aria-label="Habits completed per day">
            {days.map((day, i) => <button key={day.key} type="button" aria-pressed={active === i}
              aria-label={fmtDay(day.d) + ', ' + day.done + ' of ' + habits.length + ' habits'}
              onClick={() => setSelected(i)}>
              <span className="bar" style={{ height: Math.max(4, day.done / peak * 86) + '%' }} />
              <em>{range === 7
                ? day.d.toLocaleDateString('en-GB', { weekday: 'short' })
                : range === 14 || i % 5 === 0 || i === days.length - 1 ? day.d.getDate() : ''}</em>
            </button>)}
          </div>
        </div>
      </div>
    </article>

    <Dictafone now={now} onSchedule={scheduleDictation} onUndo={undoDictation} onKeep={keepDictation} />

    <PrayerPanel regionId={settings.region} onRegion={id => updateSettings({ region: id })} now={now} />

    <div className="workspace">
      <div className="col">
        <section aria-labelledby="habits-title">
          <div className="sec-head">
            <h2 id="habits-title">Habits</h2>
            <span className="count">{doneToday} of {habits.length} done today</span>
          </div>
          {habits.length > 0 && <ul className="rows habits">
            {habits.map(h => {
              const done = !!h.history[todayKey]
              const st = streakOf(h)
              return <li key={h.id} className={done ? 'done' : ''}>
                <button type="button" className="check" aria-pressed={done}
                  aria-label={(done ? 'Mark not done today: ' : 'Mark done today: ') + h.name} onClick={() => toggleHabit(h.id)}>
                  <IconCheck />
                </button>
                <div className="row-main">
                  <span className="row-title">{h.name}</span>
                  <span className="row-meta">{st > 0 ? st + '-day streak' : 'No streak yet'}</span>
                </div>
                <div className="dots" aria-hidden="true">
                  {[-6, -5, -4, -3, -2, -1, 0].map(i => {
                    const on = !!h.history[dateKey(dayOffset(i))]
                    return <span key={i} className={(on ? 'on' : 'off') + (i === 0 ? ' today' : '')} title={on ? 'Done' : 'Not done'} />
                  })}
                </div>
                <button type="button" className="remove" aria-label={'Remove habit: ' + h.name} onClick={() => removeHabit(h.id)}>
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            })}
          </ul>}
          {!habits.length && <p className="empty">No habits yet. Start with one small thing you want to do most days.</p>}
          <form className="add" onSubmit={addHabit}>
            <input aria-label="New habit" placeholder="Add a habit, like “Stretch for 5 minutes”" value={habitName} onChange={e => setHabitName(e.target.value)} />
            <button type="submit" className="btn">Add habit</button>
          </form>
        </section>

        <section aria-labelledby="tasks-title">
          <div className="sec-head">
            <h2 id="tasks-title">Tasks</h2>
            <span className="count">{doneTasks} of {tasks.length} done{scheduledOpen ? ' · ' + scheduledOpen + ' scheduled' : ''}</span>
          </div>
          <div className="task-tools">
            <div className="pills" role="group" aria-label="Filter tasks">
              {(['all', 'open', 'done'] as const).map(f => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'open' ? 'Open' : f === 'done' ? 'Done' : 'All'}
              </button>)}
            </div>
            <input type="search" className="search" aria-label="Search tasks" placeholder="Search tasks" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          {visibleTasks.length > 0 && <ul className="rows tasks">
            {visibleTasks.map(t => <li key={t.id} className={t.done ? 'done' : ''}>
              <button type="button" className="check square" aria-pressed={t.done}
                aria-label={(t.done ? 'Mark as open: ' : 'Mark as done: ') + t.title} onClick={() => toggleTask(t.id)}>
                <IconCheck />
              </button>
              <div className="row-main">
                <span className="row-title">{t.title}</span>
                {(t.dueAt || t.durationMin) && <span className="row-meta task-meta">
                  {t.dueAt && <span className={'due-chip' + (!t.done && isOverdue(t.dueAt, now) ? ' overdue' : '') + (t.done ? ' past' : '')}>
                    {!t.done && isOverdue(t.dueAt, now) ? 'Overdue · ' : ''}{formatDue(t.dueAt, now)}
                  </span>}
                  {t.durationMin ? <span className="dur-chip">{t.durationMin} min</span> : null}
                </span>}
              </div>
              <span className={'tag tag-' + t.tag}>{t.tag}</span>
              <button type="button" className="remove" aria-label={'Delete task: ' + t.title} onClick={() => removeTask(t.id)}>
                <span aria-hidden="true">×</span>
              </button>
            </li>)}
          </ul>}
          {!visibleTasks.length && <p className="empty">{tasks.length
            ? 'No tasks match this view. Try another filter or clear the search.'
            : 'Nothing on the list. Add the first thing you want to get done.'}</p>}
          <form className="add task-add" onSubmit={addTask}>
            <input aria-label="New task" placeholder="Add a task…" value={taskTitle} onChange={e => setTaskTitle(e.target.value)} />
            <select aria-label="Task area" value={taskTag} onChange={e => setTaskTag(e.target.value as Tag)}>
              {TAGS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button type="submit" className="btn">Add task</button>
          </form>
        </section>
      </div>

      <div className="col">
        <Bill userId={user.id} userName={user.name} />

        <section aria-labelledby="notes-title">
          <div className="sec-head">
            <h2 id="notes-title">Notes</h2>
            <span className="count">{notes.length} saved</span>
          </div>
          <form className="note-form" onSubmit={addNote}>
            <textarea aria-label="New note" placeholder="A thought, a link, something to remember…" rows={3}
              value={noteText} onChange={e => setNoteText(e.target.value)} />
            <button type="submit" className="btn">Save note</button>
          </form>
          {sortedNotes.length > 0 && <div className="notes">
            {sortedNotes.map(n => <article key={n.id} className={'note' + (n.pinned ? ' pinned' : '')}>
              {n.pinned && <span className="pin-flag">Pinned</span>}
              <p>{n.text}</p>
              <div className="note-foot">
                <time dateTime={new Date(n.at).toISOString()}>
                  {new Date(n.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })},{' '}
                  {new Date(n.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                </time>
                <div className="note-actions">
                  <button type="button" onClick={() => togglePin(n.id)}>{n.pinned ? 'Unpin' : 'Pin'}</button>
                  <button type="button" className="danger" onClick={() => removeNote(n.id)}>Delete</button>
                </div>
              </div>
            </article>)}
          </div>}
          {!sortedNotes.length && <p className="empty">No notes yet. Ideas you save here stay in this browser.</p>}
        </section>

        <section aria-labelledby="music-title">
          <div className="sec-head">
            <h2 id="music-title">Music</h2>
            <span className="count">{music.tracks.length ? music.tracks.length + (music.tracks.length === 1 ? ' track · ' : ' tracks · ') + formatBytes(totalMusicBytes) : 'Empty'}</span>
          </div>
          <p className="music-hint">Add your own audio files. They are saved on this device, so they play again offline.</p>
          <div className="music-add">
            <label className={'btn file-btn' + (!music.ready || music.adding ? ' busy' : '')}>
              <input type="file" className="visually-hidden" accept={AUDIO_ACCEPT} multiple
                disabled={!music.ready || music.adding} onChange={chooseFiles} aria-label="Add music files" />
              <IconMusic /> {music.adding ? 'Saving…' : 'Add music files'}
            </label>
            <span className="music-formats">MP3, M4A, OGG, WAV, FLAC</span>
          </div>
          {music.error && <p className="form-msg error" role="alert">{music.error}
            <button type="button" onClick={music.dismissError} aria-label="Dismiss message">×</button></p>}
          {music.tracks.length > 0 && <ul className="rows tracklist">
            {music.tracks.map(t => {
              const current = t.id === music.currentId
              return <li key={t.id} className={current ? 'current' : ''}>
                <button type="button" className="track-play" aria-label={(current && music.playing ? 'Pause ' : 'Play ') + t.name}
                  onClick={() => { if (current) music.toggle(); else music.playTrack(t.id) }}>
                  {current && music.playing ? <IconPause /> : <IconPlay />}
                </button>
                <div className="row-main">
                  <span className="row-title">{t.name}</span>
                  <span className="row-meta">{formatBytes(t.size)}{current ? ' · ' + (music.playing ? 'Playing' : 'Paused') : ''}</span>
                </div>
                <button type="button" className="remove" aria-label={'Remove track: ' + t.name} onClick={() => music.remove(t.id)}>
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            })}
          </ul>}
          {music.ready && !music.tracks.length && <p className="empty">No music yet. Add MP3, M4A, OGG, WAV or FLAC files and they will be waiting here next time, even without internet.</p>}
        </section>
      </div>
    </div>

    <footer className="page-foot">
      <span>Your habits, tasks, notes, music and chats are saved in this browser for {user.name}. Only messages you send to Bill leave this device.</span>
      <button type="button" onClick={clearAll}>Clear all data</button>
    </footer>

    {music.tracks.length > 0 && <section className="player" aria-label="Music player">
      <div className="player-now">
        <span className={'player-disc' + (music.playing ? ' spinning' : '')} aria-hidden="true"><IconMusic /></span>
        <div>
          <strong>{music.current ? music.current.name : 'Choose a track to play'}</strong>
          <span>{music.current ? (music.playing ? 'Playing' : 'Paused') : music.tracks.length + ' tracks saved offline'}</span>
        </div>
      </div>
      <div className="player-controls">
        <button type="button" onClick={music.prev} aria-label="Previous track" disabled={!music.tracks.length}><IconPrev /></button>
        <button type="button" className="play-btn" onClick={music.toggle} aria-label={music.playing ? 'Pause' : 'Play'}><IconPlay /></button>
        <button type="button" onClick={music.next} aria-label="Next track" disabled={!music.tracks.length}><IconNext /></button>
        <button type="button" className="shuffle-btn" aria-pressed={music.shuffle} aria-label="Shuffle" onClick={() => music.setShuffle(v => !v)}><IconShuffle /></button>
      </div>
      <div className="player-seek">
        <time>{formatTime(music.elapsed)}</time>
        <input type="range" aria-label="Seek in track" min={0} max={Math.max(1, music.duration)} step={0.5}
          value={Math.min(music.elapsed, Math.max(1, music.duration))} disabled={!music.current}
          style={{ '--p': music.duration ? music.elapsed / music.duration * 100 : 0 } as React.CSSProperties}
          onChange={e => music.seek(Number(e.target.value))} />
        <time>{formatTime(music.duration)}</time>
      </div>
      <span className="player-index" aria-hidden="true">{currentTrackIndex >= 0 ? (currentTrackIndex + 1) + ' / ' + music.tracks.length : ''}</span>
    </section>}

    <audio ref={music.audioRef} {...music.audioProps} preload="metadata" hidden />

    {drawer && <SettingsDrawer settings={settings} user={user} onChange={updateSettings}
      onClose={() => setDrawer(false)} onSignOut={onSignOut} />}
  </main>
}
