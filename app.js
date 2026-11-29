'use strict';
{
const VERSION = '7 · 29 nov 2026';
/* ================= utilità ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const RE = 6371008.8, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function dist(a1, o1, a2, o2) {
  const dA = rad(a2 - a1), dO = rad(o2 - o1);
  const h = Math.sin(dA / 2) ** 2 + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(dO / 2) ** 2;
  return 2 * RE * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(a1, o1, a2, o2) {
  const y = Math.sin(rad(o2 - o1)) * Math.cos(rad(a2));
  const x = Math.cos(rad(a1)) * Math.sin(rad(a2)) - Math.sin(rad(a1)) * Math.cos(rad(a2)) * Math.cos(rad(o2 - o1));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const card = b => CARD[Math.round(b / 45) % 8];
const nf = (v, d = 0) => v.toLocaleString('it-IT', {minimumFractionDigits: d, maximumFractionDigits: d});
const fmtD = m => m < 1000 ? Math.round(m) + ' m' : nf(m / 1000, m < 10000 ? 2 : 1) + ' km';
const fmtT = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 3600) + ':' + String(Math.floor(s % 3600 / 60)).padStart(2, '0'); };
const fmtDate = t => new Date(t).toLocaleDateString('it-IT', {day: '2-digit', month: 'short', year: 'numeric'});
function dms(v, pos, neg) {
  const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
  return d + '°' + String(m).padStart(2, '0') + "'" + nf(s, 1).padStart(4, '0') + '" ' + (v >= 0 ? pos : neg);
}
let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} }
/* conferma con doppio tocco: niente popup di sistema */
function confirmTap(btn, label) {
  if (btn.dataset.armed) return true;
  const old = btn.textContent; btn.dataset.armed = '1'; btn.textContent = label || 'Tocca ancora per confermare';
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3000);
  return false;
}

/* ================= impostazioni ================= */
const DEF = {mapyKey: '', orient: 'heading', layer: 'topo', hike: false, wake: true, autoCache: true, offTh: 50, maxAcc: 30, eleOff: 0, view: null, visible: [], navId: null, navRev: false};
let S = {...DEF};
try { S = {...DEF, ...JSON.parse(localStorage.getItem('motoalp.s') || '{}')}; } catch (e) {}
const saveS = () => { try { localStorage.setItem('motoalp.s', JSON.stringify(S)); } catch (e) {} };

/* ================= IndexedDB ================= */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('motoalp', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('tiles');
      d.createObjectStore('tracks', {keyPath: 'id', autoIncrement: true});
      d.createObjectStore('wpts', {keyPath: 'id', autoIncrement: true});
      d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = (store, mode, fn) => open().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode), q = fn(t.objectStore(store));
    t.oncomplete = () => res(q ? q.result : undefined);
    t.onerror = t.onabort = () => rej(t.error);
  }));
  return {
    get: (s, k) => tx(s, 'readonly', o => o.get(k)),
    key: (s, k) => tx(s, 'readonly', o => o.getKey(k)),
    put: (s, v, k) => tx(s, 'readwrite', o => k === undefined ? o.put(v) : o.put(v, k)),
    del: (s, k) => tx(s, 'readwrite', o => o.delete(k)),
    all: s => tx(s, 'readonly', o => o.getAll()),
    count: s => tx(s, 'readonly', o => o.count()),
    clear: s => tx(s, 'readwrite', o => o.clear())
  };
})();
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

