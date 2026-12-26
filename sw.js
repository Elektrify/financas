// Guarda os arquivos do app no celular para funcionar sem internet.
// Ao mudar qualquer arquivo, aumente o número da versão abaixo.
const CACHE = 'financas-v71';
const ARQUIVOS = [
  './',
  './index.html',
  './style.css',
  './tema.js',
  './som.js',
  './planilha.js',
  './app.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './img/eco/fundo.jpg',
  './img/aero/fundo.jpg',
  './img/eco/gota-1.png',
  './img/eco/gota-2.png',
  './img/eco/gota-3.png',
  './img/eco/gota-4.png',
  './img/dark-aero/onda.webp',
  './img/aero/bolhas-1.webp',
  './img/aero/bolhas-2.webp',
  './img/aero/bolhas-3.webp',
  './img/aurora/fundo.jpg',
  './img/aurora/luzes.webp',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS.map((a) => new Request(a, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('financas-') && k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request))
  );
});
