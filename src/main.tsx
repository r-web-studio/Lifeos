import React, { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import Auth from './Auth'
import Dashboard from './Dashboard'
import Splash from './Splash'
import { currentSession, signInWithGoogle, signOut as endSession, type SessionUser } from './auth'
import { brand } from './data'
import { DEFAULT_SETTINGS, applyLook } from './palettes'
import { LanguageProvider } from './i18n-react'
import './style.css'

document.title = brand
applyLook(DEFAULT_SETTINGS)

function App() {
  // Signing in shows the typed greeting once; reloads go straight to the dashboard.
  const [user, setUser] = useState<SessionUser | null>(() => currentSession())
  const [splash, setSplash] = useState(false)
  const [resolving, setResolving] = useState(() => new URLSearchParams(window.location.search).get('auth') === 'google')

  // Returning from Google: trade the short-lived Worker cookie for the profile.
  useEffect(() => {
    if (!resolving) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/auth/google/session', { credentials: 'same-origin' })
        if (res.ok) {
          const profile = (await res.json()) as { email?: string; name?: string }
          if (!cancelled && profile.email) {
            const next = signInWithGoogle(profile.email, profile.name || '')
            window.history.replaceState({}, '', '/')
            setUser(next)
            setSplash(true)
          }
        }
      } catch (err) {
        // Offline or not configured: stay on the sign-in screen.
      }
      if (!cancelled) {
        window.history.replaceState({}, '', '/')
        setResolving(false)
      }
    })()
    return () => { cancelled = true }
  }, [resolving])

  const handleAuthed = useCallback((next: SessionUser) => {
    window.history.replaceState({}, '', '/')
    setUser(next)
    setSplash(true)
  }, [])

  const handleSignOut = useCallback(() => {
    endSession()
    applyLook(DEFAULT_SETTINGS)
    setSplash(false)
    setUser(null)
  }, [])

  const finishSplash = useCallback(() => setSplash(false), [])

  if (splash && user) return <Splash key={user.id} name={user.name} onDone={finishSplash} />
  if (!user) return <Auth onAuthed={handleAuthed} resolving={resolving} />
  return <Dashboard key={user.id} user={user} onSignOut={handleSignOut} />
}

createRoot(document.getElementById('root')!).render(<LanguageProvider><App /></LanguageProvider>)

// Keep the app shell available offline after the first visit.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // No service worker (private mode or unsupported browser): the app still works online.
    })
  })
}
