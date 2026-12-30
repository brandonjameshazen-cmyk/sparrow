// Lets the app install and open without signal. Lead data is always fetched live, never cached here.
const C = 'sparrow-20';
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(['/', '/app.js', '/core.js', '/app.css', '/logo.svg', '/vendor/leaflet.js', '/vendor/leaflet.css', '/vendor/onest.woff2'])).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; }).catch(() => caches.match(e.request)));
});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then(w => w[0] ? w[0].focus() : clients.openWindow('/'))); });
