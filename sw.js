/* Offline support: keep a copy of the app so it opens without a connection.
 * Bump VERSION whenever a file below changes. Part of Small Business Kit. MIT License. */
const VERSION = 'get-paid-v2.0.1';
const FILES = [
  './',
  './index.html',
  './assets/kit.css',
  './assets/app.css',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './manifest.webmanifest',
  './src/calc.js',
  './src/store.js',
  './src/presets.js',
  './src/reminders.js',
  './src/kit-ai.js',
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
  // Only this site's own files. AI requests go straight to the network and are never stored.
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // Videos stream in pieces and aren't kept offline; let the browser fetch them directly.
  if (req.headers.has('range') || /\.(mp4|webm|vtt)$/i.test(new URL(req.url).pathname)) return;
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
