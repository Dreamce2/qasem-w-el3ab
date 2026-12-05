/* Service Worker for قسّم والعب — Zero-Dependency Cache-First Offline PWA (v25) */
const CORE_CACHE = 'qasem-w-el3ab-core-v25';

const CORE_ASSETS = [
    './',
    './index.html',
    './manifest.json',
    './logo.png',
    './cairo.ttf',
    './cairo.woff2'
];

// Remove the `redirected` flag from responses so iOS Safari & Chrome never reject cached navigation responses offline
async function toCleanResponse(res) {
    if (!res || !res.redirected) return res;
    const body = await res.clone().arrayBuffer();
    const headers = new Headers(res.headers);
    return new Response(body, {
        status: res.status,
        statusText: res.statusText,
        headers
    });
}

// Cache each file individually so a missing optional asset (e.g. cairo.woff2) NEVER breaks offline install
async function precacheOne(cache, url) {
    try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) {
            const clean = await toCleanResponse(res);
            await cache.put(url, clean.clone());
            if (url === './index.html') {
                await cache.put('./', clean.clone());
            }
        }
    } catch (e) {}
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const coreCache = await caches.open(CORE_CACHE);
        await Promise.allSettled(CORE_ASSETS.map((url) => precacheOne(coreCache, url)));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys
                .filter((key) => key !== CORE_CACHE)
                .map((key) => caches.delete(key))
        );
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

// Pure Cache-First for Navigation: 0 KB network on normal opens; updates arrive cleanly via sw.js version bump
async function cacheFirstNavigation(request) {
    const coreCache = await caches.open(CORE_CACHE);
    const cachedExact = await coreCache.match(request, { ignoreSearch: true });
    if (cachedExact) return toCleanResponse(cachedExact);
    const cachedIndex = await coreCache.match('./index.html', { ignoreSearch: true });
    if (cachedIndex) return toCleanResponse(cachedIndex);
    const cachedRoot = await coreCache.match('./', { ignoreSearch: true });
    if (cachedRoot) return toCleanResponse(cachedRoot);

    try {
        const networkRes = await fetch(request);
        if (networkRes && networkRes.ok) {
            const clean = await toCleanResponse(networkRes);
            coreCache.put('./index.html', clean.clone()).catch(() => {});
            coreCache.put('./', clean.clone()).catch(() => {});
            return clean;
        }
        return networkRes;
    } catch (err) {
        return Response.error();
    }
}

// Pure Cache-First for Same-Origin Static Assets: zero redundant background fetches
async function cacheFirstStatic(request) {
    const cache = await caches.open(CORE_CACHE);
    const cached = await cache.match(request, { ignoreSearch: true })
        || await cache.match(request.url, { ignoreSearch: true });
    if (cached) return cached;

    try {
        const networkRes = await fetch(request);
        if (networkRes && networkRes.ok) {
            const clean = await toCleanResponse(networkRes);
            await cache.put(request, clean.clone());
            return clean;
        }
        return networkRes;
    } catch (err) {
        return Response.error();
    }
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    let url;
    try {
        url = new URL(request.url);
    } catch (e) {
        return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    // 1. Page navigations (HTML) -> Instant Cache-First (0 KB network)
    if (request.mode === 'navigate') {
        event.respondWith(cacheFirstNavigation(request));
        return;
    }

    // 2. Same-origin assets (cairo.ttf, logo.png, manifest.json, index.html, etc.) -> Pure Cache-First
    if (url.origin === self.location.origin) {
        if (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
            event.respondWith(cacheFirstNavigation(request));
        } else {
            event.respondWith(cacheFirstStatic(request));
        }
    }
});