/* ================= mappe ================= */
const LAYERS = {
  topo: {name: 'Topografica', sub: 'OpenTopoMap · curve di livello, sentieri, mulattiere', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', s: 'abc', max: 17, kb: 32, bulk: true, c: '#c9b98f', attr: 'Mappa © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA) · dati © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'},
  mapy: {name: 'Turistica Mapy.com', sub: 'Mapy.com · sentieri, carrarecce, rilievo · serve la tua chiave', url: 'https://api.mapy.com/v1/maptiles/outdoor/256/{z}/{x}/{y}?lang=it&apikey={k}', s: '', max: 19, kb: 25, bulk: true, key: true, c: '#cfe3b5', attr: '<a href="https://api.mapy.com/copyright" target="_blank">&copy; Seznam.cz a.s. a další</a>'},
  cyclosm: {name: 'Fondo stradale', sub: 'CyclOSM · tipo di sterrato e piste', url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', s: 'abc', max: 19, kb: 30, bulk: false, c: '#e9e3d3', attr: '<a href="https://www.cyclosm.org">CyclOSM</a> · dati © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'},
  sat: {name: 'Satellite', sub: 'Esri World Imagery', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', s: '', max: 18, kb: 28, bulk: true, c: '#4d5a3c', attr: 'Immagini © Esri, Maxar, Earthstar Geographics'},
  osm: {name: 'Stradale', sub: 'OpenStreetMap standard', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', s: '', max: 19, kb: 20, bulk: false, c: '#f2efe9', attr: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}
};
const HIKE = {url: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', max: 17, attr: 'Sentieri © <a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a>'};
const tileUrl = (c, z, x, y) => c.url.replace('{k}', encodeURIComponent(S.mapyKey || '')).replace('{s}', c.s ? c.s[Math.abs(x + y) % c.s.length] : '').replace('{z}', z).replace('{x}', x).replace('{y}', y);

async function loadTile(key, url) {
  try { const b = await DB.get('tiles', key); if (b) return URL.createObjectURL(b); } catch (e) {}
  const r = await fetch(url, {mode: 'cors', credentials: 'omit'});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const b = await r.blob();
  if (S.autoCache) DB.put('tiles', b, key).catch(() => {});
  return URL.createObjectURL(b);
}
/* tile layer che legge prima dalla memoria del telefono */
const CachedLayer = L.TileLayer.extend({
  createTile(coords, done) {
    const img = document.createElement('img');
    img.alt = ''; img.setAttribute('role', 'presentation');
    const key = this.options.lid + '/' + coords.z + '/' + coords.x + '/' + coords.y;
    const url = this.getTileUrl(coords);
    loadTile(key, url).then(u => {
      img.onload = () => { URL.revokeObjectURL(u); done(null, img); };
      img.onerror = e => done(e, img);
      img.src = u;
    }).catch(() => {
      if (!navigator.onLine) { done(new Error('offline'), img); return; }
      img.onload = () => done(null, img); img.onerror = e => done(e, img); img.src = url;
    });
    return img;
  }
});

const map = L.map('map', {zoomControl: false, maxZoom: 19, minZoom: 4, zoomSnap: 1, rotate: true, bearing: 0, touchRotate: false, shiftKeyRotate: false, rotateControl: false, compassBearing: false})
  .setView(S.view ? [S.view[0], S.view[1]] : [46.15, 9.75], S.view ? S.view[2] : 9);
L.control.scale({imperial: false, position: 'bottomleft', maxWidth: 140}).addTo(map);
map.attributionControl.setPrefix('');
const base = {};
for (const [id, c] of Object.entries(LAYERS))
  base[id] = new CachedLayer(c.url, {lid: id, k: encodeURIComponent(S.mapyKey || ''), subdomains: c.s || 'a', maxZoom: 19, maxNativeZoom: c.max, attribution: c.attr, keepBuffer: 3});
const hikeLayer = new CachedLayer(HIKE.url, {lid: 'hike', subdomains: 'a', maxZoom: 19, maxNativeZoom: HIKE.max, attribution: HIKE.attr, opacity: .85, zIndex: 5});
let curBase = null;
/* logo obbligatorio quando si usa la mappa Mapy.com */
const MapyLogo = L.Control.extend({
  options: {position: 'bottomleft'},
  onAdd() {
    const d = L.DomUtil.create('div', 'mapylogo');
    d.innerHTML = '<a href="https://mapy.com/" target="_blank" rel="noopener"><img src="https://api.mapy.com/img/api/logo.svg" alt="Mapy.com" height="20"></a>';
    L.DomEvent.disableClickPropagation(d); return d;
  }
});
const mapyLogo = new MapyLogo();
function setLayer(id, quiet) {
  if (!base[id]) id = 'topo';
  if (LAYERS[id].key && !S.mapyKey) {
    if (!quiet) { toast('Prima inserisci la tua chiave Mapy.com in Posizione → Impostazioni', 4500); openSheet('more'); setTimeout(() => { const k = $('#sMapy'); if (k) k.focus(); }, 300); }
    if (curBase) return; id = 'topo';
  }
  if (curBase) map.removeLayer(curBase);
  curBase = base[id].addTo(map);
  if (id === 'mapy') mapyLogo.addTo(map); else mapyLogo.remove();
  S.layer = id; saveS(); renderLayers(); renderDlEst();
}
async function setMapyKey(k) {
  k = String(k || '').trim();
  S.mapyKey = k; saveS();
  base.mapy.options.k = encodeURIComponent(k);
  if (!k) { if (S.layer === 'mapy') setLayer('topo', true); renderLayers(); toast('Chiave Mapy.com rimossa'); return; }
  try {
    const r = await fetch(tileUrl(LAYERS.mapy, 10, 538, 365), {mode: 'cors', credentials: 'omit'});
    if (r.status === 401 || r.status === 403) { toast('Chiave Mapy.com non accettata: controlla di averla copiata tutta e, se hai impostato i Referrers, che ci sia l\'indirizzo della tua app', 6000); return; }
    toast(r.ok ? 'Chiave Mapy.com valida: trovi la mappa in Mappe' : 'Chiave salvata (verifica non riuscita: ' + r.status + ')', 4000);
  } catch (e) { toast('Chiave salvata. La verifico quando c\'è rete.', 4000); }
  if (S.layer === 'mapy') base.mapy.redraw();
  renderLayers();
}
function setHike(on) { S.hike = on; saveS(); if (on) hikeLayer.addTo(map); else map.removeLayer(hikeLayer); }

let viewT;
map.on('moveend', () => {
  clearTimeout(viewT);
  viewT = setTimeout(() => { const c = map.getCenter(); S.view = [+c.lat.toFixed(5), +c.lng.toFixed(5), map.getZoom()]; saveS(); }, 600);
  if ($('#sh-map').classList.contains('open')) renderDlEst();
});

/* ================= GPS e bussola ================= */
let pos = null, lastCourse = null, follow = true, watchId = null, compass = null, firstFix = true;
const meIcon = L.divIcon({className: 'me nohead', html: '<svg viewBox="0 0 40 40"><path d="M20 3 L32 35 L20 27 L8 35 Z"/></svg><div class="dc"></div>', iconSize: [40, 40], iconAnchor: [20, 20]});
const meMk = L.marker([0, 0], {icon: meIcon, interactive: false, keyboard: false, zIndexOffset: 1000});
const accC = L.circle([0, 0], {radius: 1, color: '#ff7a1a', weight: 1, opacity: .6, fillOpacity: .1, interactive: false});

function startGPS() {
  if (!('geolocation' in navigator)) { setAcc(null, 'Nessun GPS'); return; }
  if (watchId != null) return;
  watchId = navigator.geolocation.watchPosition(onPos, onGpsErr, {enableHighAccuracy: true, maximumAge: 0, timeout: 30000});
}
function onGpsErr(e) {
  if (e.code === 1) {
    setAcc(null, 'negato');
    toast('Permesso di posizione negato. Abilitalo per questo sito nelle impostazioni di Chrome.', 5000);
    navigator.geolocation.clearWatch(watchId); watchId = null;
  } else setAcc(null, 'cerco…');
}
function setAcc(acc, txt) {
  const c = $('#cGps'); c.classList.remove('good', 'mid', 'bad');
  if (acc == null) { $('#hAcc').textContent = txt || '…'; c.classList.add('bad'); return; }
  $('#hAcc').textContent = Math.round(acc);
  c.classList.add(acc <= 12 ? 'good' : acc <= 35 ? 'mid' : 'bad');
}
function onPos(p) {
  const c = p.coords, t = p.timestamp || Date.now();
  const ele = (c.altitude != null && !isNaN(c.altitude)) ? c.altitude + Number(S.eleOff || 0) : null;
  let spd = (c.speed != null && !isNaN(c.speed)) ? c.speed : null;
  if (spd == null && pos) { const dt = (t - pos.t) / 1000; if (dt > 0) spd = dist(pos.lat, pos.lon, c.latitude, c.longitude) / dt; }
  let hdg = null;
  if (c.heading != null && !isNaN(c.heading) && (spd || 0) > 1.5) hdg = c.heading;
  else if ((spd || 0) > 1.5 && lastCourse) {
    if (dist(lastCourse.lat, lastCourse.lon, c.latitude, c.longitude) > 8) hdg = bearing(lastCourse.lat, lastCourse.lon, c.latitude, c.longitude);
    else hdg = pos && pos.hdg;
  }
  if (!lastCourse || dist(lastCourse.lat, lastCourse.lon, c.latitude, c.longitude) > 8) lastCourse = {lat: c.latitude, lon: c.longitude};
  pos = {lat: c.latitude, lon: c.longitude, acc: c.accuracy, ele, spd: spd || 0, hdg, t};
  if (!map.hasLayer(meMk)) { meMk.addTo(map); accC.addTo(map); }
  meMk.setLatLng([pos.lat, pos.lon]); accC.setLatLng([pos.lat, pos.lon]).setRadius(pos.acc);
  if (firstFix) { firstFix = false; if (follow) map.setView([pos.lat, pos.lon], Math.max(map.getZoom(), 14)); }
  else if (follow) map.panTo([pos.lat, pos.lon], {animate: true, duration: .5});
  setAcc(pos.acc);
  $('#hSpd').textContent = pos.spd * 3.6 < 1 ? '0' : Math.round(pos.spd * 3.6);
  $('#hEle').textContent = ele == null ? '–' : Math.round(ele);
  drawHeading();
  recAdd();
  updateNav();
  if ($('#sh-more').classList.contains('open')) renderPos();
}
function curHeading() { return pos && pos.hdg != null ? {h: pos.hdg, src: 'rotta'} : compass != null ? {h: compass, src: 'bussola'} : null; }
let hdgRaf = 0, rotT = 0;
const mapBrg = () => (map.getBearing ? map.getBearing() : 0) || 0;
function drawHeading() {
  if (hdgRaf) return;
  hdgRaf = requestAnimationFrame(() => {
    hdgRaf = 0;
    const h = curHeading(), el = meMk.getElement();
    if (h) { $('#hHdg').textContent = Math.round(h.h) + '°'; $('#hHdgL').textContent = card(h.h) + ' · ' + h.src; }
    else { $('#hHdg').textContent = '–'; $('#hHdgL').textContent = 'rotta'; }
    /* mappa orientata nella direzione di marcia: ruota la carta, la freccia resta verso l'alto */
    const now = Date.now();
    if (S.orient === 'heading' && follow && h && map.setBearing && now - rotT > 90) {
      const cur = mapBrg(), target = (360 - h.h) % 360, d = ((target - cur + 540) % 360) - 180;
      if (Math.abs(d) > 1.5) { rotT = now; map.setBearing(cur + d * (h.src === 'bussola' ? .35 : .7)); }
    }
    const mb = mapBrg();
    if (el) {
      el.classList.toggle('nohead', !h);
      const s = el.querySelector('svg'); if (s && h) s.style.transform = 'rotate(' + (h.h + mb) + 'deg)';
    }
    const nd = document.getElementById('needle'); if (nd) nd.setAttribute('transform', 'rotate(' + mb + ' 12 12)');
    if (nav && nav.brg != null) setArrow(nav.brg);
  });
}
function ensureOrientBtn() {
  if ($('#bOrient')) return;
  const f = $('.fabs'); if (!f) return;
  f.insertAdjacentHTML('afterbegin', '<button class="fab" id="bOrient" type="button" data-act="orient" aria-label="Orientamento mappa"><svg viewBox="0 0 24 24"><g id="needle"><path d="M12 1.5l4.2 10.5H7.8z" fill="#ff3b30"/><path d="M12 22.5L7.8 12h8.4z" fill="currentColor"/></g></svg></button>');
}
function setOrient(m) {
  S.orient = m; saveS();
  ensureOrientBtn();
  const ob = $('#bOrient'); if (ob) ob.classList.toggle('on', m === 'heading');
  if (m === 'north' && map.setBearing) map.setBearing(0);
  drawHeading();
}
function onOrient(e) {
  let h = null;
  if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;
  if (h == null) return;
  const a = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  compass = (h + a + 360) % 360;
  drawHeading();
}
if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onOrient);
else window.addEventListener('deviceorientation', onOrient);
let iosAsked = false;
document.addEventListener('click', () => {
  if (iosAsked) return; iosAsked = true;
  if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function')
    DeviceOrientationEvent.requestPermission().catch(() => {});
  wake();
}, {once: false});

function setFollow(on) {
  follow = on; $('#bFollow').classList.toggle('on', on);
  if (on && pos) map.setView([pos.lat, pos.lon], Math.max(map.getZoom(), 14));
  if (on && !pos) { startGPS(); toast('Cerco il segnale GPS…'); }
}
map.on('dragstart', () => { if (follow) setFollow(false); });

/* schermo acceso */
let wl = null;
const wantWake = () => S.wake || (rec && !rec.paused);
async function wake() {
  if (!wantWake() || wl || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } catch (e) {}
}
function unwake() { if (wl && !wantWake()) { wl.release().catch(() => {}); wl = null; } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });

/* online/offline */
const netUpd = () => $('#offChip').classList.toggle('on', !navigator.onLine);
addEventListener('online', netUpd); addEventListener('offline', netUpd); netUpd();

/* ================= statistiche tracce ================= */
function stats(segs, th = 3) {
  let len = 0, gain = 0, loss = 0, maxE = null, minE = null, t0 = null, t1 = null;
  for (const s of segs) {
    let ref = null;
    for (let i = 0; i < s.length; i++) {
      const p = s[i];
      if (i) len += dist(s[i - 1][0], s[i - 1][1], p[0], p[1]);
      if (p[2] != null) {
        if (ref == null) ref = p[2];
        const d = p[2] - ref;
        if (d >= th) { gain += d; ref = p[2]; } else if (d <= -th) { loss -= d; ref = p[2]; }
        maxE = maxE == null ? p[2] : Math.max(maxE, p[2]); minE = minE == null ? p[2] : Math.min(minE, p[2]);
      }
      if (p[3]) { if (t0 == null) t0 = p[3]; t1 = p[3]; }
    }
  }
  return {len, gain: Math.round(gain), loss: Math.round(loss), maxE: maxE == null ? null : Math.round(maxE), minE: minE == null ? null : Math.round(minE), dur: t0 && t1 ? t1 - t0 : null};
}

/* ================= GPX ================= */
function parseGPX(text, fname) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('file non valido');
  const by = (el, n) => [...el.getElementsByTagNameNS('*', n)];
  const pt = e => {
    const el = by(e, 'ele')[0], tm = by(e, 'time')[0];
    return [+e.getAttribute('lat'), +e.getAttribute('lon'), el && el.textContent.trim() !== '' && !isNaN(+el.textContent) ? Math.round(+el.textContent * 10) / 10 : null, tm ? (Date.parse(tm.textContent) || null) : null];
  };
  const ok = p => isFinite(p[0]) && isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
  const segs = [];
  for (const sg of by(doc, 'trkseg')) { const a = by(sg, 'trkpt').map(pt).filter(ok); if (a.length > 1) segs.push(a); }
  if (!segs.length) { const a = by(doc, 'trkpt').map(pt).filter(ok); if (a.length > 1) segs.push(a); }
  for (const r of by(doc, 'rte')) { const a = by(r, 'rtept').map(pt).filter(ok); if (a.length > 1) segs.push(a); }
  const wpts = by(doc, 'wpt').map(w => { const p = pt(w), n = by(w, 'name')[0]; return {lat: p[0], lon: p[1], ele: p[2], name: n ? n.textContent.trim() : ''}; }).filter(w => isFinite(w.lat) && isFinite(w.lon));
  if (!segs.length && !wpts.length) throw new Error('nessuna traccia trovata');
  const trk = by(doc, 'trk')[0] || by(doc, 'rte')[0] || by(doc, 'metadata')[0];
  const nm = trk && by(trk, 'name')[0];
  return {name: (nm && nm.textContent.trim()) || fname.replace(/\.gpx$/i, ''), type: 'gpx', date: Date.now(), segs, wpts};
}
const xesc = s => String(s ?? '').replace(/[<>&"']/g, c => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[c]));
function toGPX(name, segs, wpts) {
  const pt = (tag, p) => `<${tag} lat="${p[0]}" lon="${p[1]}">${p[2] != null ? `<ele>${p[2]}</ele>` : ''}${p[3] ? `<time>${new Date(p[3]).toISOString()}</time>` : ''}</${tag}>`;
  let x = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="MotoAlp" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${xesc(name)}</name><time>${new Date().toISOString()}</time></metadata>\n`;
  for (const w of wpts || []) x += `<wpt lat="${w.lat}" lon="${w.lon}">${w.ele != null ? `<ele>${w.ele}</ele>` : ''}<name>${xesc(w.name)}</name>${w.type ? `<type>${xesc(w.type)}</type>` : ''}</wpt>\n`;
  if (segs && segs.length) x += `<trk><name>${xesc(name)}</name>\n` + segs.map(s => '<trkseg>\n' + s.map(p => pt('trkpt', p)).join('\n') + '\n</trkseg>').join('\n') + '\n</trk>\n';
  return x + '</gpx>\n';
}
const fileName = n => (String(n).replace(/[^\w\-àèéìòù ]+/gi, '').trim().replace(/\s+/g, '_') || 'traccia') + '.gpx';
async function exportFile(name, text) {
  const fn = fileName(name);
  try {
    const f = new File([text], fn, {type: 'application/gpx+xml'});
    if (navigator.canShare && navigator.canShare({files: [f]})) { await navigator.share({files: [f], title: name}); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: 'application/gpx+xml'}));
  a.download = fn; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  toast('Salvato in Download: ' + fn);
}

/* ================= tracce salvate ================= */
let tracks = [];
const trkLayers = new Map();
const COL = {gpx: '#d61f8a', rec: '#1d5fd6'};
/* frecce di direzione lungo le tracce: distanza costante sullo schermo, solo nella zona visibile */
const arrowGroups = new Map();
function buildArrows(t) {
  const ag = arrowGroups.get(t.id); if (!ag) return;
  ag.clearLayers();
  if (!t.segs.length) return;
  const rev = nav && nav.kind === 'track' && nav.id === t.id && nav.rev;
  const c = map.getCenter(), z = map.getZoom();
  const step = 40075016.686 * Math.cos(rad(c.lat)) / 2 ** (z + 8) * 90;   // circa 90 px
  const vb = map.getBounds().pad(.25), mb = mapBrg(), col = COL[t.type] || COL.gpx;
  let n = 0;
  for (const seg of t.segs) {
    let walked = 0, next = step / 2;
    for (let i = 1; i < seg.length && n < 250; i++) {
      const a = seg[i - 1], b = seg[i], d = dist(a[0], a[1], b[0], b[1]);
      if (!d) continue;
      while (walked + d >= next && n < 250) {
        const f = (next - walked) / d, lat = a[0] + f * (b[0] - a[0]), lon = a[1] + f * (b[1] - a[1]);
        if (vb.contains([lat, lon])) {
          let br = bearing(a[0], a[1], b[0], b[1]); if (rev) br = (br + 180) % 360;
          L.marker([lat, lon], {interactive: false, keyboard: false, icon: L.divIcon({className: 'tarr', iconSize: [26, 26], iconAnchor: [13, 13],
            html: `<svg viewBox="0 0 26 26" data-b="${br.toFixed(1)}" style="transform:rotate(${(br + mb).toFixed(1)}deg)"><circle cx="13" cy="13" r="11" fill="${col}" stroke="#fff" stroke-width="2"/><path d="M8 17.5 L13 6.5 L18 17.5 L13 14.5 Z" fill="#fff"/></svg>`})}).addTo(ag);
          n++;
        }
        next += step;
      }
      walked += d;
    }
  }
}
/* pallini ogni 5 km, contati nel senso di percorrenza */
const kmGroups = new Map();
function buildKm(t) {
  const kg = kmGroups.get(t.id); if (!kg) return;
  kg.clearLayers();
  const rev = nav && nav.kind === 'track' && nav.id === t.id && nav.rev;
  const total = (t.stats && t.stats.len) || stats(t.segs).len, STEP = 5000, col = COL[t.type] || COL.gpx;
  const targets = [];
  for (let k = 1; k * STEP < total - 200; k++) targets.push({d: rev ? total - k * STEP : k * STEP, km: k * 5});
  targets.sort((a, b) => a.d - b.d);
  let walked = 0, ti = 0;
  for (const seg of t.segs) {
    for (let i = 1; i < seg.length && ti < targets.length; i++) {
      const a = seg[i - 1], b = seg[i], d = dist(a[0], a[1], b[0], b[1]);
      while (ti < targets.length && walked + d >= targets[ti].d) {
        const f = d ? (targets[ti].d - walked) / d : 0;
        L.marker([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])], {interactive: false, keyboard: false, zIndexOffset: 500,
          icon: L.divIcon({className: 'tkm', iconSize: [30, 30], iconAnchor: [15, 15], html: `<span style="border-color:${col}">${targets[ti].km}</span>`})}).addTo(kg);
        ti++;
      }
      walked += d;
    }
  }
}
function buildDeco(t) { buildArrows(t); buildKm(t); }
const kmZoom = () => map.getContainer().classList.toggle('lowz', map.getZoom() < 10);
map.on('zoomend', kmZoom);
function refreshArrows() { for (const t of tracks) if (S.visible.includes(t.id)) buildArrows(t); }
let arrT = 0, arrRaf = 0;
map.on('zoomend moveend', () => { clearTimeout(arrT); arrT = setTimeout(refreshArrows, 120); });
map.on('rotate', () => {
  if (arrRaf) return;
  arrRaf = requestAnimationFrame(() => {
    arrRaf = 0; const mb = mapBrg();
    document.querySelectorAll('.tarr svg').forEach(e => { e.style.transform = 'rotate(' + (+e.dataset.b + mb) + 'deg)'; });
  });
});
function trackLayer(t) {
  const g = L.layerGroup();
  const ll = t.segs.map(s => s.map(p => [p[0], p[1]]));
  if (ll.length) {
    L.polyline(ll, {color: '#fff', weight: 9, opacity: .85, interactive: false}).addTo(g);
    L.polyline(ll, {color: COL[t.type] || COL.gpx, weight: 5, opacity: .95, interactive: false}).addTo(g);
    const f = t.segs[0][0], l = t.segs[t.segs.length - 1].slice(-1)[0];
    L.circleMarker([f[0], f[1]], {radius: 7, color: '#fff', weight: 3, fillColor: '#1fa34a', fillOpacity: 1, interactive: false}).addTo(g);
    L.circleMarker([l[0], l[1]], {radius: 7, color: '#fff', weight: 3, fillColor: '#111', fillOpacity: 1, interactive: false}).addTo(g);
  }
  const ag = L.layerGroup().addTo(g); arrowGroups.set(t.id, ag);
  const kg = L.layerGroup().addTo(g); kmGroups.set(t.id, kg);
  for (const w of t.wpts || []) wpMarker({...w, type: 'generico', ro: true}).addTo(g);
  return g;
}
function showTrack(t, on) {
  let g = trkLayers.get(t.id);
  if (on) { if (!g) { g = trackLayer(t); trkLayers.set(t.id, g); } g.addTo(map); buildDeco(t); }
  else if (g) map.removeLayer(g);
  const v = new Set(S.visible); on ? v.add(t.id) : v.delete(t.id); S.visible = [...v]; saveS();
}
function fitTrack(t) {
  const b = L.latLngBounds([]);
  t.segs.forEach(s => s.forEach(p => b.extend([p[0], p[1]])));
  (t.wpts || []).forEach(w => b.extend([w.lat, w.lon]));
  if (b.isValid()) { setFollow(false); map.fitBounds(b, {padding: [40, 40], paddingTopLeft: [20, 130]}); }
}
async function loadTracks() {
  try { tracks = (await DB.all('tracks')).sort((a, b) => b.date - a.date); } catch (e) { tracks = []; }
  for (const t of tracks) if (S.visible.includes(t.id)) showTrack(t, true);
  const nt = tracks.find(t => t.id === S.navId);
  if (nt) startTrackNav(nt, S.navRev, true);
  renderTracks();
}
function renderTracks() {
  const el = $('#trkList');
  if (!tracks.length) { el.innerHTML = '<div class="empty">Nessuna traccia. Importa un GPX (da Wikiloc, Komoot, un amico…) oppure registra un giro.</div>'; return; }
  el.innerHTML = tracks.map(t => {
    const st = t.stats || {}, vis = S.visible.includes(t.id), nv = nav && nav.kind === 'track' && nav.id === t.id;
    return `<div class="item${nv ? ' navon' : ''}" data-id="${t.id}">
      <h3><span class="tag ${t.type === 'rec' ? 'reg' : 'gpx'}">${t.type === 'rec' ? 'REG' : 'GPX'}</span>${esc(t.name)}</h3>
      <div class="meta">${fmtD(st.len || 0)} · D+ ${nf(st.gain || 0)} m · D− ${nf(st.loss || 0)} m${st.maxE != null ? ' · max ' + nf(st.maxE) + ' m' : ''}${st.dur ? ' · ' + fmtT(st.dur) : ''} · ${fmtDate(t.date)}</div>
      <div class="row">
        <button class="btn sm${nv ? ' pri' : ''}" type="button" data-act="tnav">${nv ? 'In navigazione' : 'Naviga'}</button>
        <button class="btn sm" type="button" data-act="tvis">${vis ? 'Nascondi' : 'Mostra'}</button>
        <button class="btn sm" type="button" data-act="tfit">Inquadra</button>
        <button class="btn sm" type="button" data-act="texp">Esporta</button>
        <button class="btn sm" type="button" data-act="tdel">Elimina</button>
      </div></div>`;
  }).join('');
}
$('#gpxIn').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  let last = null, n = 0;
  for (const f of files) {
    try {
      const t = parseGPX(await f.text(), f.name);
      t.stats = stats(t.segs);
      t.id = await DB.put('tracks', t);
      tracks.unshift(t); showTrack(t, true); last = t; n++;
    } catch (err) { toast(f.name + ': ' + err.message, 4000); }
  }
  renderTracks();
  if (last) { fitTrack(last); toast(n === 1 ? 'Traccia importata: ' + last.name : n + ' tracce importate'); }
});

/* ================= navigazione ================= */
let nav = null, navLine = null, offAlert = false;
function prepTrack(t, rev) {
  let pts = [];
  t.segs.forEach(s => s.forEach(p => pts.push(p)));
  if (rev) pts = pts.slice().reverse();
  const cum = [0], cg = [0];
  let ref = null, g = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) cum.push(cum[i - 1] + dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
    const e = pts[i][2];
    if (e != null) { if (ref == null) ref = e; if (e - ref >= 3) { g += e - ref; ref = e; } else if (ref - e >= 3) ref = e; }
    if (i) cg.push(g);
  }
  return {pts, cum, cg, total: cum[cum.length - 1], gainTot: g};
}
function startTrackNav(t, rev = false, silent = false) {
  if (!t.segs.length) { toast('Questa traccia contiene solo punti'); return; }
  stopNav(true);
  nav = {kind: 'track', id: t.id, name: t.name, rev, along: null, ...prepTrack(t, rev)};
  S.navId = t.id; S.navRev = rev; saveS();
  showTrack(t, true); renderTracks();
  $('#navbar').classList.add('on');
  $('#navBtns').hidden = false;
  if (!silent) { fitTrack(t); closeSheets(); }
  updateNav();
}
function startWptNav(w) {
  stopNav(true);
  nav = {kind: 'wpt', id: w.id, name: w.name || 'Punto', lat: w.lat, lon: w.lon};
  $('#navbar').classList.add('on'); $('#navbar').classList.remove('exp');
  $('#navBtns').hidden = true;
  closeSheets(); updateNav();
}
function stopNav(quiet) {
  const wasTrack = nav && nav.kind === 'track' ? tracks.find(t => t.id === nav.id) : null;
  nav = null; offAlert = false;
  if (wasTrack) buildDeco(wasTrack);
  if (navLine) { map.removeLayer(navLine); navLine = null; }
  $('#navbar').classList.remove('on', 'exp', 'offtrack');
  S.navId = null; saveS();
  if (!quiet) renderTracks();
}
function nearest(lat, lon) {
  const P = nav.pts, n = P.length, kx = 111320 * Math.cos(rad(lat)), ky = 110574;
  const d2 = new Float64Array(Math.max(n - 1, 1)), tt = new Float64Array(Math.max(n - 1, 1));
  let bi = 0, bd = Infinity;
  for (let i = 0; i < n - 1; i++) {
    const ax = (P[i][1] - lon) * kx, ay = (P[i][0] - lat) * ky, dx = (P[i + 1][1] - P[i][1]) * kx, dy = (P[i + 1][0] - P[i][0]) * ky;
    const L2 = dx * dx + dy * dy, t = L2 ? clamp(-(ax * dx + ay * dy) / L2, 0, 1) : 0;
    const px = ax + t * dx, py = ay + t * dy;
    d2[i] = px * px + py * py; tt[i] = t;
    if (d2[i] < bd) { bd = d2[i]; bi = i; }
  }
  /* traccia che ripassa sugli stessi punti: preferisci il tratto più vicino al progresso precedente */
  if (nav.along != null) {
    const lim = (Math.sqrt(bd) + 25) ** 2; let best = Infinity;
    for (let i = 0; i < n - 1; i++) if (d2[i] <= lim) {
      const a = nav.cum[i] + tt[i] * (nav.cum[i + 1] - nav.cum[i]), df = Math.abs(a - nav.along);
      if (df < best) { best = df; bi = i; }
    }
  }
  const t = tt[bi], i = bi;
  return {i, off: Math.sqrt(d2[i]), along: nav.cum[i] + t * (nav.cum[i + 1] - nav.cum[i]),
    lat: P[i][0] + t * (P[i + 1][0] - P[i][0]), lon: P[i][1] + t * (P[i + 1][1] - P[i][1])};
}
function setArrow(b) { if (nav) nav.brg = b; $('#navArrow').style.transform = 'rotate(' + (b + mapBrg()) + 'deg)'; }
function updateNav() {
  if (!nav) return;
  const nb = $('#navbar');
  if (nav.kind === 'wpt') {
    if (!pos) { $('#navMain').textContent = nav.name; $('#navSub').textContent = 'In attesa del GPS…'; return; }
    const d = dist(pos.lat, pos.lon, nav.lat, nav.lon), b = bearing(pos.lat, pos.lon, nav.lat, nav.lon);
    setArrow(b);
    $('#navMain').textContent = fmtD(d) + ' · ' + Math.round(b) + '° ' + card(b);
    $('#navSub').textContent = nav.name + ' · in linea d\'aria';
    const ll = [[pos.lat, pos.lon], [nav.lat, nav.lon]];
    if (!navLine) navLine = L.polyline(ll, {color: '#c2187a', weight: 4, dashArray: '8 10', interactive: false}).addTo(map); else navLine.setLatLngs(ll);
    if (d < 25 && !nav.arrived) { nav.arrived = true; buzz([200, 100, 200]); toast('Arrivato: ' + nav.name); }
    return;
  }
  if (!pos) { $('#navMain').textContent = nav.name; $('#navSub').textContent = fmtD(nav.total) + ' · in attesa del GPS…'; drawProfile(); return; }
  const r = nearest(pos.lat, pos.lon);
  nav.along = r.along;
  const rem = Math.max(0, nav.total - r.along), gRem = Math.max(0, Math.round(nav.gainTot - nav.cg[r.i]));
  const th = Number(S.offTh) || 50, off = r.off > th;
  nb.classList.toggle('offtrack', off);
  if (off) {
    const b = bearing(pos.lat, pos.lon, r.lat, r.lon);
    setArrow(b);
    $('#navMain').textContent = 'Fuori traccia ' + fmtD(r.off);
    $('#navSub').textContent = 'Rientra a ' + Math.round(b) + '° ' + card(b) + ' · poi ' + fmtD(rem);
    const ll = [[pos.lat, pos.lon], [r.lat, r.lon]];
    if (!navLine) navLine = L.polyline(ll, {color: '#b3261e', weight: 4, dashArray: '6 8', interactive: false}).addTo(map); else navLine.setLatLngs(ll);
    if (!offAlert) { offAlert = true; buzz([400, 150, 400]); toast('Sei fuori traccia di ' + fmtD(r.off), 4000); }
  } else {
    if (r.off < th * .6) offAlert = false;
    if (navLine) { map.removeLayer(navLine); navLine = null; }
    let j = r.i + 1; while (j < nav.pts.length - 1 && nav.cum[j] < r.along + 40) j++;
    const b = bearing(r.lat, r.lon, nav.pts[j][0], nav.pts[j][1]);
    setArrow(b);
    $('#navMain').textContent = 'Mancano ' + fmtD(rem);
    $('#navSub').textContent = 'D+ restante ' + nf(gRem) + ' m · ' + Math.round(r.along / nav.total * 100) + '% · direzione ' + card(b);
    if (rem < 30 && !nav.arrived) { nav.arrived = true; buzz([200, 100, 200]); toast('Fine traccia raggiunta'); }
  }
  drawProfile();
}
let profT = 0;
function drawProfile() {
  if (!nav || nav.kind !== 'track' || !$('#navbar').classList.contains('exp')) return;
  const now = Date.now(); if (now - profT < 800) return; profT = now;
  const cv = $('#profCv'), W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
  const dpr = devicePixelRatio || 1; cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const P = nav.pts, C = nav.cum, T = nav.total || 1;
  let mn = Infinity, mx = -Infinity;
  for (const p of P) if (p[2] != null) { mn = Math.min(mn, p[2]); mx = Math.max(mx, p[2]); }
  g.font = '12px system-ui,sans-serif'; g.fillStyle = '#fff';
  if (!isFinite(mn)) { g.fillText('Questa traccia non contiene quote', 10, H / 2); return; }
  if (mx - mn < 50) { mn -= 25; mx += 25; }
  const l = 44, r = 8, t = 8, b = 18, w = W - l - r, h = H - t - b;
  const X = d => l + d / T * w, Y = e => t + (1 - (e - mn) / (mx - mn)) * h;
  const step = Math.max(1, Math.floor(P.length / w));
  g.beginPath(); g.moveTo(X(0), t + h);
  for (let i = 0; i < P.length; i += step) if (P[i][2] != null) g.lineTo(X(C[i]), Y(P[i][2]));
  g.lineTo(X(T), t + h); g.closePath();
  g.fillStyle = 'rgba(255,255,255,.28)'; g.fill();
  g.beginPath(); let st = false;
  for (let i = 0; i < P.length; i += step) if (P[i][2] != null) { st ? g.lineTo(X(C[i]), Y(P[i][2])) : g.moveTo(X(C[i]), Y(P[i][2])); st = true; }
  g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
  g.fillStyle = '#fff'; g.textAlign = 'right';
  g.fillText(nf(Math.round(mx)), l - 6, t + 10); g.fillText(nf(Math.round(mn)), l - 6, t + h);
  g.textAlign = 'left'; g.fillText('0', l, H - 4); g.textAlign = 'right'; g.fillText(fmtD(T), W - r, H - 4);
  if (nav.along != null) {
    const x = X(nav.along); let i = 0; while (i < P.length - 1 && C[i] < nav.along) i++;
    let k = i; while (k > 0 && P[k][2] == null) k--;
    g.strokeStyle = '#ffd60a'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, t); g.lineTo(x, t + h); g.stroke();
    if (P[k][2] != null) { g.fillStyle = '#ffd60a'; g.beginPath(); g.arc(x, Y(P[k][2]), 5, 0, 7); g.fill(); }
  }
}

/* ================= registrazione ================= */
let rec = null, recLine = null, recTick = null;
function recLatLngs() { return rec.segs.map(s => s.map(p => [p[0], p[1]])); }
function recStart(resume) {
  if (!resume) rec = {start: Date.now(), segs: [[]], dist: 0, gain: 0, loss: 0, maxE: null, minE: null, refE: null, moving: 0, paused: false, n: 0};
  recLine = L.polyline(recLatLngs(), {color: '#ff3b30', weight: 5, opacity: .95, interactive: false}).addTo(map);
  startGPS(); wake(); recUI();
  clearInterval(recTick); recTick = setInterval(recUI, 1000);
  if (!resume) { toast('Registrazione avviata'); buzz(80); persistRec(); }
}
function recAdd() {
  if (!rec || rec.paused || !pos || pos.acc > (Number(S.maxAcc) || 30)) return;
  const seg = rec.segs[rec.segs.length - 1], last = seg[seg.length - 1];
  const p = [+pos.lat.toFixed(6), +pos.lon.toFixed(6), pos.ele != null ? Math.round(pos.ele * 10) / 10 : null, pos.t];
  if (last) {
    const d = dist(last[0], last[1], p[0], p[1]);
    if (d < 4) return;
    rec.dist += d;
    const dt = p[3] - last[3];
    if (dt > 0 && dt < 120000 && d / (dt / 1000) > .6) rec.moving += dt;
  }
  if (p[2] != null) {
    if (rec.refE == null) rec.refE = p[2];
    const df = p[2] - rec.refE;
    if (df >= 4) { rec.gain += df; rec.refE = p[2]; } else if (df <= -4) { rec.loss -= df; rec.refE = p[2]; }
    rec.maxE = rec.maxE == null ? p[2] : Math.max(rec.maxE, p[2]); rec.minE = rec.minE == null ? p[2] : Math.min(rec.minE, p[2]);
  }
  seg.push(p);
  const lls = recLine.getLatLngs(), ring = lls[lls.length - 1];
  if (lls.length === rec.segs.length && Array.isArray(ring)) recLine.addLatLng([p[0], p[1]], ring);
  else recLine.setLatLngs(recLatLngs());
  if (++rec.n % 5 === 0) persistRec();
}
function persistRec() { if (rec) DB.put('kv', rec, 'rec').catch(() => {}); }
function recUI() {
  const on = !!rec;
  $('#bRec').classList.toggle('rec', on);
  $('#bRecL').textContent = on ? (rec.paused ? 'In pausa' : 'REC') : 'Registra';
  const rb = $('#recbar'); rb.classList.toggle('on', on); rb.classList.toggle('paused', on && rec.paused);
  if (!on) return;
  const el = Date.now() - rec.start;
  $('#rbL').textContent = rec.paused ? 'PAUSA' : 'REC';
  $('#rbR').textContent = fmtD(rec.dist) + ' · D+ ' + Math.round(rec.gain) + ' m · ' + fmtT(el);
  $('#rsDist').textContent = fmtD(rec.dist); $('#rsTime').textContent = fmtT(el); $('#rsMov').textContent = fmtT(rec.moving);
  $('#rsGain').textContent = nf(Math.round(rec.gain)); $('#rsLoss').textContent = nf(Math.round(rec.loss));
  $('#rsMax').textContent = rec.maxE == null ? '–' : nf(Math.round(rec.maxE));
  $('#bPause').textContent = rec.paused ? 'Riprendi' : 'Pausa';
  $('#recTitle').textContent = rec.paused ? 'Registrazione in pausa' : 'Registrazione in corso';
}
function recPause() {
  if (!rec) return;
  rec.paused = !rec.paused;
  if (!rec.paused) rec.segs.push([]);
  persistRec(); recUI(); rec.paused ? unwake() : wake();
}
function recEnd() {
  clearInterval(recTick); recTick = null;
  if (recLine) { map.removeLayer(recLine); recLine = null; }
  rec = null; DB.del('kv', 'rec').catch(() => {});
  $('#recSave').hidden = true; $('#recCtl').hidden = false;
  recUI(); unwake(); closeSheets();
}
async function recSave() {
  const segs = rec.segs.filter(s => s.length > 1);
  if (!segs.length) { toast('Traccia troppo corta: non salvata'); recEnd(); return; }
  const t = {name: $('#recName').value.trim() || 'Giro del ' + fmtDate(rec.start), type: 'rec', date: rec.start, segs, wpts: []};
  t.stats = stats(segs, 4);
  try { t.id = await DB.put('tracks', t); tracks.unshift(t); showTrack(t, true); renderTracks(); toast('Traccia salvata: ' + t.name); }
  catch (e) { toast('Errore nel salvataggio: esporta il GPX prima di chiudere', 5000); exportFile(t.name, toGPX(t.name, segs)); }
  recEnd();
}

/* ================= punti (waypoint) ================= */
const WT = {
  generico: {n: 'Punto', c: '#ff7a1a', g: '•'}, bivio: {n: 'Bivio', c: '#2f6fe0', g: 'Y'}, guado: {n: 'Guado', c: '#0891b2', g: '≈'},
  pericolo: {n: 'Pericolo', c: '#dc2626', g: '!'}, chiuso: {n: 'Divieto', c: '#7f1d1d', g: '⊘'}, rifugio: {n: 'Rifugio', c: '#92400e', g: '⌂'},
  panorama: {n: 'Panorama', c: '#16a34a', g: '▲'}, carburante: {n: 'Benzina', c: '#ca8a04', g: 'B'}, acqua: {n: 'Acqua', c: '#0284c7', g: 'A'},
  parcheggio: {n: 'Parcheggio', c: '#475569', g: 'P'}
};
let wpts = [], wSel = {type: 'generico', src: 'gps', ll: null};
const wpLayer = L.layerGroup().addTo(map);
function wpMarker(w) {
  const t = WT[w.type] || WT.generico;
  const m = L.marker([w.lat, w.lon], {icon: L.divIcon({className: 'wp', html: `<div class="pin" style="--c:${t.c}">${esc(t.g)}</div>${w.name ? `<div class="wpl">${esc(w.name)}</div>` : ''}`, iconSize: [30, 30], iconAnchor: [15, 15]})});
  m.on('click', () => openWpInfo(w));
  return m;
}
async function loadWpts() { try { wpts = await DB.all('wpts'); } catch (e) { wpts = []; } drawWpts(); }
function drawWpts() {
  wpLayer.clearLayers(); wpts.forEach(w => wpMarker(w).addTo(wpLayer)); renderWpts();
}
function renderWpts() {
  const el = $('#wList');
  if (!wpts.length) { el.innerHTML = '<div class="empty">Nessun punto. Suggerimento: tieni premuto sulla mappa per segnare un punto lì.</div>'; return; }
  el.innerHTML = wpts.slice().reverse().map(w => {
    const t = WT[w.type] || WT.generico, d = pos ? ' · a ' + fmtD(dist(pos.lat, pos.lon, w.lat, w.lon)) : '';
    return `<div class="item" data-wid="${w.id}"><h3><span class="tag" style="background:${t.c};color:#fff">${esc(t.n)}</span>${esc(w.name || 'Senza nome')}</h3>
      <div class="meta">${w.lat.toFixed(5)}, ${w.lon.toFixed(5)}${w.ele != null ? ' · ' + nf(Math.round(w.ele)) + ' m' : ''}${d}</div>
      <div class="row"><button class="btn sm" type="button" data-act="wnav">Naviga</button><button class="btn sm" type="button" data-act="wshow">Mostra</button><button class="btn sm" type="button" data-act="wdel">Elimina</button></div></div>`;
  }).join('');
}
function renderWForm() {
  const src = [['gps', 'Mia posizione'], ['center', 'Centro mappa (mirino)']];
  if (wSel.ll) src.push(['tap', 'Punto toccato']);
  $('#wSrc').innerHTML = src.map(([k, n]) => `<button type="button" class="chip${wSel.src === k ? ' sel' : ''}" data-act="wsrc" data-k="${k}">${n}</button>`).join('');
  $('#wSrcNote').textContent = wSel.src === 'gps' ? (pos ? 'Posizione attuale, precisione ±' + Math.round(pos.acc) + ' m' : 'In attesa del GPS…')
    : wSel.src === 'center' ? 'Sposta la mappa finché il mirino è sul punto.' : 'Coordinate: ' + wSel.ll.lat.toFixed(5) + ', ' + wSel.ll.lng.toFixed(5);
  $('#cross').classList.toggle('on', wSel.src === 'center' && $('#sh-wpt').classList.contains('open'));
  $('#wType').innerHTML = Object.entries(WT).map(([k, t]) => `<button type="button" class="chip${wSel.type === k ? ' sel' : ''}" data-act="wtype" data-k="${k}"><i style="--c:${t.c}">${esc(t.g)}</i>${t.n}</button>`).join('');
}
async function wSave() {
  let lat, lon, ele = null;
  if (wSel.src === 'gps') { if (!pos) { toast('Nessuna posizione GPS: usa il mirino o tieni premuto sulla mappa'); return; } lat = pos.lat; lon = pos.lon; ele = pos.ele; }
  else if (wSel.src === 'center') { const c = map.getCenter(); lat = c.lat; lon = c.lng; }
  else { lat = wSel.ll.lat; lon = wSel.ll.lng; }
  const w = {name: $('#wName').value.trim(), type: wSel.type, lat: +lat.toFixed(6), lon: +lon.toFixed(6), ele: ele == null ? null : Math.round(ele), date: Date.now()};
  try { w.id = await DB.put('wpts', w); wpts.push(w); drawWpts(); $('#wName').value = ''; wSel.ll = null; toast('Punto salvato'); buzz(60); closeSheets(); }
  catch (e) { toast('Errore nel salvataggio del punto'); }
}
function openWpInfo(w) {
  const t = WT[w.type] || WT.generico;
  $('#wiName').textContent = w.name || t.n;
  const d = pos ? fmtD(dist(pos.lat, pos.lon, w.lat, w.lon)) + ' · ' + Math.round(bearing(pos.lat, pos.lon, w.lat, w.lon)) + '° ' + card(bearing(pos.lat, pos.lon, w.lat, w.lon)) : 'distanza: serve il GPS';
  $('#wiBody').innerHTML = `<div class="meta">${esc(t.n)}${w.ele != null ? ' · quota ' + nf(Math.round(w.ele)) + ' m' : ''}</div>
    <div class="big" style="margin:6px 0">${w.lat.toFixed(5)}, ${w.lon.toFixed(5)}</div>
    <div class="meta">${dms(w.lat, 'N', 'S')} · ${dms(w.lon, 'E', 'O')}</div><div class="meta">${d}</div>
    <div class="g2" style="margin-top:12px"><button class="btn pri" type="button" data-act="winav">Naviga qui</button><button class="btn" type="button" data-act="wicopy">Copia coordinate</button></div>
    ${w.ro ? '<p class="note">Punto contenuto in una traccia GPX importata.</p>' : '<div class="row" style="margin-top:8px"><button class="btn sm" type="button" data-act="widel">Elimina punto</button></div>'}`;
  $('#wiBody').dataset.w = JSON.stringify({id: w.id, name: w.name, lat: w.lat, lon: w.lon, ro: !!w.ro});
  openSheet('wpi');
}
map.on('contextmenu', e => { wSel.ll = e.latlng; wSel.src = 'tap'; buzz(40); openSheet('wpt'); });

/* ================= download mappe offline ================= */
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = rad(clamp(lat, -85.05, 85.05)); return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
const MAXT = 12000;
function tileList(zMax) {
  const b = map.getBounds(), out = [], zMin = Math.max(6, Math.min(map.getZoom(), zMax) - 5);
  for (let z = zMin; z <= zMax; z++) {
    const n = 2 ** z, x0 = clamp(lon2x(b.getWest(), z), 0, n - 1), x1 = clamp(lon2x(b.getEast(), z), 0, n - 1), y0 = clamp(lat2y(b.getNorth(), z), 0, n - 1), y1 = clamp(lat2y(b.getSouth(), z), 0, n - 1);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) + out.length > MAXT * 4) return null;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push([z, x, y]);
  }
  return out;
}
function dlZ() { return Math.min(+$('#dlZ').value, LAYERS[S.layer].max); }
function renderDlEst() {
  const c = LAYERS[S.layer], est = $('#dlEst');
  if (!c.bulk) { est.textContent = 'La mappa «' + c.name + '» non permette il download massivo: passa a Topografica o Satellite per scaricare. Le zone che visiti restano comunque in memoria.'; $('#bDl').disabled = true; return; }
  const l = tileList(dlZ());
  if (!l || l.length > MAXT) { est.textContent = 'Area troppo grande per questo dettaglio' + (l ? ' (' + nf(l.length) + ' tessere, max ' + nf(MAXT) + ')' : '') + ': ingrandisci la mappa o scegli un dettaglio minore.'; $('#bDl').disabled = true; return; }
  est.textContent = '«' + c.name + '»: ' + nf(l.length) + ' tessere, circa ' + nf(Math.max(1, Math.round(l.length * c.kb / 1024))) + ' MB (quelle già salvate vengono saltate).' + (c.key ? ' Consuma crediti del tuo account Mapy.com (250.000 gratis al mese).' : '');
  $('#bDl').disabled = !!dl;
}
let dl = null;
async function runDl() {
  const lid = S.layer, c = LAYERS[lid], list = tileList(dlZ());
  if (!c.bulk || !list || list.length > MAXT) return;
  if (!navigator.onLine) { toast('Serve la connessione per scaricare'); return; }
  dl = {total: list.length, done: 0, fail: 0, skip: 0, stop: false};
  $('#dlBox').hidden = false; $('#bDl').disabled = true; $('#bDlStop').disabled = false; wake();
  let idx = 0;
  const worker = async () => {
    while (!dl.stop && idx < list.length) {
      const [z, x, y] = list[idx++], key = lid + '/' + z + '/' + x + '/' + y;
      try {
        if (await DB.key('tiles', key) !== undefined) dl.skip++;
        else {
          const r = await fetch(tileUrl(c, z, x, y), {mode: 'cors', credentials: 'omit'});
          if (!r.ok) throw new Error(r.status);
          await DB.put('tiles', await r.blob(), key);
        }
      } catch (e) { dl.fail++; }
      dl.done++;
      if (dl.done % 8 === 0 || dl.done === dl.total) dlUI();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const s = dl; dlUI(); dl = null;
  $('#bDlStop').disabled = true; renderDlEst(); cacheInfo(); unwake();
  toast(s.stop ? 'Download interrotto' : s.fail ? 'Scaricato, ' + s.fail + ' tessere non disponibili' : 'Zona disponibile offline', 4000);
}
function dlUI() {
  if (!dl) return;
  $('#dlBar').style.width = (dl.done / dl.total * 100).toFixed(1) + '%';
  $('#dlTxt').textContent = nf(dl.done) + ' / ' + nf(dl.total) + (dl.skip ? ' · già presenti ' + nf(dl.skip) : '') + (dl.fail ? ' · errori ' + nf(dl.fail) : '');
}
async function cacheInfo() {
  let txt = '';
  try { txt = nf(await DB.count('tiles')) + ' tessere di mappa salvate'; } catch (e) {}
  try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); txt += ' · spazio usato ' + nf(e.usage / 1048576, 0) + ' MB di ' + nf(e.quota / 1048576 / 1024, 1) + ' GB disponibili'; } } catch (e) {}
  $('#cacheInfo').textContent = txt;
}
function renderLayers() {
  $('#layList').innerHTML = Object.entries(LAYERS).map(([k, c]) => `<button type="button" class="lay${S.layer === k ? ' sel' : ''}" data-act="layer" data-k="${k}"><span class="sq" style="--c:${c.c}"></span><span><b>${c.name}</b><small>${c.key && !S.mapyKey ? 'Serve la chiave Mapy.com: inseriscila in Posizione → Impostazioni' : c.sub + (c.bulk ? ' · scaricabile offline' : '')}</small></span></button>`).join('');
}

/* ================= posizione / condivisione ================= */
function renderPos() {
  if (!pos) return;
  $('#mCoord').textContent = pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5);
  $('#mDms').textContent = dms(pos.lat, 'N', 'S') + ' · ' + dms(pos.lon, 'E', 'O');
  $('#mInfo').textContent = 'Precisione ±' + Math.round(pos.acc) + ' m' + (pos.ele != null ? ' · quota ' + nf(Math.round(pos.ele)) + ' m' : '') + ' · aggiornata alle ' + new Date(pos.t).toLocaleTimeString('it-IT');
}
async function copyTxt(t) {
  try { await navigator.clipboard.writeText(t); toast('Copiato: ' + t); } catch (e) { toast(t, 6000); }
}
async function sharePos() {
  if (!pos) { toast('Nessuna posizione GPS'); return; }
  const c = pos.lat.toFixed(5) + ',' + pos.lon.toFixed(5);
  const txt = 'La mia posizione: ' + c + (pos.ele != null ? ' (quota ' + Math.round(pos.ele) + ' m)' : '') + '\nhttps://www.google.com/maps?q=' + c;
  if (navigator.share) { try { await navigator.share({text: txt}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copyTxt(txt);
}

/* ================= pannelli ================= */
let openId = null;
function openSheet(id) {
  closeSheets(true);
  const el = $('#sh-' + id); if (!el) return;
  el.classList.add('open'); el.scrollTop = 0; openId = id;
  document.querySelectorAll('#bar [data-sheet]').forEach(b => b.classList.toggle('active', b.dataset.sheet === id));
  if (id === 'trk') renderTracks();
  if (id === 'wpt') { if (wSel.src === 'tap' && !wSel.ll) wSel.src = 'gps'; renderWForm(); renderWpts(); }
  if (id === 'map') { renderLayers(); renderDlEst(); cacheInfo(); }
  if (id === 'more') { const mk = $('#sMapy'); if (mk) mk.value = S.mapyKey || ''; renderPos(); $('#sWake').checked = S.wake; $('#sAuto').checked = S.autoCache; $('#sOff').value = S.offTh; $('#sAcc').value = S.maxAcc; $('#sEle').value = S.eleOff; }
  if (id === 'rec') recUI();
}
function closeSheets(keep) {
  document.querySelectorAll('.sheet.open').forEach(s => s.classList.remove('open'));
  document.querySelectorAll('#bar button').forEach(b => b.classList.remove('active'));
  $('#cross').classList.remove('on');
  if (!keep) openId = null;
}

/* ================= azioni ================= */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, it = b.closest('[data-id]'), wi = b.closest('[data-wid]');
  const trk = it ? tracks.find(t => t.id === +it.dataset.id) : null;
  const wp = wi ? wpts.find(w => w.id === +wi.dataset.wid) : null;
  switch (a) {
    case 'open':
      if (openId === b.dataset.sheet && b.closest('#bar')) { closeSheets(); break; }
      if (b.dataset.sheet === 'wpt') { wSel.ll = null; wSel.src = pos ? 'gps' : 'center'; }
      openSheet(b.dataset.sheet); break;
    case 'close': closeSheets(); break;
    case 'orient': setOrient(S.orient === 'heading' ? 'north' : 'heading'); toast(S.orient === 'heading' ? 'Mappa nella direzione di marcia' : 'Mappa con il Nord in alto'); break;
    case 'zin': map.zoomIn(); break;
    case 'zout': map.zoomOut(); break;
    case 'follow': setFollow(!follow || !pos ? true : false); break;
    case 'rec':
      if (!rec) { recStart(false); }
      else openSheet('rec');
      break;
    case 'recpause': recPause(); break;
    case 'recstop': $('#recCtl').hidden = true; $('#recSave').hidden = false; $('#recName').value = 'Giro del ' + fmtDate(rec.start); break;
    case 'recsave': recSave(); break;
    case 'recdiscard': if (confirmTap(b, 'Tocca ancora: scarta')) { recEnd(); toast('Registrazione scartata'); } break;
    case 'tnav': if (trk) { if (nav && nav.kind === 'track' && nav.id === trk.id) { stopNav(); } else startTrackNav(trk); } break;
    case 'tvis': if (trk) { showTrack(trk, !S.visible.includes(trk.id)); renderTracks(); } break;
    case 'tfit': if (trk) { showTrack(trk, true); fitTrack(trk); closeSheets(); renderTracks(); } break;
    case 'texp': if (trk) exportFile(trk.name, toGPX(trk.name, trk.segs, trk.wpts)); break;
    case 'tdel':
      if (trk && confirmTap(b, 'Conferma')) {
        if (nav && nav.id === trk.id && nav.kind === 'track') stopNav(true);
        showTrack(trk, false); trkLayers.delete(trk.id); arrowGroups.delete(trk.id); kmGroups.delete(trk.id);
        await DB.del('tracks', trk.id).catch(() => {}); tracks = tracks.filter(t => t !== trk); renderTracks();
      }
      break;
    case 'navstop': stopNav(); break;
    case 'navexp': if (nav && nav.kind === 'track') { $('#navbar').classList.toggle('exp'); profT = 0; drawProfile(); } break;
    case 'navrev': if (nav && nav.kind === 'track') { const t = tracks.find(x => x.id === nav.id); if (t) { const ex = $('#navbar').classList.contains('exp'); startTrackNav(t, !nav.rev, true); if (ex) $('#navbar').classList.add('exp'); profT = 0; updateNav(); toast('Senso di marcia invertito'); } } break;
    case 'navfit': if (nav) { const t = tracks.find(x => x.id === nav.id); if (t) fitTrack(t); } break;
    case 'wsrc': wSel.src = b.dataset.k; renderWForm(); break;
    case 'wtype': wSel.type = b.dataset.k; renderWForm(); break;
    case 'wsave': wSave(); break;
    case 'wnav': if (wp) startWptNav(wp); break;
    case 'wshow': if (wp) { setFollow(false); map.setView([wp.lat, wp.lon], Math.max(map.getZoom(), 15)); closeSheets(); } break;
    case 'wdel': if (wp && confirmTap(b, 'Conferma')) { await DB.del('wpts', wp.id).catch(() => {}); wpts = wpts.filter(w => w !== wp); drawWpts(); } break;
    case 'wexport': if (wpts.length) exportFile('Punti MotoAlp', toGPX('Punti MotoAlp', [], wpts.map(w => ({...w, type: (WT[w.type] || WT.generico).n})))); else toast('Nessun punto da esportare'); break;
    case 'winav': { const w = JSON.parse($('#wiBody').dataset.w); startWptNav(w); break; }
    case 'wicopy': { const w = JSON.parse($('#wiBody').dataset.w); copyTxt(w.lat.toFixed(5) + ', ' + w.lon.toFixed(5)); break; }
    case 'widel': { const w = JSON.parse($('#wiBody').dataset.w); if (!w.ro && confirmTap(b, 'Conferma')) { await DB.del('wpts', w.id).catch(() => {}); wpts = wpts.filter(x => x.id !== w.id); drawWpts(); closeSheets(); } break; }
    case 'layer': setLayer(b.dataset.k); break;
    case 'dl': runDl(); break;
    case 'dlstop': if (dl) dl.stop = true; break;
    case 'clearcache': if (confirmTap(b, 'Tocca ancora: elimina tutte le mappe offline')) { await DB.clear('tiles').catch(() => {}); cacheInfo(); renderDlEst(); toast('Mappe offline eliminate'); } break;
    case 'copypos': if (pos) copyTxt(pos.lat.toFixed(5) + ', ' + pos.lon.toFixed(5)); else toast('Nessuna posizione GPS'); break;
    case 'sharepos': sharePos(); break;
  }
});
$('#dlZ').addEventListener('change', renderDlEst);
$('#ovHike').addEventListener('change', e => setHike(e.target.checked));
$('#sWake').addEventListener('change', e => { S.wake = e.target.checked; saveS(); S.wake ? wake() : unwake(); });
/* se il telefono ha una pagina vecchia senza il campo chiave, lo aggiunge qui */
if (!$('#sMapy')) {
  const h = [...document.querySelectorAll('#sh-more h4')].find(x => /Impostazioni/.test(x.textContent));
  const html = '<label class="f">Chiave Mapy.com (per la mappa Turistica Mapy.com)<input id="sMapy" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Incolla qui la chiave API"></label><p class="note">La chiave resta solo su questo telefono, non va su GitHub. La crei gratis su developer.mapy.com.</p>';
  if (h) h.insertAdjacentHTML('afterend', html); else { const sh = $('#sh-more'); if (sh) sh.insertAdjacentHTML('beforeend', html); }
}
{ const mk = $('#sMapy'); if (mk) { mk.addEventListener('change', e => setMapyKey(e.target.value)); mk.addEventListener('paste', () => setTimeout(() => setMapyKey(mk.value), 50)); } }
$('#sAuto').addEventListener('change', e => { S.autoCache = e.target.checked; saveS(); });
const numSet = (id, k, lo, hi) => $(id).addEventListener('change', e => { const v = Number(e.target.value); if (isFinite(v)) { S[k] = clamp(v, lo, hi); e.target.value = S[k]; saveS(); updateNav(); } });
numSet('#sOff', 'offTh', 15, 500); numSet('#sAcc', 'maxAcc', 5, 200); numSet('#sEle', 'eleOff', -200, 200);
addEventListener('resize', () => { profT = 0; drawProfile(); });

/* ================= avvio ================= */
setLayer(S.layer, true);
kmZoom();
setOrient(S.orient);
$('#ovHike').checked = S.hike; if (S.hike) setHike(true);
startGPS();
loadWpts();
loadTracks();
DB.get('kv', 'rec').then(r => {
  if (r && r.segs) { rec = r; if (!rec.paused) rec.segs.push([]); recStart(true); toast('Registrazione ripresa dopo la chiusura dell\'app', 4000); }
}).catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadSW = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    /* è arrivata una versione nuova: ricarica una volta (non durante una registrazione) */
    if (!hadSW || reloaded || rec) return; reloaded = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(r => r.update()).catch(() => {});
}
{ const sh = $('#sh-more'); if (sh) sh.insertAdjacentHTML('beforeend', '<p class="note">Versione app: ' + VERSION + '</p>'); }
window.__motoalp = {map, get pos() { return pos; }, get nav() { return nav; }, get rec() { return rec; }};
}
