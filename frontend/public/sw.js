const STATIC_CACHE_NAME = "nexus-static-v1";
const CACHE_NAME = "nexus-cache-v5";
const PAGE_CACHE_NAME = "nexus-pages-v5";
const RSC_CACHE_NAME = "nexus-rsc-v5";
const MAX_STATIC_ENTRIES = 150;

const PRECACHE_ASSETS = [
  "/",
  "/dashboard",
  "/dashboard/exam",
  "/dashboard/grades",
  "/dashboard/performance",
  "/dashboard/settings",
  "/dashboard/subject",
  "/login",
  "/favicon.ico",
  "/manifest.json",
  "/icon.svg",
  "/apple-touch-icon.png",
  "/icon-192x192.png",
  "/icon-512x512.png",
  "/icon-maskable.png",
  "/login-illustration.jpg",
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
    button { background:#6246C7; color:#fff; border:0; border-radius:12px; padding:10px 18px;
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

async function trimCache(cacheName: string, maxEntries: number) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

function rscCacheKey(url: URL): string {
  const clean = new URL(url.toString());
  clean.searchParams.delete("_rsc");
  return clean.toString();
}

// Install Event — precache resiliently so one missing asset never aborts SW install
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(PRECACHE_ASSETS.map((asset) => cache.add(asset)))
      )
      .then(() => self.skipWaiting())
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

  // CRITICAL: Do not intercept or cache backend API calls (security & privacy boundary)
  if (url.pathname.startsWith("/api/") || url.pathname === "/api") {
    return;
  }

  // Network-First for manifest.json so metadata updates propagate quickly
  if (url.pathname === "/manifest.json") {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy))
            );
          }
          return networkResponse;
        })
        .catch(() => caches.match(event.request, { cacheName: CACHE_NAME }))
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
      caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(event.request)
          .then((networkResponse) => {
            if (!networkResponse || networkResponse.status !== 200) {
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
          .catch(() => {
            return new Response("Offline", { status: 503, statusText: "Offline" });
          });
      })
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
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            event.waitUntil(
              caches.open(RSC_CACHE_NAME).then((cache) => cache.put(key, copy))
            );
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedRsc = await caches.match(key, { cacheName: RSC_CACHE_NAME });
          if (cachedRsc) return cachedRsc;
          return new Response("Offline", { status: 503, statusText: "Offline" });
        })
    );
    return;
  }

  // Network-First for document navigations: prefer latest online HTML shell in PAGE_CACHE_NAME,
  // then fall back to precached shells in CACHE_NAME, then bundled OFFLINE_HTML.
  if (event.request.mode === "navigate") {
    event.respondWith(
      Promise.resolve(event.preloadResponse)
        .then((preloaded) => preloaded || fetch(event.request))
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            event.waitUntil(
              caches.open(PAGE_CACHE_NAME).then((cache) => cache.put(event.request, copy))
            );
          }
          return networkResponse;
        })
        .catch(async () => {
          const isDashboardOrRoot =
            url.pathname === "/" || url.pathname.startsWith("/dashboard");
          const pageCache = await caches.open(PAGE_CACHE_NAME);
          const precache = await caches.open(CACHE_NAME);

          const cachedPage =
            (await pageCache.match(event.request, { ignoreSearch: true })) ||
            (await precache.match(event.request, { ignoreSearch: true })) ||
            (isDashboardOrRoot
              ? (await pageCache.match("/dashboard")) || (await precache.match("/dashboard"))
              : null) ||
            (url.pathname.startsWith("/login")
              ? (await pageCache.match("/login")) || (await precache.match("/login"))
              : null) ||
            (await pageCache.match("/dashboard")) ||
            (await precache.match("/dashboard")) ||
            (await precache.match("/login"));

          if (cachedPage) return cachedPage;
          return new Response(OFFLINE_HTML, {
            status: 503,
            statusText: "Offline",
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        })
    );
  }
});
