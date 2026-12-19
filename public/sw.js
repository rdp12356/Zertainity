// Only cache versioned public assets. Never persist authenticated routes or API data.
const CACHE_NAME = "zertainity-public-static-v8";
const SHELL = ["/index.html", "/favicon.svg", "/favicon.png"];
const MAX_CACHED_ENTRIES = 90;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then(async (cache) => {
    await Promise.allSettled(SHELL.map((path) => cache.add(path)));
    await self.skipWaiting();
  }));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("zertainity-") && name !== CACHE_NAME).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    // Never cache individual routes: students may be using shared devices.
    event.respondWith(fetch(req).catch(async () => (await caches.match("/index.html")) ?? Response.error()));
    return;
  }
  // Immutable Vite chunks and shipped fonts are safe to reuse; everything else
  // (including robots, sitemap, HTML, service worker and unknown file paths) goes to network.
  const isVersionedChunk = url.pathname.startsWith("/assets/") &&
    /-[a-zA-Z0-9_-]{8,}\.(?:js|css|woff2?|png|webp|svg)$/.test(url.pathname);
  const isShippedFont = url.pathname.startsWith("/fonts/") &&
    (url.pathname.endsWith(".woff2") || url.pathname.endsWith(".woff"));
  if ((!isVersionedChunk && !isShippedFont) || url.search || req.headers.has("authorization") || req.headers.has("range")) return;
  // Storage can be unavailable or full. Never discard a valid network response.
  const asset = (async () => {
    const cache = await caches.open(CACHE_NAME).catch(() => null);
    const hit = await cache?.match(req).catch(() => undefined);
    if (hit) return { response: hit };
    const response = await fetch(req);
    if (!cache || response.status !== 200 || response.type !== "basic" || response.redirected ||
        /no-store|private/i.test(response.headers.get("cache-control") || "") ||
        /text\/html/i.test(response.headers.get("content-type") || "")) return { response };
    const copy = response.clone();
    const saved = (async () => {
      await cache.put(req, copy);
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CACHED_ENTRIES)).map(key => cache.delete(key)));
    })().catch(() => undefined);
    return { response, saved };
  })();
  event.respondWith(asset.then(({ response }) => response));
  event.waitUntil(asset.then(({ saved }) => saved).catch(() => undefined));
});
