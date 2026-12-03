const CACHE_NAME = "nexus-cache-v4";
const PAGE_CACHE_NAME = "nexus-pages-v4";

const PRECACHE_ASSETS = [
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

// Activate Event — clean old caches and enable Navigation Preload
self.addEventListener("activate", (event) => {
  const keep = new Set([CACHE_NAME, PAGE_CACHE_NAME]);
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

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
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

  // Cache-First for immutable/hashed static assets
  const isStaticAsset =
    url.pathname.includes("/_next/static/") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".ico") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".jpg") ||
    url.pathname.endsWith(".jpeg") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".woff2") ||
    url.pathname.includes("/manifest.json");

  if (isStaticAsset) {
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
            const cachePromise = caches.open(CACHE_NAME).then((cache) => {
              return cache.put(event.request, responseToCache);
            });
            if (event.waitUntil) {
              event.waitUntil(cachePromise);
            }
            return networkResponse;
          })
          .catch(() => {
            return new Response("Offline", { status: 503, statusText: "Offline" });
          });
      })
    );
    return;
  }

  // Network-First for document navigations: always fetch fresh HTML when online
  // (prevents stale chunk hashes), and fall back to cached shell + offline page when offline.
  if (event.request.mode === "navigate") {
    event.respondWith(
      Promise.resolve(event.preloadResponse)
        .then((preloaded) => preloaded || fetch(event.request))
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            const cachePromise = caches
              .open(PAGE_CACHE_NAME)
              .then((cache) => cache.put(event.request, copy));
            if (event.waitUntil) {
              event.waitUntil(cachePromise);
            }
          }
          return networkResponse;
        })
        .catch(async () => {
          const isDashboardOrRoot =
            url.pathname === "/" || url.pathname.startsWith("/dashboard");
          const cachedPage =
            (await caches.match(event.request, { ignoreSearch: true })) ||
            (isDashboardOrRoot ? await caches.match("/dashboard") : null) ||
            (url.pathname.startsWith("/login") ? await caches.match("/login") : null) ||
            (await caches.match("/dashboard")) ||
            (await caches.match("/login"));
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

// Push Event Handler
self.addEventListener("push", (event) => {
  if (!event.data) return;
  try {
    const data = event.data.json();
    const title = data.title || "JUET Nexus Update";
    const options = {
      body: data.body || "Your academic dashboard has been updated.",
      icon: "/icon-192x192.png",
      badge: "/icon-192x192.png",
      vibrate: [100, 50, 100],
      data: { url: data.url || "/dashboard" },
    };
    event.waitUntil(self.registration.showNotification(title, options));
  } catch (err) {
    console.error("[SW] Failed to parse push data:", err);
  }
});

// Notification Click Event Handler
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if (client.url.includes("/dashboard") && "focus" in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(event.notification.data.url);
      }
    })
  );
});
