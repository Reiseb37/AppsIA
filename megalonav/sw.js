// Service worker : appli hors ligne + cache des tuiles de carte.
const SHELL = 'shell-v45';
const TILES = 'tiles-v1';
const OCR = 'ocr-v1'; // lecteur de texte (≈ 8 Mo), gardé d'une version à l'autre
const FILES = [
  './', 'index.html', 'css/app.css', 'css/ui.css', 'manifest.webmanifest',
  'js/app.js', 'js/worker.js', 'js/store.js',
  'js/core/geo.js', 'js/core/homography.js', 'js/core/osm.js', 'js/core/costs.js',
  'js/core/raster.js', 'js/core/route.js', 'js/core/optimizer.js', 'js/core/gpx.js', 'js/core/elev.js', 'js/core/forbid.js', 'js/core/controls.js', 'js/core/autofit.js', 'js/core/paths.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/marker-icon.png',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== TILES && k !== OCR).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const isTile = url.host === 'data.geopf.fr' || url.host.endsWith('tile.openstreetmap.org') || url.pathname.startsWith('/elevation-tiles-prod/');
  if (isTile) {
    // tuiles : cache d'abord
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(e.request.url);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request.url, r.clone());
      return r;
    }));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.includes('/vendor/tesseract/')) {
    e.respondWith(caches.open(OCR).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  if (url.origin === self.location.origin) {
    // version.json : toujours le réseau (détection de mise à jour), sinon rien
    if (url.pathname.endsWith('version.json')) { e.respondWith(fetch(e.request, { cache: 'no-store' }).catch(() => new Response('{}', { headers: { 'content-type': 'application/json' } }))); return; }
    // appli : la copie locale tout de suite (démarrage instantané même avec un réseau faible),
    // le réseau en arrière-plan pour la prochaine ouverture ; réseau seulement si rien en cache (délai max 4 s)
    e.respondWith(caches.open(SHELL).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request, { cache: 'no-store' }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
    }));
  }
});

// toucher une notification (téléphone ou montre) ramène l'appli au premier plan
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => (cs.length ? cs[0].focus() : self.clients.openWindow('./'))));
});
