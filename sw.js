/* RUN 12:1 service worker: app shell cache-first, data network-first. Bump VERSION on every release. */
const VERSION = 'run121-v1.6.1';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/injury-01.png', 'icons/injury-02.png', 'icons/injury-03.png', 'icons/injury-04.png', 'icons/injury-05.png', 'icons/injury-06.png', 'icons/injury-07.png', 'icons/injury-08.png', 'icons/injury-09.png', 'icons/injury-10.png', 'icons/injury-11.png', 'data/program.json', 'data/athlete.json'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  /* Never keep a copy of live data from another site: the private Garmin feed must be read fresh every time. */
  if (url.origin !== location.origin && !/(^|\.)(fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname)) return;
  const isData = url.origin === location.origin && url.pathname.includes('/data/');
  if (isData) {
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(ca => ca.put(req, c)); return r; }).catch(() => caches.match(req, {ignoreSearch: true})));
    return;
  }
  e.respondWith(caches.match(req, {ignoreSearch: true}).then(hit => hit || fetch(req).then(r => {
    if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(VERSION).then(ca => ca.put(req, c)); }
    return r;
  }).catch(() => url.origin === location.origin ? caches.match('index.html') : undefined)));
});
