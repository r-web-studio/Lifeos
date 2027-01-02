import React, { useEffect, useRef, useState } from 'react'
import { dueSentence, type ParsedItem } from './schedule'
import type { T } from './i18n'
import { useI18n } from './i18n-react'

/* ------------------------- browser speech recognition ---------------------- */

type SpeechAlternative = { transcript: string }
type SpeechResult = { isFinal: boolean; length: number; [i: number]: SpeechAlternative }
type SpeechEvent = { resultIndex: number; results: { length: number; [i: number]: SpeechResult } }
type Recognizer = {
  continuous: boolean
  interimResults: boolean
  lang: string
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult: ((event: SpeechEvent) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
}
type RecognizerCtor = new () => Recognizer

function recognizerCtor(): RecognizerCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

// After this much quiet, with words already heard, dictation stops by itself.
const SILENCE_MS = 3200

const SPEECH_LANGS: Array<{ id: string; label: string }> = [
  { id: 'en-US', label: 'English' },
  { id: 'uz-UZ', label: 'Oʻzbekcha' },
  { id: 'ru-RU', label: 'Русский' },
]
const LANG_KEY = 'personal-os-speech-lang'

function savedLang(fallback: string): string {
  try {
    const saved = localStorage.getItem(LANG_KEY)
    if (saved && SPEECH_LANGS.some(l => l.id === saved)) return saved
  } catch (err) { /* storage unavailable */ }
  return SPEECH_LANGS.some(l => l.id === fallback) ? fallback : 'en-US'
}

// Ask for the microphone first. This surfaces the real reason voice input is not working
// (blocked, embedded window, missing device, busy device) before recognition even starts.
async function requestMic(t: T): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return t('dictafone.err.noHttps')
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    stream.getTracks().forEach(track => track.stop())
    return ''
  } catch (err) {
    const name = (err as { name?: string } | null)?.name || ''
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      if (typeof window !== 'undefined' && window.self !== window.top) {
        return t('dictafone.err.iframe')
      }
      return errorText('not-allowed', t)
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return errorText('audio-capture', t)
    if (name === 'NotReadableError' || name === 'AbortError') return t('dictafone.err.busy')
    return errorText(undefined, t)
  }
}

function errorText(code: string | undefined, t: T, speechName?: string) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return t('dictafone.err.notAllowed')
    case 'audio-capture':
      return t('dictafone.err.noMic')
    case 'network':
      return t('dictafone.err.network')
    case 'no-speech':
      return t('dictafone.err.noSpeech')
    case 'language-not-supported':
      return t('dictafone.err.lang', { language: speechName || '' })
    default:
      return t('dictafone.err.generic')
  }
}

/* ---------------------------------- icons --------------------------------- */

const IconMic = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" /></svg>
const IconStop = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" /></svg>
const IconTick = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>

/* -------------------------------- component ------------------------------- */

type Attempt = { heard: string; items: ParsedItem[]; at: number }

