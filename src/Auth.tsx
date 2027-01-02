import React, { useEffect, useState } from 'react'
import { brand } from './data'
import { signIn, signUp, type SessionUser } from './auth'
import { LANGS, type TextKey } from './i18n'
import { useI18n } from './i18n-react'

const GoogleMark = () => <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
  <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.1 29.5 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z" />
  <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.5 6.1 29.5 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
  <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
  <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.3-.4-3.5z" />
</svg>

type Mode = 'signup' | 'signin'
type GoogleState = 'checking' | 'ready' | 'off'
type Notice = 'none' | 'unavailable' | 'error'

/** Language buttons shared by the sign-in page and the settings drawer. */
export function LangSwitch({ className = 'lang-switch' }: { className?: string }) {
  const { lang, setLang, t } = useI18n()
  return <div className={className} role="group" aria-label={t('drawer.language')}>
    {LANGS.map(l => <button key={l.id} type="button" lang={l.id} aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>
      {l.short}
    </button>)}
  </div>
}

export default function Auth({ onAuthed, resolving }: { onAuthed: (user: SessionUser) => void; resolving: boolean }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<Mode>('signup')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // Errors are stored as i18n keys so switching language re-translates the message.
  const [error, setError] = useState<TextKey | ''>('')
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
      const key = err instanceof Error && err.message.startsWith('auth.err.') ? err.message as TextKey : 'auth.err.generic'
      setError(key)
      setBusy(false)
    }
  }

  function startGoogle() {
    if (google !== 'ready') return
    window.location.href = '/auth/google'
  }

  const googleNote = notice === 'error'
    ? t('auth.googleError')
    : notice === 'unavailable' || google === 'off'
      ? t('auth.googleOff')
      : google === 'checking'
        ? t('auth.googleChecking')
        : t('auth.googleReady')

  if (resolving) {
    return <main className="auth-loading"><span className="spinner" aria-hidden="true" />{t('auth.resolving')}</main>
  }

  return <main className="auth">
    <section className="auth-intro">
      <div className="brand"><i aria-hidden="true" /><strong>{brand}</strong></div>
      <LangSwitch className="lang-switch auth-lang" />
      <p className="auth-salam" lang="ar" dir="rtl">أهلاً وسهلاً</p>
      <h1>{t('auth.headline')}</h1>
      <p className="auth-lede">{t('auth.lede')}</p>
      <ul className="auth-points">
        <li>{t('auth.point1')}</li>
        <li>{t('auth.point2')}</li>
        <li>{t('auth.point3')}</li>
        <li>{t('auth.point4')}</li>
        <li>{t('auth.point5')}</li>
        <li>{t('auth.point6')}</li>
      </ul>
    </section>

    <section className="auth-card" aria-label={mode === 'signup' ? t('auth.tabSignup') : t('auth.tabSignin')}>
      <div className="auth-tabs" role="group" aria-label={t('auth.tabsLabel')}>
        <button type="button" aria-pressed={mode === 'signup'} onClick={() => switchMode('signup')}>{t('auth.tabSignup')}</button>
        <button type="button" aria-pressed={mode === 'signin'} onClick={() => switchMode('signin')}>{t('auth.tabSignin')}</button>
      </div>

      <h2>{mode === 'signup' ? t('auth.signupTitle') : t('auth.signinTitle')}</h2>
      <p className="auth-sub">{mode === 'signup' ? t('auth.signupSub') : t('auth.signinSub')}</p>

      {error && <p className="form-msg error" role="alert">{t(error)}</p>}

      <form className="auth-form" onSubmit={submit} noValidate>
        {mode === 'signup' && <label>
          <span>{t('auth.name')}</span>
          <input autoComplete="name" placeholder={t('auth.namePh')} value={name}
            onChange={e => setName(e.target.value)} required />
        </label>}
        <label>
          <span>{t('auth.email')}</span>
          <input type="email" autoComplete="email" placeholder="you@example.com" value={email}
            onChange={e => setEmail(e.target.value)} required />
        </label>
        <label>
          <span>{t('auth.password')}</span>
          <input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            placeholder={mode === 'signup' ? t('auth.passwordPhSignup') : t('auth.passwordPhSignin')} value={password}
            onChange={e => setPassword(e.target.value)} required />
        </label>
        <button type="submit" className="btn auth-submit" disabled={busy}>
          {busy ? t('auth.busy') : mode === 'signup' ? t('auth.tabSignup') : t('auth.tabSignin')}
        </button>
      </form>

      <div className="auth-or"><span>{t('auth.or')}</span></div>

      <button type="button" className="google-btn" onClick={startGoogle}
        disabled={google !== 'ready'} aria-describedby="google-note">
        <GoogleMark /> {t('auth.google')}
      </button>
      <p className="auth-fine" id="google-note">{googleNote}</p>
      <p className="auth-fine">{t('auth.fine')}</p>
    </section>
  </main>
}
