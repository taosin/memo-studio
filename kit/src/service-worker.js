import { build, files, version } from '$service-worker';

const CACHE_PREFIX = 'memo-studio-static-';
const CACHE_NAME = `${CACHE_PREFIX}${version}`;

function privatePath(pathname) {
  return ['/api', '/uploads', '/health'].some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

const assets = new Set([...build, ...files].filter((path) => !privatePath(path)));

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // The shell and its exact build dependencies stay in the same cache version.
      await cache.addAll(['/', ...assets]);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return; }
  if (privatePath(pathname)) return;
  const navigation = req.mode === 'navigate';
  if (!navigation && !assets.has(url.pathname)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Hashed bundles are immutable; HTML must revalidate so deployments appear.
      if (!navigation && url.pathname.includes('/_app/immutable/')) {
        const cached = await cache.match(req);
        if (cached) return cached;
      }
      try {
        const res = await fetch(req, navigation ? { cache: 'no-cache' } : undefined);
        if (res && res.ok) {
          try { await cache.put(req, res.clone()); } catch { /* A full cache must not break an online response. */ }
        }
        return res;
      } catch (e) {
        const cached = await cache.match(req);
        if (cached) return cached;
        // Never answer script, stylesheet or image requests with an HTML document.
        const fallback = navigation ? await cache.match('/') : null;
        if (fallback) return fallback;
        throw e;
      }
    })()
  );
});

