const CACHE = 'ysc-v240';
const APP_SHELL = ['/'];

// API paths that should never be served from cache. NOTE: every API resource must
// be listed here — a missing one (e.g. lifegroups) falls through to the cache-first
// asset path and can get the SPA HTML cached under its URL, breaking JSON parsing.
const API_RE = /^\/(auth|students|leaders|prayers|notices|id-checks|bus|intake|connections|overview|trends|lifegroups|at-risk|import|settings|admin|accounts|audits|health|batch|setup|link|sync|manifest\.json)(\/|$|\?)/;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Network-only for API routes (never stale data)
  if (API_RE.test(url.pathname)) return;

  // Item 12: the saved shell at once, the network copy refreshes behind it for the next open (no wait on weak venue 4G).
  // A release has a new CACHE: its worker takes over and the page reloads itself once, when idle (index.html _swOnUpdate).
  // Nothing saved yet = the network, as before. The shell holds no personal data.
  if (url.pathname === '/' || url.pathname === '/index.html') {
    const cached = () => caches.match('/', { ignoreSearch: true }); // the one copy is stored under '/': /index.html and /?nav=notices (F-52) get it too
    const net = fetch(request).then((res) => {
      if (res.ok) {
        const clone = res.clone();
        return caches.open(CACHE).then((c) => c.put('/', clone)).then(() => res, () => res); // one copy, whatever the query
      }
      return res;
    });
    const landed = net.catch(() => {}); // offline behind a saved copy is not an error
    if (e.waitUntil) e.waitUntil(landed); // the network copy still reaches the cache
    e.respondWith(cached().then((c) => c || net));
    return;
  }

  // Cache-first for all other assets (fonts, icons, etc.)
  e.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then((c) => c.put(request, clone));
        }
        return res;
      });
    })
  );
});

// ─── Notice alerts (web push, ported from MyYouthCamp) ───────────────────────────
// userVisibleOnly is mandatory, so every push MUST show a notification. Payload { title, body, tag, screen, ...params }
// (notice: tag 'notice', screen 'notices'; birthdays: tag 'bday', screen 'student', ids). It may show on a locked screen.
// Each type has its own tag so one never replaces another; an old payload with no tag/screen is a notice.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = {}; }
  const { title, body, tag, screen, ...params } = d || {};
  e.waitUntil(self.registration.showNotification(title || 'New notice', {
    body: body || 'Open the app for details.',
    icon: '/icons/icon-192.png',
    tag: tag || 'notice',
    renotify: true, // a second alert replacing the first must still alert (Android is silent otherwise)
    data: { screen: screen || 'notices', ...params },
  }));
});

// Tell an open window where to go (the SPA's _navRoute), or cold-start with /?nav=<screen>&<params>.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { screen = 'notices', ...params } = e.notification.data || {};
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      for (const c of cs) {
        if ('focus' in c) { c.postMessage({ type: 'push-nav', screen, ...params }); return c.focus(); }
      }
      return self.clients.openWindow('/?' + new URLSearchParams({ nav: screen, ...params }));
    })
  );
});