export default function Dictafone({ now, onSchedule, onUndo, onKeep }: {
  now: Date
  // Adds the parsed items to the day (replacing items from the previous dictation) and returns what was parsed.
  onSchedule: (text: string) => ParsedItem[]
  // Removes the items added by the latest dictation.
  onUndo: () => void
  // Called when the user moves on, so the next dictation adds to the list instead of replacing it.
  onKeep: () => void
}) {
  const { t, lang: uiLang, locale, speechLang } = useI18n()
  // The recogniser's language can differ from the interface language; the interface language is the default.
  const speechName = SPEECH_LANGS.find(l => l.id === lang)?.label || ''
  const supported = !!recognizerCtor()
  const [text, setText] = useState('')
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [asking, setAsking] = useState(false) // waiting for the microphone permission prompt
  const [lang, setLang] = useState(() => savedLang(speechLang))
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [undoable, setUndoable] = useState(false)

  const recRef = useRef<Recognizer | null>(null)
  const finalRef = useRef('')
  const interimRef = useRef('')
  const failedRef = useRef(false)
  const silenceRef = useRef<number | null>(null)
  const stoppedRef = useRef(false) // the session was cancelled (not finished) on purpose
  const sessionRef = useRef(0) // ignored callbacks from an older recognizer
  const committingRef = useRef(false)

  function clearSilence() {
    if (silenceRef.current !== null) {
      window.clearTimeout(silenceRef.current)
      silenceRef.current = null
    }
  }

  // Finish a listening session: keep whatever was heard and schedule it straight away.
  function commit(heard: string) {
    const clean = heard.replace(/\s+/g, ' ').trim()
    if (!clean || committingRef.current) return
    committingRef.current = true
    const items = onSchedule(clean)
    setAttempt({ heard: clean, items, at: Date.now() })
    setUndoable(items.length > 0)
    setText(clean)
    committingRef.current = false
  }

  async function start() {
    const Ctor = recognizerCtor()
    if (!Ctor || listening || asking) return
    setError('')
    setInterim('')
    setAttempt(null)
    setUndoable(false)

    // 1. Get the microphone working first, so the user hears the real reason if it cannot be.
    setAsking(true)
    const problem = await requestMic(t)
    setAsking(false)
    if (problem) {
      setError(problem)
      return
    }

    // 2. Only now replace the previous note: anything already scheduled stays scheduled.
    if (text.trim()) onKeep()
    setText('')
    finalRef.current = ''
    interimRef.current = ''
    failedRef.current = false
    stoppedRef.current = false

    let rec: Recognizer
    try {
      rec = new Ctor()
    } catch (err) {
      setError(errorText(undefined, t))
      return
    }
    rec.lang = lang
    rec.continuous = true
    rec.interimResults = true
    rec.maxAlternatives = 1

    const session = ++sessionRef.current

    rec.onresult = event => {
      if (session !== sessionRef.current) return
      let finalText = ''
      let interimText = ''
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i]
        const words = result[0]?.transcript || ''
        if (result.isFinal) finalText += words + ' '
        else interimText += words + ' '
      }
      finalRef.current = finalText
      interimRef.current = interimText
      setText(finalText.replace(/\s+/g, ' ').trim())
      setInterim(interimText.replace(/\s+/g, ' ').trim())
      clearSilence()
      if (finalText.trim()) {
        silenceRef.current = window.setTimeout(() => {
          try { rec.stop() } catch (err) { /* already stopped */ }
        }, SILENCE_MS)
      }
    }

    rec.onerror = event => {
      if (session !== sessionRef.current) return
      const code = event.error
      if (code === 'aborted') return
      if (code !== 'no-speech') failedRef.current = true
      setError(errorText(code, t, speechName))
    }

    rec.onend = () => {
      if (session !== sessionRef.current) return
      clearSilence()
      recRef.current = null
      setListening(false)
      setInterim('')
      // Cancelled, or stopped by an error: keep the text already in the box, do not schedule half a note.
      if (stoppedRef.current || failedRef.current) return
      // Finished by the user or by the silence timer. Some browsers never mark the last words as
      // final before ending, so fall back to what was still showing as interim.
      const heard = finalRef.current.trim() ? finalRef.current : interimRef.current
      interimRef.current = ''
      commit(heard)
    }

    recRef.current = rec
    try {
      rec.start()
      setListening(true)
    } catch (err) {
      recRef.current = null
      sessionRef.current++
      setListening(false)
      setError(errorText(undefined, t))
    }
  }

  // Finish listening: onend then schedules whatever was heard, settled or still interim.
  function stop() {
    clearSilence()
    if (!recRef.current) {
      setListening(false)
      return
    }
    try { recRef.current.stop() } catch (err) { /* already stopped */ }
  }

  function toggleMic() {
    if (listening) stop()
    else void start()
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (listening) {
      stop()
      return
    }
    const heard = text.replace(/\s+/g, ' ').trim()
    if (!heard) return
    setError('')
    commit(heard)
  }

  // Take the batch back; the words stay in the box so they can be corrected and scheduled again.
  function undo() {
    onUndo()
    setUndoable(false)
    setAttempt(null)
  }

  // Done with this note: keep the tasks, forget the transcript so the next dictation adds to the list.
  function clearAll() {
    if (listening) {
      stoppedRef.current = true
      sessionRef.current++
      try { recRef.current?.abort() } catch (err) { /* already stopped */ }
      recRef.current = null
      setListening(false)
    }
    clearSilence()
    finalRef.current = ''
    interimRef.current = ''
    onKeep()
    setText('')
    setInterim('')
    setError('')
    setAttempt(null)
    setUndoable(false)
  }

  useEffect(() => () => {
    stoppedRef.current = true
    sessionRef.current++
    clearSilence()
    try { recRef.current?.abort() } catch (err) { /* nothing to stop */ }
  }, [])

  // If the browser never fires onend after an error, do not leave the mic stuck in "listening".
  useEffect(() => {
    if (!listening) return
    const guard = window.setTimeout(() => {
      if (recRef.current) {
        stoppedRef.current = true
        sessionRef.current++
        try { recRef.current.abort() } catch (err) { /* already stopped */ }
        recRef.current = null
        setListening(false)
        setInterim('')
        if (!failedRef.current) commit(finalRef.current.trim() ? finalRef.current : interimRef.current)
      }
    }, 45000)
    return () => window.clearTimeout(guard)
  }, [listening])

  const statusTitle = !supported
    ? t('dictafone.status.unsupported')
    : asking
      ? t('dictafone.status.asking')
      : listening
        ? text || interim ? t('dictafone.status.listeningText') : t('dictafone.status.listening')
        : t('dictafone.status.idle')
  const statusHint = !supported
    ? t('dictafone.hint.unsupported')
    : asking
      ? t('dictafone.hint.asking')
      : listening
        ? t('dictafone.hint.listening')
        : t('dictafone.hint.idle')

  const items = attempt?.items || []
  const scheduled = items.filter(i => i.kind === 'task' && i.dueAt).length
  const plain = items.filter(i => i.kind === 'task' && !i.dueAt).length
  const notes = items.filter(i => i.kind === 'note').length
  const summary: string[] = []
  if (scheduled) summary.push(t(scheduled === 1 ? 'dictafone.sum.scheduledOne' : 'dictafone.sum.scheduledMany', { n: scheduled }))
  if (plain) summary.push(t(plain === 1 ? 'dictafone.sum.plainOne' : 'dictafone.sum.plainMany', { n: plain }))
  if (notes) summary.push(t(notes === 1 ? 'dictafone.sum.noteOne' : 'dictafone.sum.noteMany', { n: notes }))

  return <section className={'dictafone' + (listening ? ' listening' : '')} aria-labelledby="dictate-title">
    <div className="dictate-head">
      <p className="dictate-eyebrow">{t('dictafone.eyebrow')}</p>
      <h2 id="dictate-title">{t('dictafone.title')}</h2>
      <p className="dictate-lede">{t('dictafone.lede')}</p>
    </div>

    <form className="dictate-form" onSubmit={submit}>
      <div className="dictate-live">
        <button type="button" className={'mic-btn' + (listening ? ' live' : '')} onClick={toggleMic}
          disabled={!supported || asking} aria-pressed={listening}
          aria-label={listening ? t('dictafone.stopAria') : t('dictafone.startAria')}>
          {listening ? <IconStop /> : <IconMic />}
        </button>
        <div className="dictate-status" role="status" aria-live="polite">
          <strong>{statusTitle}</strong>
          <span>{statusHint}</span>
          {listening && <span className="sound-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>}
        </div>
        {supported && <label className="dictate-lang">
          <span>{t('dictafone.speechLang')}</span>
          <select value={lang} disabled={listening || asking} onChange={e => {
            const next = e.target.value
            setLang(next)
            try { localStorage.setItem(LANG_KEY, next) } catch (err) { /* storage unavailable */ }
          }}>
            {SPEECH_LANGS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </label>}
      </div>

      <label className="dictate-field">
        <span className="dictate-label">{listening ? t('dictafone.fieldHearing') : t('dictafone.fieldLabel')}</span>
        <textarea rows={3} value={text} spellCheck={false}
          placeholder={t('dictafone.fieldPh')}
          onChange={e => { setText(e.target.value); setError('') }} />
        {listening && interim && <span className="dictate-interim" aria-hidden="true">… {interim}</span>}
      </label>

      <div className="dictate-actions">
        <button type="submit" className="btn" disabled={listening || !text.trim()}>
          {attempt ? t('dictafone.scheduleAgain') : t('dictafone.schedule')}
        </button>
        {attempt && !attempt.items.length && <button type="button" className="btn ghost" onClick={clearAll}>{t('dictafone.clear')}</button>}
        {attempt && attempt.items.length > 0 && <button type="button" className="btn ghost" onClick={clearAll}>{t('dictafone.done')}</button>}
        {text && !attempt && <button type="button" className="btn ghost" onClick={clearAll}>{t('dictafone.clear')}</button>}
      </div>
    </form>

    {error && <p className="form-msg error dictate-error" role="alert">{error}</p>}

    {attempt && <div className={'heard' + (items.length ? '' : ' none')} role="status" aria-live="polite" aria-label={t('dictafone.heardAria')}>
      <div className="heard-head">
        <span className="heard-badge" aria-hidden="true">{items.length ? <IconTick /> : '?'}</span>
        <div>
          <h3>{t('dictafone.heardTitle')}</h3>
          <p>{new Date(attempt.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
            {items.length > 0 ? ' · ' + t('dictafone.heardAdded') : ''}</p>
        </div>
      </div>
      <blockquote className="heard-quote">“{attempt.heard}”</blockquote>

      {items.length > 0 ? <>
        <p className="heard-summary">{t('dictafone.summary', { summary: summary.join(' · ') })}</p>
        <ul className="heard-list">
          {items.map((item, i) => <li key={i}>
            <span className={'heard-kind' + (item.dueAt ? ' scheduled' : '')}>
              {item.kind === 'note' ? t('dictafone.kindNote') : item.dueAt ? t('dictafone.kindScheduled') : t('dictafone.kindTask')}
            </span>
            <div className="row-main">
              <span className="row-title">{item.title}</span>
              <span className="row-meta">{item.kind === 'note'
                ? t('dictafone.savedNote')
                : item.dueAt
                  ? dueSentence(item.dueAt, now, item.hasTime, uiLang) + (item.hasTime ? '' : ' (' + t('dictafone.noTime') + ')') + (item.durationMin ? ' · ' + t('dictafone.min', { n: item.durationMin }) : '')
                  : t('dictafone.noDate')}</span>
            </div>
            {item.kind === 'task' && <span className={'tag tag-' + item.tag}>{t(('tag.' + item.tag) as 'tag.work' | 'tag.life' | 'tag.health' | 'tag.learn')}</span>}
          </li>)}
        </ul>
        <div className="heard-foot">
          <span>{t('dictafone.foot')}</span>
          {undoable && <button type="button" className="link-btn" onClick={undo}>{t('dictafone.undo')}</button>}
        </div>
      </> : <p className="heard-empty">{t('dictafone.empty')}</p>}
    </div>}
  </section>
}
