const STATIC_CACHE = "trilheo-static-v1";
const PAGE_CACHE = "trilheo-pages-v1";
const KEEP_CACHES = [STATIC_CACHE, PAGE_CACHE];
const FILL_PATH = /^\/[^/]+\/forms\/[^/]+\/fill\/?$/;
const STATIC_ASSET_REF = /\/_next\/static\/[^"'\s<>]+/g;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("trilheo-") && !KEEP_CACHES.includes(key)) {
          await caches.delete(key);
        }
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  if (request.mode === "navigate" && FILL_PATH.test(url.pathname)) {
    event.respondWith(networkFirstPage(event, request));
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function networkFirstPage(event, request) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type !== "opaqueredirect") {
      cache.put(request, response.clone());
      event.waitUntil(precacheReferencedAssets(response.clone()));
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

async function precacheReferencedAssets(response) {
  const html = await response.text();
  const paths = new Set(html.match(STATIC_ASSET_REF) ?? []);
  await Promise.all([...paths].map((path) => cacheFirst(new Request(path), STATIC_CACHE).catch(() => {})));
}
