// Service worker: permette di installare l'app, di aprirla senza rete e di avviarla veloce.
const CACHE = "scadenze-mxb89tyx";
// il segnaposto qui sotto viene sostituito da build.mjs con i pezzi di codice necessari all'avvio
const BASE = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "chunks/data-firebase-GLNDNQVK.js", "chunks/chunk-IHRIUEAN.js"];
const ATTESA_RETE_MS = 2500;

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(BASE.filter((x) => x !== "__PRECACHE__")))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((k) => Promise.all(k.filter((x) => x !== CACHE).map((x) => caches.delete(x))))
      .then(() => self.clients.claim())
  );
});

function salva(req, r) {
  if (r && r.ok) {
    const copia = r.clone();
    caches.open(CACHE).then((c) => c.put(req, copia));
  }
  return r;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;

  // I file in chunks/ e le icone hanno un nome che cambia a ogni versione:
  // se ce li abbiamo già sono sicuramente giusti, niente rete.
  if (url.pathname.includes("/chunks/") || url.pathname.includes("/icons/")) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((r) => salva(e.request, r))));
    return;
  }

  // Pagina, app.js e stile: prima la rete (così gli aggiornamenti arrivano subito),
  // ma se la rete del negozio è lenta dopo 2,5 secondi usa la copia salvata.
  e.respondWith(
    new Promise((ok) => {
      let finito = false;
      const usaCache = () =>
        caches.match(e.request).then((r) => {
          if (r && !finito) { finito = true; ok(r); }
          return r;
        });
      const timer = setTimeout(usaCache, ATTESA_RETE_MS);
      fetch(e.request)
        .then((r) => {
          clearTimeout(timer);
          salva(e.request, r);
          if (!finito) { finito = true; ok(r); }
        })
        .catch(() => {
          clearTimeout(timer);
          usaCache().then((r) => {
            if (!r && !finito) {
              finito = true;
              const pagina = e.request.mode === "navigate" ? caches.match("index.html") : Promise.resolve(null);
              pagina.then((i) => ok(i || Response.error()));
            }
          });
        });
    })
  );
});
