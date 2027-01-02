import React, { useEffect, useRef, useState } from 'react'
import { newId } from './data'
import type { TextKey } from './i18n'
import { useI18n } from './i18n-react'

export type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string; at: number; error?: boolean }

const CHAT_PREFIX = 'personal-os-chat:'
const MAX_STORED = 60
const MAX_SENT = 16

// Suggested prompts are stored as i18n keys so they follow the interface language.
export const BILL_SUGGESTION_KEYS: TextKey[] = ['bill.sug1', 'bill.sug2', 'bill.sug3', 'bill.sug4']

function loadChat(userId: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(CHAT_PREFIX + userId)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((m): m is ChatMessage => !!m && typeof m === 'object'
        && ((m as ChatMessage).role === 'user' || (m as ChatMessage).role === 'assistant')
        && typeof (m as ChatMessage).content === 'string')
      .slice(-MAX_STORED)
  } catch (err) {
    return []
  }
}

/* --------------------------------- icons --------------------------------- */

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
const IconClose = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M6 6l12 12M18 6L6 18" /></svg>
const IconSend = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M4.5 12L20 5l-4.2 14-3.8-5.4L4.5 12z" /><path d="M12 13.6L20 5" /></svg>
const IconTrash = () => <svg viewBox="0 0 24 24" aria-hidden="true" {...stroke}><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5" /></svg>

/* ------------------------------ message text ------------------------------ */

// Light formatting for Bill's replies: paragraphs, short lists, **bold**, *italic* and `code`.
function inline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = []
  const re = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\n]+\*)/g
  let last = 0
  let n = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index))
    const token = match[0]
    const key = keyBase + '-' + n++
    if (token.startsWith('**') || token.startsWith('__')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    else if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>)
    else out.push(<em key={key}>{token.slice(1, -1)}</em>)
    last = match.index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function Rich({ text }: { text: string }) {
  const blocks: React.ReactNode[] = []
  let list: string[] = []
  let b = 0
  const flush = () => {
    if (!list.length) return
    const key = 'l' + b++
    blocks.push(<ul key={key}>{list.map((item, i) => <li key={i}>{inline(item, key + '-' + i)}</li>)}</ul>)
    list = []
  }
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const trimmed = line.trim()
    if (/^(?:[-*•]|\d+[.)])\s+/.test(trimmed)) {
      list.push(trimmed.replace(/^(?:[-*•]|\d+[.)])\s+/, ''))
      continue
    }
    flush()
    if (!trimmed) continue
    const head = trimmed.match(/^#{1,4}\s+(.*)$/)
    const key = 'b' + b++
    if (head) blocks.push(<p key={key} className="bubble-head">{inline(head[1], key)}</p>)
    else blocks.push(<p key={key}>{inline(trimmed, key)}</p>)
  }
  flush()
  return <>{blocks}</>
}

/* -------------------------------- component ------------------------------- */

function failureText(error: string | undefined, status: number, t: (key: TextKey, vars?: Record<string, string | number>) => string): string {
  if (error === 'not_configured') return t('bill.err.not_configured')
  if (error === 'rate_limited') return t('bill.err.rate_limited')
  if (error === 'upstream_auth') return t('bill.err.upstream_auth')
  if (error === 'upstream_model') return t('bill.err.upstream_model')
  if (error === 'upstream') return t('bill.err.upstream', { status })
  if (error === 'timeout') return t('bill.err.timeout')
  if (error === 'empty_reply') return t('bill.err.empty_reply')
  if (error === 'network') return t('bill.err.network')
  if (status === 404) return t('bill.err.404')
  return t('bill.err.generic', { status: String(status || 'network') })
}

