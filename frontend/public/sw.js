const STATIC_CACHE_NAME = "nexus-static-v1";
const CACHE_NAME = "nexus-cache-v5";
const PAGE_CACHE_NAME = "nexus-pages-v5";
const RSC_CACHE_NAME = "nexus-rsc-v5";
const MAX_STATIC_ENTRIES = 200;

const HTML_ROUTES = [
  "/",
  "/dashboard",
  "/dashboard/calendar",
  "/dashboard/exam",
  "/dashboard/grades",
  "/dashboard/performance",
  "/dashboard/settings",
  "/dashboard/subject",
  "/login",
];

const HTML_ROUTE_SET = new Set(HTML_ROUTES);

const PRECACHE_ASSETS = [
  ...HTML_ROUTES,
  "/favicon.ico",
  "/manifest.json",
  "/apple-touch-icon.png",
  "/icon-192x192.png",
  "/icon-512x512.png",
  "/icon-maskable.png",
  "/campus-portal-illustration.jpg",
];

const OFFLINE_HTML = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="theme-color" content="#0F0F10" />
  <title>Offline — JUET Nexus</title>
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
           background:#0F0F10; color:#F4F4F5; font-family:system-ui,-apple-system,sans-serif; padding:24px; text-align:center; }
    .card { max-width:360px; padding:28px 24px; border-radius:20px; background:#18181B; border:1px solid #27272A; }
    h1 { font-size:18px; margin:0 0 8px; }
    p { font-size:14px; color:#A1A1AA; margin:0 0 20px; line-height:1.5; }
    button { background:#F4F4F5; color:#0F0F10; border:0; border-radius:12px; padding:10px 18px;
             font-size:14px; font-weight:600; cursor:pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>You are offline</h1>
    <p>Reconnect to the internet to sync your latest attendance, marks, and exam schedule from CampusLynx.</p>
    <button onclick="location.reload()">Try again</button>
  </div>
</body>
</html>`;

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

function rscCacheKey(url) {
  const clean = new URL(url.toString());
  clean.searchParams.delete("_rsc");
  return clean.toString();
}

function isCacheableResponse(res) {
  return Boolean(res && res.status === 200 && !res.redirected && res.type !== "opaqueredirect");
}

function extractNextStaticUrls(html) {
  const urls = new Set();
  const matches = html.match(/\/_next\/static\/[A-Za-z0-9_.\-/~%]+?\.(?:js|css|woff2|woff|svg|png|jpg|jpeg|webp)/g);
  if (!matches) return urls;
  for (const m of matches) {
    urls.add(m);
  }
  return urls;
}

async function precacheAppShellAndAssets() {
  const pagePrecache = await caches.open(CACHE_NAME);
  const staticAssets = new Set();

  await Promise.allSettled(
    PRECACHE_ASSETS.map(async (asset) => {
      const targetUrl = new URL(asset, self.location.origin).toString();
      const response = await fetch(new Request(targetUrl, { cache: "reload" }));
      if (!isCacheableResponse(response)) return;

      if (HTML_ROUTE_SET.has(asset)) {
        const htmlCopy = response.clone();
        await pagePrecache.put(targetUrl, response);
        const html = await htmlCopy.text();
        for (const chunkUrl of extractNextStaticUrls(html)) {
          staticAssets.add(chunkUrl);
        }
      } else {
        await pagePrecache.put(targetUrl, response);
      }
    })
  );

  if (staticAssets.size > 0) {
    const staticCache = await caches.open(STATIC_CACHE_NAME);
    const list = Array.from(staticAssets);
    const CONCURRENCY = 6;
    let idx = 0;
    const worker = async () => {
      while (idx < list.length) {
        const assetPath = list[idx++];
        try {
          const assetUrl = new URL(assetPath, self.location.origin).toString();
          const alreadyCached = await staticCache.match(assetUrl, { ignoreSearch: true });
          if (alreadyCached) continue;
          const res = await fetch(assetUrl);
          if (isCacheableResponse(res)) {
            await staticCache.put(assetUrl, res);
          }
        } catch {
          // Non-fatal: partial asset failure must never block SW install
        }
      }
    };
    await Promise.allSettled(
      Array.from({ length: Math.min(CONCURRENCY, list.length) }, () => worker())
    );
    await trimCache(STATIC_CACHE_NAME, MAX_STATIC_ENTRIES);
  }
}

// Install Event — precache HTML shells, static assets, and Next.js JS/CSS chunks resiliently
self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheAppShellAndAssets().then(() => self.skipWaiting())
  );
});

// Activate Event — clean superseded caches (preserving immutable hashed static chunks) and enable Navigation Preload
self.addEventListener("activate", (event) => {
  const keep = new Set([STATIC_CACHE_NAME, CACHE_NAME, PAGE_CACHE_NAME, RSC_CACHE_NAME]);
  event.waitUntil(
    Promise.all([
      caches.keys().then((cacheNames) =>
        Promise.all(
          cacheNames.map((cache) => (!keep.has(cache) ? caches.delete(cache) : undefined))
        )
      ),
      self.registration.navigationPreload
        ? self.registration.navigationPreload.enable().catch(() => undefined)
        : Promise.resolve(),
    ]).then(() => self.clients.claim())
  );
});

// Fetch Event Handler
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Intercept only same-origin GET requests
  if (
    event.request.method !== "GET" ||
    !url.protocol.startsWith("http") ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  // Never intercept SW script or backend API calls (security & privacy boundary)
  if (
    url.pathname === "/sw.js" ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/api"
  ) {
    return;
  }

  // Network-First for manifest.json so metadata updates propagate quickly
  if (url.pathname === "/manifest.json") {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (isCacheableResponse(networkResponse)) {
            const copy = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy))
            );
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match(event.request, { cacheName: CACHE_NAME });
          if (cached) return cached;
          return new Response("{}", {
            status: 503,
            statusText: "Offline",
            headers: { "Content-Type": "application/manifest+json" },
          });
        })
    );
    return;
  }

  // Cache-First for immutable Next.js hashed chunks & static media/font files
  const isHashedNextStatic = url.pathname.includes("/_next/static/");
  const isStaticAsset =
    isHashedNextStatic ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".ico") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".jpg") ||
    url.pathname.endsWith(".jpeg") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".woff2");

  if (isStaticAsset) {
    const targetCache = isHashedNextStatic ? STATIC_CACHE_NAME : CACHE_NAME;
    event.respondWith(
      caches
        .match(event.request, { ignoreSearch: true })
        .then((cachedResponse) => {
          if (cachedResponse) {
            return cachedResponse;
          }
          return fetch(event.request)
            .then((networkResponse) => {
              if (!isCacheableResponse(networkResponse)) {
                return networkResponse;
              }
              const responseToCache = networkResponse.clone();
              const cachePromise = caches.open(targetCache).then(async (cache) => {
                await cache.put(event.request, responseToCache);
                if (isHashedNextStatic) {
                  await trimCache(STATIC_CACHE_NAME, MAX_STATIC_ENTRIES);
                }
              });
              event.waitUntil(cachePromise);
              return networkResponse;
            })
            .catch(() => new Response("Offline", { status: 503, statusText: "Offline" }));
        })
        .catch(() => new Response("Offline", { status: 503, statusText: "Offline" }))
    );
    return;
  }

  // Network-First for Next.js App Router client-side RSC transitions (?_rsc=...)
  const isRscRequest =
    url.searchParams.has("_rsc") || event.request.headers.get("rsc") === "1";

  if (isRscRequest && event.request.mode !== "navigate") {
    const key = rscCacheKey(url);
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (isCacheableResponse(networkResponse)) {
            const copy = networkResponse.clone();
            event.waitUntil(
              caches.open(RSC_CACHE_NAME).then((cache) => cache.put(key, copy))
            );
          }
          return networkResponse;
        })
        .catch(async () => {
          try {
            const cachedRsc = await caches.match(key, { cacheName: RSC_CACHE_NAME });
            if (cachedRsc) return cachedRsc;
          } catch {
            /* ignore cache lookup error */
          }
          return new Response("Offline", { status: 503, statusText: "Offline" });
        })
    );
    return;
  }

  const NAV_TIMEOUT_MS = 2500;

  async function findCachedNavigationPage(request, url) {
    try {
      const normalizedPath =
        url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
      const isDashboardOrRoot =
        normalizedPath === "/" || normalizedPath.startsWith("/dashboard");
      const pageCache = await caches.open(PAGE_CACHE_NAME);
      const precache = await caches.open(CACHE_NAME);

      const cachedPage =
        (await pageCache.match(request, { ignoreSearch: true })) ||
        (await precache.match(request, { ignoreSearch: true })) ||
        (normalizedPath !== url.pathname
          ? (await pageCache.match(normalizedPath)) ||
          (await precache.match(normalizedPath))
          : null) ||
        (isDashboardOrRoot
          ? (await pageCache.match("/dashboard")) || (await precache.match("/dashboard"))
          : null) ||
        (normalizedPath.startsWith("/login")
          ? (await pageCache.match("/login")) || (await precache.match("/login"))
          : null) ||
        (await pageCache.match("/dashboard")) ||
        (await precache.match("/dashboard")) ||
        (await precache.match("/login"));

      if (!cachedPage) return null;
      if (!cachedPage.redirected) return cachedPage;
      return new Response(cachedPage.body, {
        status: cachedPage.status,
        statusText: cachedPage.statusText,
        headers: cachedPage.headers,
      });
    } catch {
      return null;
    }
  }

  // Network-First with fast cached-shell fallback for document navigations so slow/stalled
  // connections never leave the Android TWA stuck on the splash logo.
  if (event.request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cachedPromise = findCachedNavigationPage(event.request, url);
        const networkPromise = Promise.resolve(event.preloadResponse)
          .then((preloaded) => preloaded || fetch(event.request))
          .then((networkResponse) => {
            if (isCacheableResponse(networkResponse)) {
              const copy = networkResponse.clone();
              event.waitUntil(
                caches.open(PAGE_CACHE_NAME).then((cache) => cache.put(event.request, copy))
              );
            }
            return networkResponse;
          });

        // Prevent unhandled rejection if timeout wins and network later rejects
        networkPromise.catch(() => undefined);

        let timerId;
        const racePromises = [
          networkPromise
            .then((res) => ({ kind: "network", res }))
            .catch(() => ({ kind: "error" })),
        ];
        if (typeof setTimeout === "function") {
          racePromises.push(
            new Promise((resolve) => {
              timerId = setTimeout(() => resolve({ kind: "timeout" }), NAV_TIMEOUT_MS);
            })
          );
        }

        const timeoutResult = await Promise.race(racePromises).finally(() => {
          if (timerId !== undefined && typeof clearTimeout === "function") {
            clearTimeout(timerId);
          }
        });

        if (timeoutResult.kind === "network") {
          return timeoutResult.res;
        }

        const cachedPage = await cachedPromise;
        if (cachedPage) {
          event.waitUntil(networkPromise.catch(() => undefined));
          return cachedPage;
        }

        if (timeoutResult.kind === "timeout") {
          try {
            return await networkPromise;
          } catch {
            /* fall back to OFFLINE_HTML */
          }
        }

        return new Response(OFFLINE_HTML, {
          status: 503,
          statusText: "Offline",
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      })()
    );
  }
});
