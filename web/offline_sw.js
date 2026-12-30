const CACHE_NAME = "sajdah-offline-v2";
const PRECACHE_PATHS = [
  "./",
  "index.html",
  "flutter.js",
  "flutter_bootstrap.js",
  "main.dart.js",
  "manifest.json",
  "version.json",
  "favicon.png",
  "privacy.html",
  "rakat/index.html",
  "rakat/camera.mjs",
  "rakat/counter.mjs",
  "rakat/lighting.mjs",
  "rakat/sensors.mjs",
  "rakat/feedback.mjs",
  "rakat/feedback_service.mjs",
  "rakat/firebase-config.json",
  "vendor/mediapipe/vision_bundle.mjs",
  "vendor/mediapipe/pose_landmarker_lite.task",
  "vendor/mediapipe/wasm/vision_wasm_internal.js",
  "vendor/mediapipe/wasm/vision_wasm_internal.wasm",
  "vendor/mediapipe/wasm/vision_wasm_nosimd_internal.js",
  "vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const scope = self.registration?.scope || self.location.href;
    await Promise.allSettled(PRECACHE_PATHS.map(async rel => {
      const url = new URL(rel, scope).toString();
      const response = await fetch(url, { cache: "no-cache" });
      if (response.ok) await cache.put(url, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    const networkFetch = fetch(request).then(response => {
      if (response && response.ok && response.type === "basic") {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    }).catch(() => null);

    if (cached) {
      // Return cached offline-ready asset immediately and refresh in background.
      event.waitUntil?.(networkFetch);
      return cached;
    }

    const networkResponse = await networkFetch;
    if (networkResponse) return networkResponse;

    if (request.mode === "navigate") {
      const scope = self.registration?.scope || self.location.href;
      const fallbackPath = url.pathname.includes("/rakat/") ? "rakat/index.html" : "index.html";
      const fallback = await cache.match(new URL(fallbackPath, scope).toString());
      if (fallback) return fallback;
    }
    return new Response("Offline", { status: 503, statusText: "Offline" });
  })());
});