export default function Bill({ userId, userName }: { userId: string; userName: string }) {
  const { t, lang } = useI18n()
  const suggestions = BILL_SUGGESTION_KEYS.map(key => t(key))
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChat(userId))
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const threadRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const busyRef = useRef(false)
  busyRef.current = busy
  // Ask the server whether Bill is switched on (key present) whenever the chat is opened.
  const [server, setServer] = useState<'checking' | 'ready' | 'unavailable'>('checking')
  const [statusTick, setStatusTick] = useState(0)
  const serverDown = server === 'unavailable'

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setServer('checking')
    fetch('/api/chat/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(res => res.json().then(data => ({ ok: res.ok, data })).catch(() => ({ ok: false, data: null as unknown })))
      .then(({ ok, data }) => {
        if (cancelled) return
        const configured = data && typeof (data as { configured?: unknown }).configured === 'boolean'
          ? (data as { configured: boolean }).configured
          : null
        setServer(ok && configured ? 'ready' : 'unavailable')
      })
      .catch(() => { if (!cancelled) setServer('unavailable') })
    return () => { cancelled = true }
  }, [open, statusTick])

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_PREFIX + userId, JSON.stringify(messages.slice(-MAX_STORED)))
    } catch (err) {
      // Storage full or private mode: the chat still works for this visit.
    }
  }, [messages, userId])

  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, busy, open])

  async function deliver(history: ChatMessage[], userMessage: ChatMessage) {
    setBusy(true)
    const outgoing = history.filter(m => !m.error).slice(-MAX_SENT).map(m => ({ role: m.role, content: m.content }))
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ messages: outgoing, name: userName.split(' ')[0] || '', lang }),
      })
      const data = (await res.json().catch(() => null)) as { reply?: string; error?: string } | null
      if (!res.ok || !data || typeof data.reply !== 'string') {
        const detail = failureText(data?.error, res.status, t)
        setMessages(list => [...list.filter(m => !m.error), { id: newId(), role: 'assistant', content: detail, at: Date.now(), error: true }])
      } else {
        setMessages(list => [...list.filter(m => !m.error), { id: newId(), role: 'assistant', content: data.reply as string, at: Date.now() }])
      }
    } catch (err) {
      const detail = failureText('network', 0, t)
      setMessages(list => [...list.filter(m => !m.error), { id: newId(), role: 'assistant', content: detail, at: Date.now(), error: true }])
    } finally {
      setBusy(false)
      window.setTimeout(() => inputRef.current?.focus(), 0)
    }
  }

  function send(raw: string) {
    const clean = raw.replace(/\s+/g, ' ').trim()
    if (!clean || busyRef.current || serverDown) return
    const userMessage: ChatMessage = { id: newId(), role: 'user', content: clean.slice(0, 4000), at: Date.now() }
    const history = [...messages.filter(m => !m.error), userMessage]
    setMessages(history)
    setInput('')
    deliver(history, userMessage)
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    send(input)
  }

  function retry() {
    if (busyRef.current) return
    const history = messages.filter(m => !m.error)
    const last = history[history.length - 1]
    if (!last || last.role !== 'user') return
    setMessages(history)
    deliver(history, last)
  }

  function clearChat() {
    if (!messages.length) return
    if (!window.confirm(t('bill.confirmClear'))) return
    setMessages([])
    setInput('')
  }

  function ask(text: string) {
    setOpen(true)
    send(text)
  }

  const lastFailed = !busy && messages.length > 0 && messages[messages.length - 1].error === true
    && messages.slice(0, -1).some(m => m.role === 'user')
  const realMessages = messages.filter(m => !m.error).length

  return <>
    <section className="bill-card" aria-labelledby="bill-title">
      <div className="bill-card-head">
        <span className="bill-avatar" aria-hidden="true">B</span>
        <div>
          <h2 id="bill-title">{t('bill.title')}</h2>
          <p>{t('bill.cardDesc')}</p>
        </div>
      </div>
      <div className="bill-prompts" role="group" aria-label={t('bill.promptsAria')}>
        {suggestions.slice(0, 3).map(text => <button key={text} type="button" className="bill-prompt" onClick={() => ask(text)}>{text}</button>)}
      </div>
      <div className="bill-card-foot">
        <button type="button" className="btn" onClick={() => setOpen(true)}>{t('bill.open')}</button>
        <span>{realMessages ? t(realMessages === 1 ? 'bill.savedOne' : 'bill.savedMany', { n: realMessages }) : t('bill.savedNone')}</span>
      </div>
    </section>

    {open && <div className="bill-backdrop" onClick={() => setOpen(false)}>
      <aside className="bill-panel" role="dialog" aria-modal="true" aria-label={t('bill.panelAria')} onClick={e => e.stopPropagation()}>
        <header className="bill-head">
          <span className="bill-avatar" aria-hidden="true">B</span>
          <div className="bill-head-text">
            <strong>{t('bill.title')}</strong>
            <span>{t('bill.headSub')}</span>
          </div>
          {messages.length > 0 && <button type="button" className="icon-btn" onClick={clearChat} aria-label={t('bill.clear')}><IconTrash /></button>}
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label={t('bill.close')}><IconClose /></button>
        </header>

        <div className="bill-thread" ref={threadRef} role="log" aria-live="polite" aria-label={t('bill.threadAria')}>
          {serverDown && <div className="bill-banner" role="status">
            <strong>{t('bill.bannerTitle')}</strong>
            <p>{t('bill.bannerBody')}</p>
            <button type="button" className="link-btn" onClick={() => setStatusTick(n => n + 1)}>{t('bill.checkAgain')}</button>
          </div>}

          {!messages.length && <div className="bill-welcome">
            <p className="bill-salam" lang="ar" dir="rtl">السلام عليكم</p>
            <h3>{t('bill.welcomeTitle', { name: userName ? ', ' + userName.split(' ')[0] : '' })}</h3>
            <p>{t('bill.welcomeBody')}</p>
            <p className="bill-caveat">{t('bill.caveat')}</p>
            <div className="bill-prompts">
              {suggestions.map(text => <button key={text} type="button" className="bill-prompt" onClick={() => send(text)} disabled={busy}>{text}</button>)}
            </div>
          </div>}

          {messages.map(m => <div key={m.id} className={'bubble ' + m.role + (m.error ? ' error' : '')}>
            {m.error ? <p>{m.content}</p> : <Rich text={m.content} />}
          </div>)}

          {busy && <div className="bubble assistant typing" role="status"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span> {t('bill.thinking')}</div>}
        </div>

        {lastFailed && <button type="button" className="link-btn bill-retry" onClick={retry} disabled={busy}>{t('bill.retry')}</button>}

        <form className="bill-composer" onSubmit={submit}>
          <textarea ref={inputRef} rows={1} aria-label={t('bill.inputAria')}
            placeholder={serverDown ? t('bill.inputPhOff') : t('bill.inputPh')}
            disabled={serverDown}
            value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }} />
          <button type="submit" className="btn bill-send" disabled={busy || serverDown || !input.trim()} aria-label={t('bill.send')}>
            <IconSend /><span>{t('bill.send')}</span>
          </button>
        </form>
        <p className="bill-foot-note">{t('bill.footNote')}</p>
      </aside>
    </div>}
  </>
}
