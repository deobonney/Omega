const CacheName = "beyond-v2";
const Shell = [
  "/",
  "/Offline.html",
  "/Manifest.webmanifest",
  "/Styles/App.css",
  "/Styles/Offline.css",
  "/Scripts/App.js",
  "/Scripts/Api.js",
  "/Scripts/Store.js",
  "/Scripts/Markdown.js",
  "/Scripts/Media.js",
  "/Scripts/Camera.js",
  "/Scripts/Icons.js",
  "/Vendor/marked.js",
  "/Vendor/highlight.js",
  "/Icons/Logo.svg",
  "/Icons/Favicon-32.png",
  "/Icons/Apple-Touch-Icon.png",
  "/Icons/Icon-192.png",
  "/Icons/Icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CacheName).then(cache => cache.addAll(Shell)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CacheName).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(CacheName).then(cache => cache.put("/", copy));
          return response;
        })
        .catch(async () => (await caches.match("/")) || (await caches.match("/Offline.html")))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CacheName).then(cache => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => (await caches.match(request)) || Response.error())
  );
});
