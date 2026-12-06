// Service worker de la app instalable.
// Estrategia "red primero": siempre se pide la versión más nueva al servidor
// y solo si no hay conexión se usa la copia guardada de las páginas, estilos
// y scripts. Los datos (/api) y Socket.io NUNCA se guardan en caché, para no
// mostrar saldos viejos.
const CACHE = 'finanzas-v1';
const ARCHIVOS_BASE = [
  '/login.html',
  '/dashboard.html',
  '/css/styles.css',
  '/css/dashboard.css',
  '/js/api.js',
  '/js/login.js',
  '/js/dashboard.js',
  '/js/pwa.js',
  '/favicon.svg',
  '/icons/icon-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS_BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

  event.respondWith(
    fetch(request)
      .then((resp) => {
        if (resp.ok) {
          const copia = resp.clone();
          caches.open(CACHE).then((c) => c.put(request, copia));
        }
        return resp;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
