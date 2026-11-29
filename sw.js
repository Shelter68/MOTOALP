/* MotoAlp service worker.
   Con rete: scarica sempre la versione più recente dei file dell'app (aggiornamenti immediati).
   Senza rete o rete lentissima (oltre 4 s): usa la copia salvata nel telefono.
   Le mappe NON passano da qui: le gestisce l'app nella sua memoria (IndexedDB). */
const V = 'motoalp-v6';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'leaflet.js', 'leaflet-rotate.js', 'leaflet.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u =>
    fetch(new Request(u, {cache: 'reload'})).then(r => { if (r.ok) return c.put(u, r); }).catch(() => {})
  ))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(V);
    try {
      const r = await timeout(fetch(e.request, {cache: 'no-cache'}), 4000);
      if (!r.ok) throw new Error(r.status);
      c.put(e.request, r.clone());
      return r;
    } catch (err) {
      const hit = await c.match(e.request, {ignoreSearch: true});
      if (hit) return hit;
      if (e.request.mode === 'navigate') { const i = (await c.match('index.html')) || (await c.match('./')); if (i) return i; }
      return Response.error();
    }
  })());
});
