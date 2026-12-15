/* Offline support: keep a copy of the app so it opens without a connection.
 * Bump VERSION whenever a file below changes. Part of Small Business Kit. MIT License. */
const VERSION = 'iqb-v1.0.0';
const FILES = [
  './',
  './index.html',
  './assets/kit.css',
  './assets/app.css',
  './assets/icon.svg',
  './manifest.webmanifest',
  './src/calc.js',
  './src/store.js',
  './src/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first, so updates show up straight away; the cache covers offline use.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        if (res.ok) caches.open(VERSION).then((cache) => cache.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html'))),
  );
});
