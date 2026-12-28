// Garde l'appli sur le téléphone pour l'ouvrir sans réseau. En ligne, la version à jour passe d'abord.
const N = "maison-1", F = ["./", "index.html", "taches.js", "appli.js", "police.woff2", "manifest.webmanifest", "icone-192.png", "icone-512.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(N).then(c => c.addAll(F)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith("maison-") && n !== N).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const r = e.request; if (r.method !== "GET" || !r.url.startsWith(self.registration.scope)) return;
  e.respondWith(fetch(r).then(x => { if (x.ok) { const y = x.clone(); caches.open(N).then(c => c.put(r, y)); } return x; }).catch(() => caches.match(r, { ignoreSearch: true })));
});
