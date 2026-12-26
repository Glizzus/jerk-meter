// Keeps a copy of the page so it opens with no signal, as sleep-bank's generated worker does.
// There is no build step to stamp versions, so the network copy wins whenever it answers
// within 3 seconds, and the saved copy is used otherwise.
const CACHE = "jerk-meter";
const FILES = [
  "./",
  "app.js",
  "bars.js",
  "physics.js",
  "record.js",
  "commit.js",
  "keepawake.js",
  "digits.woff2",
  "manifest.webmanifest",
  "pwa-192x192.png",
  "pwa-512x512.png",
  "apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(e.request, { cache: "no-cache", signal: AbortSignal.timeout(3000) });
        if (fresh.ok) await cache.put(e.request, fresh.clone());
        return fresh;
      } catch {
        return (await cache.match(e.request, { ignoreSearch: true })) ?? Response.error();
      }
    })(),
  );
});
