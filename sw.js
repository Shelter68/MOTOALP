/* MotoAlp service worker: tiene l'app disponibile anche senza rete.
   Le mappe NON passano da qui: le gestisce l'app nella sua memoria (IndexedDB). */
const V = 'motoalp-v2';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'leaflet.js', 'leaflet-rotate.js', 'leaflet.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  /* prima la copia locale (istantanea anche in montagna), poi aggiorna in background */
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(e.request, {ignoreSearch: true});
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const r = await net;
    return r || (e.request.mode === 'navigate' ? c.match('index.html') : Response.error());
  }));
});
