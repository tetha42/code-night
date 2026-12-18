// Kış Kalkanı service worker (ES module). Routing decisions live in js/pwa/route-request.js.
import { PRECACHE_URLS, PRECACHE_VERSION } from './js/pwa/precache-manifest.js';
import { routeRequest, STRATEGY } from './js/pwa/route-request.js';

const CACHE_PREFIX = 'kk-';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${PRECACHE_VERSION}`;
const ASSETS_CACHE = `${CACHE_PREFIX}assets-v1`;
const API_CACHE = `${CACHE_PREFIX}api-v1`;
const CURRENT_CACHES = [SHELL_CACHE, ASSETS_CACHE, API_CACHE];
const API_TIMEOUT_MS = 3000;
const OFFLINE_URL = new URL('offline.html', self.registration.scope).href;
const ROOT_URL = new URL('.', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const urls = PRECACHE_URLS.map((u) => new URL(u, self.registration.scope).href);
    await cache.addAll(urls.map((u) => new Request(u, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && !CURRENT_CACHES.includes(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING' || event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const strategy = routeRequest(request.url, request.method, { origin: self.location.origin, mode: request.mode });
  switch (strategy) {
    case STRATEGY.NAVIGATION: return event.respondWith(handleNavigation(request));
    case STRATEGY.APP_SHELL: return event.respondWith(handleAppShell(event, request));
    case STRATEGY.ASSETS_SWR: return event.respondWith(handleStaleWhileRevalidate(event, request, ASSETS_CACHE));
    case STRATEGY.API_NETWORK_FIRST: return event.respondWith(handleNetworkFirst(request, API_CACHE));
    default: return undefined; // bypass: browser default
  }
});

function isCacheable(response) {
  return response && response.ok && response.status === 200 && response.type !== 'opaque';
}

async function refresh(cacheName, request) {
  const response = await fetch(request);
  if (isCacheable(response)) await (await caches.open(cacheName)).put(request, response.clone());
  return response;
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    return response;
  } catch {
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match(ROOT_URL)) || (await cache.match(new URL('index.html', ROOT_URL).href))
      || (await cache.match(OFFLINE_URL)) || Response.error();
  }
}

async function handleAppShell(event, request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) {
    event.waitUntil(refresh(SHELL_CACHE, request).catch(() => {})); // background update
    return cached;
  }
  try { return await refresh(SHELL_CACHE, request); } catch {
    return (await cache.match(OFFLINE_URL)) || Response.error();
  }
}

async function handleStaleWhileRevalidate(event, request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = refresh(cacheName, request.clone());
  if (cached) { event.waitUntil(network.catch(() => {})); return cached; }
  try { return await network; } catch { return Response.error(); }
}

async function handleNetworkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(request, { signal: controller.signal });
    if (isCacheable(response)) await cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(JSON.stringify({ hata: { kod: 503, mesaj: 'Çevrimdışı: bu veri önbellekte yok.' } }), {
      status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  } finally { clearTimeout(timer); }
}
