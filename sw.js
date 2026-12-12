const CACHE_NAME = 'teacher-hub-v4';
const ASSETS = [
  '/',
  '/index.html',
  '/quiz.html',
  '/styles.css',
  '/manifest.json',
  '/icons/icon.svg',
  '/js/app.js',
  '/js/student-quiz.js',
  '/js/timezones.js',
  '/js/storage.js',
  '/js/quiz.js',
  '/js/supabase-client.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.url.includes('/api/')) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
