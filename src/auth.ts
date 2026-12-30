// Local accounts for Personal OS.
// Passwords are salted and hashed with PBKDF2 before being saved on this device.
// Accounts live in this browser only — nothing is sent to a server.

export type SessionUser = { id: string; name: string; email: string; provider: 'local' | 'google' }

type Account = SessionUser & { salt?: string; hash?: string; createdAt: number }

const ACCOUNTS_KEY = 'pos-accounts'
const SESSION_KEY = 'pos-session'
const ITERATIONS = 150000

function readAccounts(): Account[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeAccounts(accounts: Account[]) {
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts))
}

function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function fromBase64(text: string) {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export const normaliseEmail = (email: string) => email.trim().toLowerCase()

function publicUser(account: Account): SessionUser {
  return { id: account.id, name: account.name, email: account.email, provider: account.provider }
}

async function hashPassword(password: string, salt: Uint8Array) {
  if (!globalThis.crypto?.subtle) throw new Error('Accounts need a secure (https) connection in this browser.')
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new Uint8Array(salt), iterations: ITERATIONS, hash: 'SHA-256' }, key, 256)
  return toBase64(new Uint8Array(bits))
}

function sameHash(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function startSession(account: Account): SessionUser {
  localStorage.setItem(SESSION_KEY, account.id)
  return publicUser(account)
}

const newId = () => 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

export function currentSession(): SessionUser | null {
  try {
    const id = localStorage.getItem(SESSION_KEY)
    if (!id) return null
    const account = readAccounts().find(a => a.id === id)
    return account ? publicUser(account) : null
  } catch {
    return null
  }
}

export async function signUp(name: string, email: string, password: string): Promise<SessionUser> {
  const cleanName = name.trim().replace(/\s+/g, ' ')
  const cleanEmail = normaliseEmail(email)
  if (cleanName.length < 2) throw new Error('Please enter your name.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Please enter a valid email address.')
  if (password.length < 6) throw new Error('Use a password with at least 6 characters.')
  const accounts = readAccounts()
  if (accounts.some(a => a.email === cleanEmail)) {
    throw new Error('An account with this email already exists on this device. Sign in instead.')
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await hashPassword(password, salt)
  const account: Account = {
    id: newId(), name: cleanName, email: cleanEmail, provider: 'local',
    salt: toBase64(salt), hash, createdAt: Date.now(),
  }
  writeAccounts([...accounts, account])
  return startSession(account)
}

export async function signIn(email: string, password: string): Promise<SessionUser> {
  const cleanEmail = normaliseEmail(email)
  const account = readAccounts().find(a => a.email === cleanEmail)
  if (!account) throw new Error('No account with this email on this device yet. Create one first.')
  if (account.provider === 'google' && !account.hash) {
    throw new Error('This account was created with Google. Use “Continue with Google” to sign in.')
  }
  if (!account.salt || !account.hash) throw new Error('This account has no password. Use Google to sign in.')
  const hash = await hashPassword(password, fromBase64(account.salt))
  if (!sameHash(hash, account.hash)) throw new Error('That password does not match. Try again.')
  return startSession(account)
}

export function signOut() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    // Nothing to clear.
  }
}

/** Called after the Worker has verified a Google sign-in and handed back the profile. */
export function signInWithGoogle(email: string, name: string): SessionUser {
  const cleanEmail = normaliseEmail(email)
  const accounts = readAccounts()
  let account = accounts.find(a => a.email === cleanEmail)
  if (!account) {
    account = {
      id: newId(), name: (name || cleanEmail.split('@')[0]).trim(), email: cleanEmail,
      provider: 'google', createdAt: Date.now(),
    }
    writeAccounts([...accounts, account])
  }
  return startSession(account)
}
