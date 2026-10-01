const CACHE_NAME = 'veylo-static-v1';
const STATIC_ASSETS = ['/css/style.css', '/js/main.js', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // never cache POST/PUT/DELETE (cart, checkout, forms, etc.)

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // only handle our own assets, leave CDNs alone

  const isStaticAsset = STATIC_ASSETS.some((asset) => url.pathname === asset);

  if (isStaticAsset) {
    // Cache-first for our own static assets: fast repeat loads, falls back to network if not cached yet.
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        return res;
      }))
    );
  } else {
    // Network-first for everything else (pages, API-ish routes) so content is never stale;
    // only falls back to a cached copy if the network is genuinely unavailable.
    event.respondWith(
      fetch(request).catch(() => caches.match(request))
    );
  }
});
