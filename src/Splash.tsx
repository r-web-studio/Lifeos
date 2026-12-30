import { useEffect, useState } from 'react'

export function greetingFor(hour: number) {
  if (hour < 5) return 'Good night'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

/** The typed greeting shown right after signing up or signing in. */
export default function Splash({ name, onDone }: { name: string; onDone: () => void }) {
  const firstName = name.trim().split(/\s+/)[0] || name
  const full = greetingFor(new Date().getHours()) + ', ' + firstName
  const reduced = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [count, setCount] = useState(reduced ? full.length : 0)
  const finished = count >= full.length

  useEffect(() => {
    if (finished) return
    const delay = count === 0 ? 380 : 58 + Math.round(Math.random() * 45)
    const timer = window.setTimeout(() => setCount(c => Math.min(full.length, c + 1)), delay)
    return () => window.clearTimeout(timer)
  }, [count, finished, full.length])

  useEffect(() => {
    if (!finished) return
    const timer = window.setTimeout(onDone, reduced ? 900 : 1500)
    return () => window.clearTimeout(timer)
  }, [finished, onDone, reduced])

  return <div className="splash" role="status" aria-live="polite">
    <p className="splash-text" aria-label={full}>
      <span aria-hidden="true">{full.slice(0, count)}</span>
      <i className={'caret' + (finished ? ' rest' : '')} aria-hidden="true" />
    </p>
    <p className={'splash-sub' + (finished ? ' show' : '')}>Here is your day.</p>
    <button type="button" className="splash-skip" onClick={onDone}>Skip</button>
  </div>
}
