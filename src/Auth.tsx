import React, { useEffect, useState } from 'react'
import { brand } from './data'
import { signIn, signUp, type SessionUser } from './auth'

const GoogleMark = () => <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
  <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.1 29.5 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z" />
  <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.1 29.5 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
  <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
  <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.3-.4-3.5z" />
</svg>

type Mode = 'signup' | 'signin'
type GoogleState = 'checking' | 'ready' | 'off'
type Notice = 'none' | 'unavailable' | 'error'

export default function Auth({ onAuthed, resolving }: { onAuthed: (user: SessionUser) => void; resolving: boolean }) {
  const [mode, setMode] = useState<Mode>('signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [google, setGoogle] = useState<GoogleState>('checking')
  const [notice, setNotice] = useState<Notice>('none')

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const flag = params.get('auth')
    if (flag === 'unavailable') setNotice('unavailable')
    if (flag === 'error') setNotice('error')
    if (flag === 'unavailable' || flag === 'error') window.history.replaceState({}, '', '/')
    let cancelled = false
    fetch('/auth/google/status', { credentials: 'same-origin' })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('status'))))
      .then((data: { configured?: boolean }) => { if (!cancelled) setGoogle(data.configured ? 'ready' : 'off') })
      .catch(() => { if (!cancelled) setGoogle('off') })
    return () => { cancelled = true }
  }, [])

  function switchMode(next: Mode) {
    setMode(next)
    setError('')
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const user = mode === 'signup' ? await signUp(name, email, password) : await signIn(email, password)
      onAuthed(user)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      setBusy(false)
    }
  }

  function startGoogle() {
    if (google !== 'ready') return
    window.location.href = '/auth/google'
  }

  const googleNote = notice === 'error'
    ? 'Google sign-in could not be completed. Please try again, or use an account below.'
    : notice === 'unavailable' || google === 'off'
      ? 'Google sign-in turns on once the site is published and Google keys are added. You can create a local account right now.'
      : google === 'checking'
        ? 'Checking Google sign-in…'
        : 'You will choose a Google account and come straight back here.'

  if (resolving) {
    return <main className="auth-loading"><span className="spinner" aria-hidden="true" />Finishing Google sign-in…</main>
  }

  return <main className="auth">
    <section className="auth-intro">
      <div className="brand"><i aria-hidden="true" /><strong>{brand}</strong></div>
      <p className="auth-salam" lang="ar" dir="rtl">أهلاً وسهلاً</p>
      <h1>Your day, in one quiet place.</h1>
      <p className="auth-lede">Habits, tasks, notes, prayer times and your own music. Everything is kept on this device, and after your first visit it all keeps working offline.</p>
      <ul className="auth-points">
        <li>Habits, tasks and notes with streaks that survive a reload</li>
        <li>Prayer times for all 14 regions of Uzbekistan, calculated on your device</li>
        <li>Your own playlist saved in the browser and playable offline</li>
        <li>Colour palettes and Islamic geometric themes</li>
      </ul>
    </section>

    <section className="auth-card" aria-label={mode === 'signup' ? 'Create an account' : 'Sign in'}>
      <div className="auth-tabs" role="group" aria-label="Account">
        <button type="button" aria-pressed={mode === 'signup'} onClick={() => switchMode('signup')}>Create account</button>
        <button type="button" aria-pressed={mode === 'signin'} onClick={() => switchMode('signin')}>Sign in</button>
      </div>

      <h2>{mode === 'signup' ? 'Make this space yours' : 'Welcome back'}</h2>
      <p className="auth-sub">{mode === 'signup'
        ? 'A name, an email and a password — that is all it takes.'
        : 'Sign in to pick up where you left off.'}</p>

      {error && <p className="form-msg error" role="alert">{error}</p>}

      <form className="auth-form" onSubmit={submit} noValidate>
        {mode === 'signup' && <label>
          <span>Your name</span>
          <input autoComplete="name" placeholder="e.g. Rustam" value={name}
            onChange={e => setName(e.target.value)} required />
        </label>}
        <label>
          <span>Email</span>
          <input type="email" autoComplete="email" placeholder="you@example.com" value={email}
            onChange={e => setEmail(e.target.value)} required />
        </label>
        <label>
          <span>Password</span>
          <input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'} value={password}
            onChange={e => setPassword(e.target.value)} required />
        </label>
        <button type="submit" className="btn auth-submit" disabled={busy}>
          {busy ? 'One moment…' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <div className="auth-or"><span>or</span></div>

      <button type="button" className="google-btn" onClick={startGoogle}
        disabled={google !== 'ready'} aria-describedby="google-note">
        <GoogleMark /> Continue with Google
      </button>
      <p className="auth-fine" id="google-note">{googleNote}</p>
      <p className="auth-fine">Accounts and data are stored in this browser only, so use the same browser and device to come back to them. Passwords are salted and hashed before saving.</p>
    </section>
  </main>
}
