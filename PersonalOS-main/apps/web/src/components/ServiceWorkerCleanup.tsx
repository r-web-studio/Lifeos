"use client";

import { useEffect } from "react";

/**
 * This app does not use a service worker. An earlier app previewed on the same
 * origin (the Filed PWA) registered one that cached navigations and Next.js RSC
 * responses cache-first, which leaves stale pages behind. Actively unregister
 * any worker and clear its caches, then reload once so the page is no longer
 * controlled by it.
 */
export function ServiceWorkerCleanup() {
  useEffect(() => {
    let cancelled = false;

    (async () => {
      let hadRegistrations = false;
      try {
        if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
          const registrations = await navigator.serviceWorker.getRegistrations();
          hadRegistrations = registrations.length > 0;
          await Promise.all(
            registrations.map((r) => r.unregister().catch(() => false)),
          );
        }
      } catch {
        // Service workers unavailable (private mode, insecure context, …).
      }

      try {
        if (typeof caches !== "undefined") {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
        }
      } catch {
        // Cache storage unavailable.
      }

      if (cancelled || !hadRegistrations) return;
      // A removed worker keeps controlling open pages until the next
      // navigation, so reload once (guarded to avoid any reload loop).
      try {
        if (!sessionStorage.getItem("personal-os:sw-cleaned")) {
          sessionStorage.setItem("personal-os:sw-cleaned", "1");
          window.location.reload();
        }
      } catch {
        // Ignore storage restrictions.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
