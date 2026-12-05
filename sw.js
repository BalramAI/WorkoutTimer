/* Workout Timer – service worker: makes the app load and run with no internet.
   Strategy: serve from cache instantly, refresh the cache in the background
   (so a new version shows up on the next launch). Bump CACHE when files change. */
const CACHE = 'workout-timer-v3';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './audio.js',
  './manifest.json',
  './icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req)
      .then((res) => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
      .catch(() => cached);
    event.waitUntil(network.then(() => undefined, () => undefined));
    return cached || network;
  })());
});
