import React, { useEffect, useRef, useState } from 'react'
import { newId } from './data'

export type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string; at: number; error?: boolean }

const CHAT_PREFIX = 'personal-os-chat:'
const MAX_STORED = 60
const MAX_SENT = 16

export const BILL_SUGGESTIONS = [
  'Help me plan two hours of study tonight',
  'I keep delaying my work — what should I do?',
  'How do I deal with someone who hurts me?',
  'Explain tawakkul simply, with a daily habit',
]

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

function failureText(error: string | undefined, status: number): string {
  if (error === 'not_configured') return 'Bill is not switched on on this deployment yet. The site owner needs to add the AI_API_KEY secret and publish/deploy the site again.'
  if (error === 'rate_limited') return 'The AI service is busy or the key has reached its limit. Free models allow about one message a minute — wait a moment and try again.'
  if (error === 'upstream_auth') return 'The AI service rejected the key. The site owner should check that AI_API_KEY holds a valid UnoRouter key.'
  if (error === 'upstream_model') return 'The AI service did not accept the chosen model. The site owner can set AI_MODEL to another model id from UnoRouter (or leave it unset to use free-auto).'
  if (error === 'upstream') return 'The AI service returned an error (' + status + '). Please try again in a moment.'
  if (error === 'timeout') return 'Bill took too long to answer — the AI service did not reply in time. Your message is saved; try again in a moment.'
  if (error === 'empty_reply') return 'Bill had nothing to say that time. Try asking again, perhaps more specifically.'
  if (error === 'network') return 'I cannot reach my brain right now — the connection between this site and the AI service failed. In a local preview the server has no internet access; on the published site, try again in a moment.'
  if (status === 404) return 'Bill is not available on this address yet. The AI needs the published site (Freecode Worker or Cloudflare Pages), not plain files.'
  return 'I could not reach the AI service (error ' + (status || 'network') + '). Your message is saved — try again in a moment.'
}

export default function Bill({ userId, userName }: { userId: string; userName: string }) {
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
        body: JSON.stringify({ messages: outgoing, name: userName.split(' ')[0] || '' }),
      })
      const data = (await res.json().catch(() => null)) as { reply?: string; error?: string } | null
      if (!res.ok || !data || typeof data.reply !== 'string') {
        const detail = failureText(data?.error, res.status)
        setMessages(list => [...list.filter(m => !m.error), { id: newId(), role: 'assistant', content: detail, at: Date.now(), error: true }])
      } else {
        setMessages(list => [...list.filter(m => !m.error), { id: newId(), role: 'assistant', content: data.reply as string, at: Date.now() }])
      }
    } catch (err) {
      const detail = typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'You are offline right now. Your message is saved here — press “Try again” when you are back online.'
        : failureText('network', 0)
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
    if (!window.confirm('Clear your chat with Bill? This cannot be undone.')) return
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
          <h2 id="bill-title">Bill</h2>
          <p>Study help, and advice for whatever you are facing — looked at from the Islamic, dunya and akhirah sides.</p>
        </div>
      </div>
      <div className="bill-prompts" role="group" aria-label="Suggested questions for Bill">
        {BILL_SUGGESTIONS.slice(0, 3).map(text => <button key={text} type="button" className="bill-prompt" onClick={() => ask(text)}>{text}</button>)}
      </div>
      <div className="bill-card-foot">
        <button type="button" className="btn" onClick={() => setOpen(true)}>Open chat with Bill</button>
        <span>{realMessages ? realMessages + (realMessages === 1 ? ' message saved' : ' messages saved') : 'Online only · your chat stays on this device'}</span>
      </div>
    </section>

    {open && <div className="bill-backdrop" onClick={() => setOpen(false)}>
      <aside className="bill-panel" role="dialog" aria-modal="true" aria-label="Chat with Bill" onClick={e => e.stopPropagation()}>
        <header className="bill-head">
          <span className="bill-avatar" aria-hidden="true">B</span>
          <div className="bill-head-text">
            <strong>Bill</strong>
            <span>Studies · Deen · Dunya · Akhirah</span>
          </div>
          {messages.length > 0 && <button type="button" className="icon-btn" onClick={clearChat} aria-label="Clear chat"><IconTrash /></button>}
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close chat"><IconClose /></button>
        </header>

        <div className="bill-thread" ref={threadRef} role="log" aria-live="polite" aria-label="Conversation with Bill">
          {serverDown && <div className="bill-banner" role="status">
            <strong>Bill can’t answer on this address yet.</strong>
            <p>The chat service is not running here, or its AI_API_KEY secret has not reached this deployment. A local preview cannot use the key — open the published site and try again.</p>
            <button type="button" className="link-btn" onClick={() => setStatusTick(t => t + 1)}>Check again</button>
          </div>}

          {!messages.length && <div className="bill-welcome">
            <p className="bill-salam" lang="ar" dir="rtl">السلام عليكم</p>
            <h3>Assalamu alaikum{userName ? ', ' + userName.split(' ')[0] : ''}. I’m Bill.</h3>
            <p>Bring me a subject you are studying, or a situation that is weighing on you. I will help you understand it and think it through from three sides: what Islam guides you to, what works in this world, and what will count for your akhirah.</p>
            <p className="bill-caveat">I’m an AI companion, not a scholar, doctor or lawyer. For binding religious rulings or serious personal matters, please also ask a qualified person you trust.</p>
            <div className="bill-prompts">
              {BILL_SUGGESTIONS.map(text => <button key={text} type="button" className="bill-prompt" onClick={() => send(text)} disabled={busy}>{text}</button>)}
            </div>
          </div>}

          {messages.map(m => <div key={m.id} className={'bubble ' + m.role + (m.error ? ' error' : '')}>
            {m.error ? <p>{m.content}</p> : <Rich text={m.content} />}
          </div>)}

          {busy && <div className="bubble assistant typing" role="status"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span> Bill is thinking…</div>}
        </div>

        {lastFailed && <button type="button" className="link-btn bill-retry" onClick={retry} disabled={busy}>Try that message again</button>}

        <form className="bill-composer" onSubmit={submit}>
          <textarea ref={inputRef} rows={1} aria-label="Message Bill"
            placeholder={serverDown ? 'Bill is not switched on here yet…' : 'Ask Bill about a subject or a situation…'}
            disabled={serverDown}
            value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }} />
          <button type="submit" className="btn bill-send" disabled={busy || serverDown || !input.trim()} aria-label="Send message">
            <IconSend /><span>Send</span>
          </button>
        </form>
        <p className="bill-foot-note">Bill needs an internet connection. Your conversation is saved on this device for this account.</p>
      </aside>
    </div>}
  </>
}
