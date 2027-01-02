// Offline app shell for Personal OS.
// On install it saves the page, its hashed JS/CSS bundle, the fonts and the icons.
// Pages load from the network when possible and fall back to the cached shell.
// Other same-origin files are served cache-first, then saved on first use.
const CACHE = 'personal-os-v5'
const STATIC_FILES = [
  '/manifest.webmanifest',
  '/fonts.css',
  '/patterns.css',
  '/icon.svg',
  '/fonts/bricolage-grotesque-latin.woff2',
  '/fonts/bricolage-grotesque-latin-ext.woff2',
  '/fonts/dm-sans-latin.woff2',
  '/fonts/dm-sans-latin-ext.woff2',
]

async function save(cache, url) {
  try {
    const res = await fetch(url, { cache: 'reload' })
    if (res && res.ok) await cache.put(url, res)
  } catch (err) {
    // One missing file should not block the rest of the shell.
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    await Promise.all(STATIC_FILES.map(url => save(cache, url)))

    // Save the HTML shell and every local script/stylesheet it points at.
    try {
      const res = await fetch('/index.html', { cache: 'reload' })
      if (res.ok) {
        const html = await res.text()
        await cache.put('/index.html', new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }))
        const assets = new Set()
        for (const match of html.matchAll(/(?:src|href)="(\.?\/?assets\/[^"]+)"/g)) {
          assets.add(new URL(match[1], self.location.origin + '/').pathname)
        }
        await Promise.all([...assets].map(url => save(cache, url)))
      }
    } catch (err) {
      // Offline during install: the runtime cache below will pick files up as they load.
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // Server routes (Google sign-in, Bill's chat) always go straight to the network.
  if (url.pathname.startsWith('/auth/') || url.pathname.startsWith('/api/')) return

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req)
        const cache = await caches.open(CACHE)
        if (res && res.ok) cache.put('/index.html', res.clone())
        return res
      } catch (err) {
        const cache = await caches.open(CACHE)
        return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error()
      }
    })())
    return
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    const cached = await cache.match(req)
    if (cached) return cached
    try {
      const res = await fetch(req)
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone())
      return res
    } catch (err) {
      return cached || Response.error()
    }
  })())
})
