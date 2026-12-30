// Keeps a copy of the page, so Flick opens and offers "Wake PC" while the PC is off. API answers are never stored.
const CACHE = 'flick-1', LIVE = ['/', '/i18n.mjs'], SHELL = [...LIVE, '/icons/tab.png', '/icons/flick.png', '/fonts/golos-cyrillic.woff2', '/fonts/golos-latin.woff2', '/fonts/unbounded-cyrillic.woff2', '/fonts/unbounded-latin.woff2'];
const FILES = /^\/(games|fonts)\/|^\/icons\/[a-z]+\.png$/; // not the pictures of programs: those can be replaced
let silent = 0; // when the PC last did not answer
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
const keep = async (key, r) => { if (r.ok) await (await caches.open(CACHE)).put(key, r.clone()); return r; };
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // A sleeping PC does not refuse the connection, it just never answers: give it 3 seconds, once for the page and its texts together.
  if (LIVE.includes(u.pathname)) e.respondWith((u.pathname !== '/' && Date.now() - silent < 10000 ? Promise.reject() : fetch(u.pathname, { signal: AbortSignal.timeout(3000) }).then((r) => keep(u.pathname, r))).catch(async () => { if (u.pathname === '/') silent = Date.now(); return (await caches.match(u.pathname)) || Response.error(); }));
  else if (FILES.test(u.pathname)) e.respondWith(caches.match(u.pathname).then((hit) => hit || fetch(e.request).then((r) => keep(u.pathname, r))));
});
self.addEventListener('push', (e) => { const m = e.data?.json() ?? { title: 'Flick', text: '' }; e.waitUntil(self.registration.showNotification(m.title, { body: m.text, icon: '/icons/flick.png', tag: m.title })); });
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((w) => (w[0] ? w[0].focus() : self.clients.openWindow('/')))); });
