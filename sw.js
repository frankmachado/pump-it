// build: 1797282800
// cache-bust: 1797282800
const CACHE_NAME = 'pump-it-v1797346304450';
const CACHE_PREFIX = 'pump-it-';
const APP_SHELL = [
  './index.html',
  './styles.css',
  './manifest.json',
  './js/app.js',
  './js/data.js',
  './js/services.js'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(APP_SHELL.map(async asset => {
      const request = new Request(new URL(asset, self.location.href), { cache: 'no-store' });
      const response = await fetch(request);
      if (!response.ok) throw new Error(`Não foi possível carregar ${asset}: HTTP ${response.status}`);
      await cache.put(request, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter(cacheName => cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME)
      .map(cacheName => caches.delete(cacheName)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== 'GET' || requestUrl.origin !== self.location.origin) return;

  const isNavigation = request.mode === 'navigate';
  const isAppAsset = /\.(?:js|css|json)$/i.test(requestUrl.pathname);
  if (!isNavigation && !isAppAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request, { cache: 'no-store' });
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch (error) {
      const cachedResponse = await cache.match(request);
      if (cachedResponse) return cachedResponse;
      if (isNavigation) {
        const appShell = await cache.match('./index.html');
        if (appShell) return appShell;
      }
      throw error;
    }
  })());
});
