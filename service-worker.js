/* StudySync Service Worker — offline shell + background sync trigger */
const CACHE_NAME = 'studysync-shell-v1';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './css/main.css',
  './css/themes.css',
  './css/components.css',
  './css/responsive.css',
  './js/app.js',
  './js/api.js',
  './js/auth.js',
  './js/camera.js',
  './js/config.js',
  './js/database.js',
  './js/devices.js',
  './js/gallery.js',
  './js/i18n.js',
  './js/lessons.js',
  './js/notifications.js',
  './js/pdf.js',
  './js/processing.js',
  './js/settings.js',
  './js/storage.js',
  './js/subjects.js',
  './js/sync.js',
  './js/tablet.js',
  './js/ui.js',
  './js/zip.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => cache.addAll(SHELL_ASSETS.filter((p) => p !== './' && p !== './index.html')))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache-first for same-origin static assets; offline fallback to cached index.html for navigation.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never cache Supabase/backend data

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});

// Background Sync: we only signal open clients to run the queue (uploads need auth +
// large blobs from IndexedDB and must never falsely claim success without server confirmation).
const SYNC_TAG = 'studysync-queue';
self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const client of clients) client.postMessage({ type: 'RUN_SYNC' });
        return Promise.resolve();
      })
    );
  }
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'REQUEST_SYNC' && self.registration.sync) {
    event.waitUntil(self.registration.sync.register(SYNC_TAG).catch(() => {}));
  }
  if (data.type === 'CACHE_SHELL') {
    event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(SHELL_ASSETS)).catch(() => {}));
  }
});
