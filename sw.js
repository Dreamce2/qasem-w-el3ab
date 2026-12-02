/* Service Worker for قسّم والعب — Full Offline PWA on GitHub Pages */
const CORE_CACHE = 'qasem-w-el3ab-core-v9';
const RUNTIME_CACHE = 'qasem-w-el3ab-runtime-v9';

const CORE_ASSETS = [
    './',
    './index.html',
    './manifest.json',
    './logo.png'
];

const EXTERNAL_PRECACHE = [
    'https://cdn.tailwindcss.com',
    'https://fonts.googleapis.com/css2?family=Cairo:wght@300;400;600;700;800;900&display=swap'
];

const ALLOWED_EXTERNAL_HOSTS = new Set([
    'cdn.tailwindcss.com',
    'fonts.googleapis.com',
    'fonts.gstatic.com'
]);

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const coreCache = await caches.open(CORE_CACHE);
        await coreCache.addAll(CORE_ASSETS);

        // Best-effort pre-cache for Tailwind CDN & Cairo Google Fonts CSS (never blocks install)
        const runtimeCache = await caches.open(RUNTIME_CACHE);
        await Promise.allSettled(
            EXTERNAL_PRECACHE.map(async (url) => {
                try {
                    const req = new Request(url, { mode: 'cors' });
                    const res = await fetch(req);
                    if (res && (res.ok || res.type === 'opaque')) {
                        await runtimeCache.put(url, res.clone());
                        return;
                    }
                } catch (e) {}
                try {
                    const noCorsReq = new Request(url, { mode: 'no-cors' });
                    const noCorsRes = await fetch(noCorsReq);
                    if (noCorsRes) {
                        await runtimeCache.put(url, noCorsRes.clone());
                    }
                } catch (e) {}
            })
        );

        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys
                .filter((key) => key !== CORE_CACHE && key !== RUNTIME_CACHE)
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

async function fetchWithTimeout(request, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(request, { signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function networkFirstNavigation(request) {
    const coreCache = await caches.open(CORE_CACHE);
    try {
        const networkRes = await fetchWithTimeout(request, 3000);
        if (networkRes && networkRes.ok) {
            coreCache.put('./index.html', networkRes.clone()).catch(() => {});
            return networkRes;
        }
    } catch (err) {
        // Offline or slow connection -> fall back to cached app shell
    }
    const cachedExact = await coreCache.match(request);
    if (cachedExact) return cachedExact;
    const cachedIndex = await coreCache.match('./index.html');
    if (cachedIndex) return cachedIndex;
    const cachedRoot = await coreCache.match('./');
    if (cachedRoot) return cachedRoot;
    return Response.error();
}

async function cacheFirstWithBackgroundRefresh(request, cacheName, refresh = true) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request) || await cache.match(request.url);

    const fetchAndCache = async () => {
        const networkRes = await fetch(request);
        if (networkRes && (networkRes.ok || networkRes.type === 'opaque')) {
            await cache.put(request, networkRes.clone());
        }
        return networkRes;
    };

    if (cached) {
        if (refresh) {
            fetchAndCache().catch(() => {});
        }
        return cached;
    }

    try {
        return await fetchAndCache();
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

    // 1. Page navigations (HTML) -> Network-first with fast offline fallback
    if (request.mode === 'navigate') {
        event.respondWith(networkFirstNavigation(request));
        return;
    }

    // 2. Same-origin assets (logo.png, manifest.json, index.html, etc.)
    if (url.origin === self.location.origin) {
        if (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
            event.respondWith(networkFirstNavigation(request));
        } else {
            event.respondWith(cacheFirstWithBackgroundRefresh(request, CORE_CACHE, true));
        }
        return;
    }

    // 3. External fonts & Tailwind CDN -> Cache-first so styling & Cairo font work offline
    if (ALLOWED_EXTERNAL_HOSTS.has(url.hostname)) {
        const isImmutableFont = url.hostname === 'fonts.gstatic.com';
        event.respondWith(cacheFirstWithBackgroundRefresh(request, RUNTIME_CACHE, !isImmutableFont));
    }
});
