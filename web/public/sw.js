// Offline support: cache the app shell, network-first for HTML, cache-first for assets.
const CACHE = "meganotes-v3";
const NOTE = "meganotes-push";
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "./index.html", "./manifest.webmanifest", "./icon.svg"])));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== NOTE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return; // never touch API calls
  if (req.mode === "navigate") {
    const cached = caches.match("./index.html", { ignoreVary: true });
    const fresh = fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put("./index.html", copy));
      }
      return res;
    });
    // bad Wi-Fi: after 3 s start with the saved version instead of waiting
    const late = new Promise((res) => setTimeout(res, 3000)).then(() => cached).then((c) => c || fresh);
    e.respondWith(Promise.race([fresh, late]).catch(() => cached.then((c) => c || Response.error())));
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

// A message from the server: somebody is working on a shared notebook. It contains ids only;
// what they mean is in a note the app has left here (src/model/push.ts).
self.addEventListener("push", (e) => {
  e.waitUntil(
    (async () => {
      let m = {};
      try {
        m = e.data.json();
      } catch {}
      const note = await caches.match("./push-note", { cacheName: NOTE });
      const book = note ? (await note.json())[m.r] : null;
      const who = book?.names[m.m] ?? "Jemand";
      await self.registration.showNotification(book?.title ?? "Meganotes", {
        body: m.k === "joined" ? `${who} macht jetzt mit` : `${who} arbeitet gerade daran`,
        icon: "./icon-192.png",
        badge: "./icon-192.png",
        tag: m.r, // a newer one replaces the older one
        data: { open: book?.id },
      });
      await self.navigator.setAppBadge?.().catch(() => {});
    })(),
  );
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const id = e.notification.data?.open;
  e.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!open) return self.clients.openWindow(id ? `./#/nb/${encodeURIComponent(id)}` : "./");
      await open.focus().catch(() => {});
      if (id) open.postMessage({ open: id });
    })(),
  );
});
