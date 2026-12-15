// Service worker : appli hors ligne + cache des tuiles de carte.
const SHELL = 'shell-v20';
const TILES = 'tiles-v1';
const FILES = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/worker.js', 'js/store.js',
  'js/core/geo.js', 'js/core/homography.js', 'js/core/osm.js', 'js/core/costs.js',
  'js/core/raster.js', 'js/core/route.js', 'js/core/optimizer.js', 'js/core/gpx.js', 'js/core/elev.js', 'js/core/forbid.js', 'js/core/controls.js', 'js/core/autofit.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/marker-icon.png',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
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
  if (url.origin === self.location.origin) {
    // appli : réseau d'abord (mises à jour), cache si hors ligne
    e.respondWith(fetch(e.request, { cache: 'no-store' }).then((r) => {
      if (r.ok) { const cl = r.clone(); caches.open(SHELL).then((c) => c.put(e.request, cl)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
