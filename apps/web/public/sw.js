// Minimal offline support (spec 9): cache the app shell, network first, cache as fallback.
const CACHE = "coach-v2";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icon.svg"])));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("/"))),
  );
});

// Phone notifications (Web Push). Payload: { title, body, url, tag }.
self.addEventListener("push", (e) => {
  let n = { title: "Coach", body: "", url: "/", tag: "coach" };
  try {
    n = { ...n, ...e.data.json() };
  } catch {
    // Ignore malformed payloads.
  }
  e.waitUntil(self.registration.showNotification(n.title, { body: n.body, tag: n.tag, data: { url: n.url }, icon: "/icon-180.png", badge: "/icon-180.png" }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/", self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
