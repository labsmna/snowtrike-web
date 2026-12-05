// Service worker de Snowtrike (copiat del de Fundicat i adaptat).
// · Fa que el panell es pugui instal·lar com a app i rebi els avisos de comandes noves.
// · La web s'obre ràpid i, sense connexió, mostra l'última versió descarregada.
// · El panell, la base de dades i les funcions no es desen mai a la memòria cau.
// Rutes relatives: funciona igual a l'arrel d'un domini que dins d'una carpeta (GitHub Pages).
// PUJA EL NÚMERO DE CACHE A CADA CANVI DE CODI, o els mòbils continuaran amb la versió vella.
const CACHE = 'snowtrike-v12';
const SCOPE = new URL(self.registration.scope);
const at = (p) => new URL(p, SCOPE).href;
const SHELL = ['./', 'index.html', 'style.css', 'i18n.js', 'common.js', 'main.js', 'marca/favicon.svg', 'marca/icon-192.png'].map(at);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const rel = (url) => url.href.slice(SCOPE.href.length);
// El panell i l'API (comptes, comandes) mai a la memòria cau.
const isPrivate = (url) => /^(admin|api\/|js\/admin|css\/admin)/.test(rel(url));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Només fitxers d'aquesta web (Supabase, Stripe i les fonts van directes a la xarxa).
  if (req.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(SCOPE.href) || isPrivate(url)) return;
  if (req.mode === 'navigate') {
    // Pàgines: primer la xarxa (sempre la versió nova); sense connexió, la còpia.
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match(at('index.html')))));
    return;
  }
  if (/\.mp4$/.test(url.pathname)) return; // els vídeos, sempre de la xarxa
  // Fitxers i imatges: la còpia a l'instant i s'actualitza de fons.
  e.respondWith(caches.match(req).then((hit) => {
    const fresh = fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => hit);
    return hit || fresh;
  }));
});

// ---------- Avisos al mòbil (panell d'administració) ----------
// La funció envia adreces com "/admin.html#/comandes/ST-2026-0001": es resolen dins de la carpeta de la web.
const target = (u) => at(String(u || 'admin.html#/comandes').replace(/^\//, ''));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Snowtrike', {
    body: d.body || 'Hi ha novetats a la botiga.',
    icon: at('marca/admin-192.png'),
    badge: at('marca/icon-192.png'),
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: target(d.url) },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || target();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = wins.find((w) => new URL(w.url).pathname.endsWith('/admin.html'));
    if (open) { open.postMessage({ type: 'obre', url }); return open.focus(); } // el panell ja obert canvia de pantalla
    return self.clients.openWindow(url);
  })());
});
