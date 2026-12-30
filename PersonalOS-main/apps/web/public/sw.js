/*
 * Retiring service worker.
 *
 * Earlier, a different app on this origin registered a service worker at
 * scope "/" that cached pages/RSC responses cache-first. This file replaces it
 * at the same URL: it clears all caches, unregisters itself, and reloads any
 * open windows so they stop being controlled by the old worker.
 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      } catch {
        /* ignore */
      }
      try {
        await self.registration.unregister();
      } catch {
        /* ignore */
      }
      try {
        const clients = await self.clients.matchAll({ type: "window" });
        for (const client of clients) {
          client.navigate(client.url).catch(() => {});
        }
      } catch {
        /* ignore */
      }
    })(),
  );
});

self.addEventListener("fetch", () => {
  // Never intercept requests; fall through to the network.
});
