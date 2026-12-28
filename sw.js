/* Service worker: offline app shell only. Gemini API requests are never cached. */

const VERSION = "1.1.0";
const CACHE = `i2t-shell-${VERSION}`;
const SHARE_CACHE = "i2t-share-temp";
const SHARE_KEY = "./__shared_image__";
const MAX_SHARED_BYTES = 30 * 1024 * 1024;

const SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./js/db.js",
  "./js/ocr.js",
  "./js/app.js",
  "./fonts/Vazirmatn-Variable.woff2",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-64.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith("i2t-shell-") && key !== CACHE) ||
                (key.startsWith("i2t-share-temp-") && key !== SHARE_CACHE)
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Share target: receive POSTed image from OS, cache temporarily, redirect to extract.
  if (
    request.method === "POST" &&
    url.origin === self.location.origin &&
    url.searchParams.get("shared") === "1"
  ) {
    event.respondWith(handleSharePost(request));
    return;
  }

  if (request.method !== "GET") return;

  // Only same-origin static assets are handled here. Calls to Gemini (and any
  // other cross-origin request) go straight to the network and are never cached.
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    // Network first for fresh HTML; fall back to the cached shell when offline.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put("./index.html", copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (
            (await cache.match("./index.html")) ||
            (await cache.match("./")) ||
            new Response("برنامه در حالت آفلاین در دسترس نیست.", {
              status: 503,
              headers: { "Content-Type": "text/plain; charset=utf-8" },
            })
          );
        })
    );
    return;
  }

  // Cache-first with a quiet background refresh for styles, scripts, fonts and icons.
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

async function handleSharePost(request) {
  try {
    const formData = await request.formData();
    const imageFile = formData.get("image");
    if (!imageFile || typeof imageFile === "string") {
      return Response.redirect("./?action=extract", 303);
    }
    const type = String(imageFile.type || "").toLowerCase();
    const looksLikeImage =
      type.startsWith("image/") ||
      /\.(jpe?g|png|webp|bmp|gif|heic|heif|avif)$/i.test(imageFile.name || "");
    if (!looksLikeImage) {
      return new Response("فایل ارسال‌شده تصویر نیست.", {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    if (imageFile.size > MAX_SHARED_BYTES) {
      return new Response("حجم تصویر بیشتر از ۳۰ مگابایت است.", {
        status: 413,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    const cache = await caches.open(SHARE_CACHE);
    const response = new Response(imageFile, {
      headers: {
        "Content-Type": type || "application/octet-stream",
        "X-File-Name": encodeURIComponent(imageFile.name || "shared.png"),
      },
    });
    await cache.put(SHARE_KEY, response);
    return Response.redirect("./?action=extract&shared=1", 303);
  } catch {
    return Response.redirect("./?action=extract", 303);
  }
}
