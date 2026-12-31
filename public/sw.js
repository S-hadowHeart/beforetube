// BeforeTube service worker — keeps the app shell available offline and makes
// the web app installable. API calls are never cached, and YouTube iframes or
// thumbnails stay untouched because they are cross-origin.

const VERSION = '2.0.3';
const CACHE = `beforetube-shell-v${VERSION}`;
const SHELL = [
  '/',
  '/about',
  '/android',
  '/privacy',
  '/manifest.webmanifest',
  '/css/base.css',
  '/css/pages.css',
  '/css/v2.css',
  '/css/site.css',
  '/js/android-update.js',
  '/js/app.js',
  '/js/channel.js',
  '/js/icons.js',
  '/js/player.js',
  '/js/site.js',
  '/js/templates.js',
  '/js/ui.js',
  '/js/utils.js',
  '/js/watch.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
  '/favicon.svg',
  '/favicon.ico',
  '/og-image.png',
  '/media/screenshot-home.png',
  '/media/screenshot-watch.png',
  '/media/screenshot-channel.png',
  '/media/screenshot-library.png',
  '/media/screenshot-android.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.allSettled(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('beforetube-shell-') && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

function isCacheablePath(pathname) {
  return /\.(css|js|mjs|svg|png|jpe?g|webp|ico|woff2?)$/i.test(pathname);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/download/')) return;

  // Navigations: fresh page when online, cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            const cache = await caches.open(CACHE);
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        } catch {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match(request, { ignoreSearch: true })) ||
            (await cache.match(url.pathname === '/' ? '/' : url.pathname)) ||
            (await cache.match('/')) ||
            new Response('BeforeTube is offline and this page is not cached yet.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }
      })(),
    );
    return;
  }

  // Static assets: serve cached immediately, refresh quietly in the background.
  if (isCacheablePath(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(request, { ignoreSearch: true });
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) cache.put(request, response.clone()).catch(() => {});
            return response;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(network.then(() => undefined));
          return cached;
        }
        const fresh = await network;
        return (
          fresh ||
          new Response('Offline', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        );
      })(),
    );
  }
});
