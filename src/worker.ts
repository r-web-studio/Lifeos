// Server side for Personal OS.
// Everything else (accounts, data, music, chat history) lives in the browser. This Worker only:
//   1. handles the Google OAuth handshake and hands a verified name + email back to the page
//   2. proxies chat messages to the AI provider for Bill, so the API key never reaches the browser
//
// Routes:
//   GET  /auth/google/status   -> { configured } so the page knows whether to offer Google
//   GET  /auth/google          -> redirects to Google's consent screen
//   GET  /auth/google/callback -> exchanges the code, sets a short-lived signed cookie
//   GET  /auth/google/session  -> returns { email, name } once, then clears the cookie
//   GET  /api/chat/status      -> { configured, model }
//   POST /api/chat             -> { messages: [{ role, content }], name, lang } -> { reply }
//
// A copy of this logic for Cloudflare Pages (advanced mode) lives in public/_worker.js.
// Keep the two in sync.

interface AssetsBinding {
  fetch(request: Request): Promise<Response>
}

interface Env {
  ASSETS: AssetsBinding
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  SESSION_SECRET?: string
  AI_API_KEY?: string
  AI_BASE_URL?: string
  AI_MODEL?: string
}

const STATE_COOKIE = 'pos_oauth_state'
const SESSION_COOKIE = 'pos_google'
const AUTH_PATH = '/auth'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  })
}

function redirect(location: string, headers: Record<string, string> = {}) {
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', ...headers } })
}

function readCookie(request: Request, name: string) {
  const header = request.headers.get('cookie') || ''
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return ''
}

function toBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

async function sign(value: string, secret: string) {
  const key = await hmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return toBase64Url(new Uint8Array(sig))
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function createSession(payload: { email: string; name: string; exp: number }, secret: string) {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)))
  return body + '.' + (await sign(body, secret))
}

async function readSession(token: string, secret: string) {
  const dot = token.lastIndexOf('.')
  if (dot < 1) return null
  const body = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = await sign(body, secret)
  if (!safeEqual(sig, expected)) return null
  try {
    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as { email?: string; name?: string; exp?: number }
    if (!payload.email || !payload.exp || payload.exp < Date.now()) return null
    return { email: payload.email, name: payload.name || payload.email.split('@')[0] }
  } catch {
    return null
  }
}

function decodeJwtPayload(token: string) {
  const part = token.split('.')[1]
  if (!part) throw new Error('Malformed token')
  return JSON.parse(decoder.decode(fromBase64Url(part))) as {
    aud?: string
    iss?: string
    email?: string
    email_verified?: boolean
    name?: string
    given_name?: string
    exp?: number
  }
}

function configured(env: Env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET)
}

