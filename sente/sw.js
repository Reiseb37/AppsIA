// Garde l'appli et les cartes téléchargées sur le téléphone, pour marcher sans réseau.
const APPLI = "sente-appli-2", TUILES = "sente-tuiles";
const FICHIERS = ["./", "index.html", "manifest.webmanifest", "icone-192.png", "icone-512.png", "lib/maplibre-gl.js", "lib/maplibre-gl.css", "lib/barlow-500.woff2", "lib/barlow-700.woff2"];
self.addEventListener("install", e => e.waitUntil(caches.open(APPLI).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith("sente-appli") && n !== APPLI).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const r = e.request; if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.hostname === "data.geopf.fr" && u.pathname === "/wmts")
    return e.respondWith(caches.open(TUILES).then(c => c.match(r.url)).then(m => m || fetch(r)));
  if (u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return;
  // La page : version en ligne d'abord, version gardée si pas de réseau. Le reste : version gardée d'abord.
  if (r.mode === "navigate") return e.respondWith(fetch(r).then(x => { if (x.ok) { const y = x.clone(); caches.open(APPLI).then(c => c.put("index.html", y)); } return x; }).catch(() => caches.match("index.html")));
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(m => m || fetch(r)));
});
