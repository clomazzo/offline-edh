// Service worker: salva tutta l'app in cache alla prima apertura,
// poi la serve dalla cache (funziona senza internet).
const VERSION = "707eeeb944";
const CACHE = "offline-edh-" + VERSION;
const ASSETS = ["./","./index.html","./manifest.webmanifest","./apple-touch-icon.png","./icon-192.png","./icon-512.png","./icon-maskable-512.png"];

self.addEventListener("install", (e) => {
  // cache: "reload" -> scarica sempre dalla rete, ignorando la cache HTTP del browser
  // (altrimenti una versione nuova del SW potrebbe salvare file vecchi)
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("offline-edh-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache-first; se online e la risorsa non è in cache, la scarica.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) => hit || fetch(req).catch(() => (req.mode === "navigate" ? caches.match("./index.html") : Response.error()))
    )
  );
});