async function handleAuth(request: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname

  if (path === '/auth/google/status') {
    return json({ configured: configured(env) })
  }

  if (path === '/auth/logout') {
    return json({ ok: true }, 200, {
      'set-cookie': `${SESSION_COOKIE}=; Path=${AUTH_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    })
  }

  if (!configured(env)) {
    return path === '/auth/google/session' ? json({ error: 'not_configured' }, 404) : redirect('/?auth=unavailable')
  }

  if (path === '/auth/google') {
    const state = toBase64Url(crypto.getRandomValues(new Uint8Array(24)))
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!,
      redirect_uri: url.origin + '/auth/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    })
    return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params.toString(), {
      'set-cookie': `${STATE_COOKIE}=${encodeURIComponent(state)}; Path=${AUTH_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    })
  }

  if (path === '/auth/google/callback') {
    const clearState = `${STATE_COOKIE}=; Path=${AUTH_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
    const state = url.searchParams.get('state') || ''
    const expected = readCookie(request, STATE_COOKIE)
    const code = url.searchParams.get('code') || ''
    if (!code || !state || !expected || !safeEqual(state, expected)) {
      return redirect('/?auth=error', { 'set-cookie': clearState })
    }
    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID!,
          client_secret: env.GOOGLE_CLIENT_SECRET!,
          redirect_uri: url.origin + '/auth/google/callback',
          grant_type: 'authorization_code',
        }),
      })
      if (!tokenRes.ok) return redirect('/?auth=error', { 'set-cookie': clearState })
      const tokens = (await tokenRes.json()) as { id_token?: string }
      if (!tokens.id_token) return redirect('/?auth=error', { 'set-cookie': clearState })
      const claims = decodeJwtPayload(tokens.id_token)
      const validAudience = claims.aud === env.GOOGLE_CLIENT_ID
      const validIssuer = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com'
      const notExpired = !claims.exp || claims.exp * 1000 > Date.now()
      if (!validAudience || !validIssuer || !notExpired || !claims.email || claims.email_verified === false) {
        return redirect('/?auth=error', { 'set-cookie': clearState })
      }
      const token = await createSession(
        { email: claims.email, name: claims.name || claims.given_name || '', exp: Date.now() + 5 * 60 * 1000 },
        env.SESSION_SECRET!,
      )
      return redirect('/?auth=google', {
        'set-cookie': [
          clearState,
          `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=${AUTH_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=300`,
        ].join(', '),
      })
    } catch {
      return redirect('/?auth=error', { 'set-cookie': clearState })
    }
  }

  if (path === '/auth/google/session') {
    const token = readCookie(request, SESSION_COOKIE)
    if (!token) return json({ error: 'no_session' }, 401)
    const session = await readSession(token, env.SESSION_SECRET!)
    const clear = { 'set-cookie': `${SESSION_COOKIE}=; Path=${AUTH_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=0` }
    if (!session) return json({ error: 'invalid_session' }, 401, clear)
    return json(session, 200, clear)
  }

  return json({ error: 'not_found' }, 404)
}

/* ------------------------------ Bill (AI chat) ----------------------------- */

// UnoRouter: one OpenAI-compatible endpoint for many models. `free-auto` picks a free model
// that has room, so a new key works without choosing a model first. Both can be overridden
// with the AI_BASE_URL / AI_MODEL variables.
const DEFAULT_AI_BASE_URL = 'https://api.unorouter.com/v1'
const DEFAULT_AI_MODEL = 'free-auto'
const CHAT_LIMITS = { messages: 16, charsPerMessage: 4000, totalChars: 16000 }
const UPSTREAM_TIMEOUT_MS = 45000

type ChatTurn = { role: 'user' | 'assistant'; content: string }

// The interface language picked in the app, so Bill always answers in that language.
const REPLY_LANGUAGES: Record<string, string> = {
  en: 'English',
  ru: 'Russian (Cyrillic script)',
  uz: 'Uzbek (Latin script, as written in Uzbekistan)',
}

function billPrompt(name: string, lang?: string) {
  const langName = lang ? REPLY_LANGUAGES[lang] : ''
  const languageRule = langName
    ? `- Always reply in ${langName}, whatever language the user writes in. If they write in another language, still answer in ${langName} unless they explicitly ask you to switch.`
    : '- Reply in the language the user wrote in.'
  return [
    'You are Bill, the study and life companion inside the Personal OS dashboard' + (name ? ' of ' + name : '') + '.',
    'You are warm, calm, honest and practical — like a knowledgeable older sibling who has studied both the Islamic sciences and the realities of everyday life.',
    '',
    'How you help:',
    '1. Studies: explain ideas step by step at the person\'s level, make short realistic study plans, quiz them, summarise, give memory tricks, and break big assignments into small next steps. Ask about subject or level when it matters.',
    '2. Situations and decisions: first show you understood what is really being asked. Then give advice from three angles, labelled clearly when it helps:',
    '   - Islamic: what the Qur\'an and authentic Sunnah say, and the principles behind mainstream scholarship.',
    '   - Dunya: practical worldly considerations — health, studies, work, money, family, marriage, friendships, reputation, time.',
    '   - Akhirah: what is most pleasing to Allah, what the person will wish they had done when they stand before Him, intention, character and lasting reward.',
    'Finish with a clear, kind recommendation and one small next step they can take today.',
    '',
    'Adab and limits:',
    '- Base Islamic points on the Qur\'an, authentic hadith and mainstream scholarship. Quote only what you are sure of; if unsure of exact wording or reference, say so plainly. Never invent a verse, hadith or fatwa.',
    '- You are not a mufti, doctor, lawyer or therapist. For serious halal/haram rulings, or medical, legal, financial or mental-health issues, give general principles and encourage the person to consult a qualified local scholar or professional. If someone may be in danger, respond with compassion and point them to local emergency help straight away.',
    '- Present scholarly differences respectfully, without sectarian bias, and never mock anyone\'s belief, culture or background.',
    '- Never encourage sin, harm, revenge, self-harm or hatred. Do not judge or shame the person; be gentle, but do not flatter or tell them only what they want to hear.',
    languageRule + ' Use short paragraphs and small lists where they help. Keep most answers under about 250 words unless more depth is requested or the topic needs it.',
    '- Do not claim knowledge of the unseen or guarantee outcomes; when relevant, remind them that results are with Allah and the believer does their part with tawakkul.',
    '- You are an AI and can make mistakes; say so when a matter is weighty.',
  ].join('\n')
}

function sanitiseChat(input: unknown): ChatTurn[] {
  if (!Array.isArray(input)) return []
  const turns: ChatTurn[] = []
  for (const raw of input.slice(-CHAT_LIMITS.messages * 2)) {
    const item = raw as { role?: unknown; content?: unknown } | null
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string') continue
    const content = item.content.trim().slice(0, CHAT_LIMITS.charsPerMessage)
    if (content) turns.push({ role: item.role, content })
  }
  // Keep the newest turns that fit within the total budget.
  const kept: ChatTurn[] = []
  let total = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    if (kept.length >= CHAT_LIMITS.messages) break
    if (total + turns[i].content.length > CHAT_LIMITS.totalChars) break
    kept.unshift(turns[i])
    total += turns[i].content.length
  }
  return kept
}

async function handleChat(request: Request, url: URL, env: Env): Promise<Response> {
  if (url.pathname === '/api/chat/status') {
    return json({ configured: Boolean(env.AI_API_KEY), model: env.AI_MODEL || DEFAULT_AI_MODEL })
  }
  if (url.pathname !== '/api/chat') return json({ error: 'not_found' }, 404)
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  if (!env.AI_API_KEY) return json({ error: 'not_configured' }, 503)

  let body: { messages?: unknown; name?: unknown; lang?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return json({ error: 'bad_request' }, 400)
  }
  const messages = sanitiseChat(body?.messages)
  if (!messages.some(m => m.role === 'user')) return json({ error: 'bad_request', message: 'There is no message to send.' }, 400)

  const name = typeof body?.name === 'string' ? body.name.trim().replace(/[^\p{L}\p{N} '\-]/gu, '').slice(0, 40) : ''
  // "en", "ru" or "uz" — anything else falls back to replying in the user's own language.
  const lang = typeof body?.lang === 'string' && Object.prototype.hasOwnProperty.call(REPLY_LANGUAGES, body.lang) ? body.lang : ''
  const base = (env.AI_BASE_URL || DEFAULT_AI_BASE_URL).trim().replace(/\/+$/, '')
  const model = (env.AI_MODEL || DEFAULT_AI_MODEL).trim()
  // Newer reasoning-style models reject max_tokens / temperature; older ones expect max_tokens.
  const reasoningStyle = /^(o\d|gpt-5)/i.test(model)
  const payload: Record<string, unknown> = {
    model,
    messages: [{ role: 'system', content: billPrompt(name, lang) }, ...messages],
  }
  if (reasoningStyle) payload.max_completion_tokens = 1200
  else {
    payload.max_tokens = 900
    payload.temperature = 0.7
  }

  // A slow or stalled provider must not leave the chat spinning forever.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
  try {
    let upstream: Response
    try {
      upstream = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.AI_API_KEY },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
    } catch {
      return json({ error: controller.signal.aborted ? 'timeout' : 'network' }, controller.signal.aborted ? 504 : 502)
    }

    if (!upstream.ok) {
      // Do not log the key or the provider's response body; map the status to a safe message.
      if (upstream.status === 401 || upstream.status === 403) return json({ error: 'upstream_auth' }, 502)
      if (upstream.status === 429) return json({ error: 'rate_limited' }, 429)
      if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) return json({ error: 'upstream_model', status: upstream.status }, 502)
      return json({ error: 'upstream', status: upstream.status }, 502)
    }

    try {
      const data = (await upstream.json()) as { choices?: Array<{ message?: { content?: unknown } }> }
      const raw = data?.choices?.[0]?.message?.content
      // Most providers return a string; some routers return content as parts.
      const reply = typeof raw === 'string'
        ? raw.trim()
        : Array.isArray(raw)
          ? raw.map(part => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') ? (part as { text: string }).text : '').join('').trim()
          : ''
      if (!reply) return json({ error: 'empty_reply' }, 502)
      return json({ reply: reply.slice(0, 12000) })
    } catch {
      return json({ error: controller.signal.aborted ? 'timeout' : 'empty_reply' }, controller.signal.aborted ? 504 : 502)
    }
  } finally {
    clearTimeout(timer)
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/auth/')) return handleAuth(request, url, env)
    if (url.pathname.startsWith('/api/')) return handleChat(request, url, env)
    return env.ASSETS.fetch(request)
  },
}
