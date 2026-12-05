/* Service Worker for قسّم والعب — Bulletproof Full Offline PWA on GitHub Pages */
const CORE_CACHE = 'qasem-w-el3ab-core-v19-offline';
const RUNTIME_CACHE = 'qasem-w-el3ab-runtime-v19-offline';

const CORE_ASSETS = [
    './',
    './index.html',
    './manifest.json',
    './logo.png',
    './cairo.ttf',
    './cairo.woff2'
];

const EXTERNAL_PRECACHE = [
    'https://cdn.tailwindcss.com'
];

const ALLOWED_EXTERNAL_HOSTS = new Set([
    'cdn.tailwindcss.com'
]);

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

// Cache each file individually so a missing optional asset (e.g. cairo.woff2 or logo.png) NEVER breaks offline install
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

        const runtimeCache = await caches.open(RUNTIME_CACHE);
        await Promise.allSettled(
            EXTERNAL_PRECACHE.map(async (url) => {
                try {
                    const res = await fetch(new Request(url, { mode: 'cors' }));
                    if (res && (res.ok || res.type === 'opaque')) {
                        await runtimeCache.put(url, (await toCleanResponse(res)).clone());
                        return;
                    }
                } catch (e) {}
                try {
                    const noCorsRes = await fetch(new Request(url, { mode: 'no-cors' }));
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
        const networkRes = await fetchWithTimeout(request, 2500);
        if (networkRes && networkRes.ok) {
            const clean = await toCleanResponse(networkRes);
            coreCache.put('./index.html', clean.clone()).catch(() => {});
            coreCache.put('./', clean.clone()).catch(() => {});
            return clean;
        }
    } catch (err) {
        // Offline or slow connection -> fall back to cached app shell
    }

    const cachedExact = await coreCache.match(request, { ignoreSearch: true });
    if (cachedExact) return toCleanResponse(cachedExact);
    const cachedIndex = await coreCache.match('./index.html', { ignoreSearch: true });
    if (cachedIndex) return toCleanResponse(cachedIndex);
    const cachedRoot = await coreCache.match('./', { ignoreSearch: true });
    if (cachedRoot) return toCleanResponse(cachedRoot);
    return Response.error();
}

async function cacheFirstWithBackgroundRefresh(request, cacheName, refresh = true) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request, { ignoreSearch: true })
        || await cache.match(request.url, { ignoreSearch: true });

    const fetchAndCache = async () => {
        const networkRes = await fetch(request);
        if (networkRes && (networkRes.ok || networkRes.type === 'opaque')) {
            const toStore = networkRes.type === 'opaque' ? networkRes : await toCleanResponse(networkRes);
            await cache.put(request, toStore.clone());
            return toStore;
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

    // 1. Page navigations (HTML) -> Network-first with clean offline fallback
    if (request.mode === 'navigate') {
        event.respondWith(networkFirstNavigation(request));
        return;
    }

    // 2. Same-origin assets (cairo.ttf, logo.png, manifest.json, index.html, etc.)
    if (url.origin === self.location.origin) {
        if (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
            event.respondWith(networkFirstNavigation(request));
        } else if (/\.(?:ttf|woff2?|otf)$/i.test(url.pathname)) {
            event.respondWith(cacheFirstWithBackgroundRefresh(request, CORE_CACHE, false));
        } else {
            event.respondWith(cacheFirstWithBackgroundRefresh(request, CORE_CACHE, true));
        }
        return;
    }

    // 3. Tailwind CDN -> Cache-first so styling works offline
    if (ALLOWED_EXTERNAL_HOSTS.has(url.hostname)) {
        event.respondWith(cacheFirstWithBackgroundRefresh(request, RUNTIME_CACHE, true));
    }
});
