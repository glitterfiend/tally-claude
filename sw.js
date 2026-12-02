/* Tally service worker
 * - Precaches the app shell on install
 * - Dynamically caches everything else it sees at runtime (stale-while-revalidate)
 * - Caps the dynamic cache size and cleans up old versions
 */
const VERSION = 'v1';
const STATIC_CACHE = `tally-static-${VERSION}`;
const DYNAMIC_CACHE = `tally-dynamic-${VERSION}`;
const MAX_DYNAMIC_ITEMS = 40;

// Only the essentials. Icons etc. are picked up dynamically when first requested.
const APP_SHELL = ['./', './index.html', './manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [STATIC_CACHE, DYNAMIC_CACHE];
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith('tally-') && !keep.includes(n)).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

// Keep the dynamic cache from growing forever: drop the oldest entries first.
async function trimCache(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxItems) {
    await cache.delete(keys[0]);
    return trimCache(cacheName, maxItems);
  }
}

// Dynamic caching: serve from cache instantly, refresh it from the network in the background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(DYNAMIC_CACHE);
  const cached = (await caches.match(request)) || null;

  const network = fetch(request)
    .then((response) => {
      // Cache good same-origin responses and opaque cross-origin ones (CDN fonts, images…)
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone()).then(() => trimCache(DYNAMIC_CACHE, MAX_DYNAMIC_ITEMS));
      }
      return response;
    })
    .catch(() => null);

  return cached || (await network) || Response.error();
}

// Pages: try the network first so updates show up, fall back to cache when offline.
async function networkFirstPage(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    return (
      (await caches.match(request, { ignoreSearch: true })) ||
      (await caches.match('./index.html')) ||
      Response.error()
    );
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith('http')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
  } else {
    event.respondWith(staleWhileRevalidate(request));
  }
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
