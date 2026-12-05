/* Opal offline worker. It keeps the app itself, the map library and every map tile you have looked at,
   so the laptop app opens and shows the last thing it saw even with no connection. Live data (/api) is never cached here:
   the page keeps its own snapshot and message queue. */
const VERSION = "opal-v10";
const SHELL = ["/app", "/static/opal/opal.css?v=10", "/static/opal/opal.js?v=10", "/static/opal/opal.svg", "/static/opal/opal-192.png", "/manifest.webmanifest",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css", "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"];
const TILES = "hb-tiles-v1", TILE_LIMIT = 900;

self.addEventListener("install", e => {
  e.waitUntil((async () => { const c = await caches.open(VERSION); await Promise.allSettled(SHELL.map(u => c.add(new Request(u, { cache: "reload" })))); })());     // a fresh download always gets the newest files
});
self.addEventListener("message", e => { if (e.data && e.data.type === "update-now") self.skipWaiting(); });     // the page asks: "Update" was tapped
self.addEventListener("activate", e => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== VERSION && k !== TILES) await caches.delete(k); await self.clients.claim(); })());
});

async function trim(cache, max) { const keys = await cache.keys(); for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]); }

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  if (url.origin === location.origin && (url.pathname.startsWith("/api/") || url.pathname === "/health" || url.pathname === "/download")) return;

  if (url.hostname.endsWith("tile.openstreetmap.org")) {                       // map tiles: show what we have, refresh quietly
    e.respondWith((async () => {
      const cache = await caches.open(TILES), hit = await cache.match(req);
      const fresh = fetch(req).then(r => { if (r.ok || r.type === "opaque") { cache.put(req, r.clone()); trim(cache, TILE_LIMIT); } return r; }).catch(() => null);
      return hit || (await fresh) || new Response("", { status: 504 });
    })());
    return;
  }
  if (url.hostname === "cdnjs.cloudflare.com") {                                // the map library: cache first
    e.respondWith(caches.match(req).then(h => h || fetch(req).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); return r; })));
    return;
  }
  if (url.origin === location.origin && (url.pathname === "/app" || url.pathname.startsWith("/static/opal/") || url.pathname === "/manifest.webmanifest")) {
    e.respondWith((async () => {                                                // our own files: newest when online, saved copy when not
      try { const r = await fetch(req, { cache: "no-cache" }); if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(req, c)); } return r; }
      catch (err) { return (await caches.match(req)) || (req.mode === "navigate" ? await caches.match("/app") : null) || new Response("Offline", { status: 503 }); }
    })());
  }
});


/* an alert from the server while Opal is closed (this is how an iPhone gets them) */
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: "Opal", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Opal", { body: d.body || "", tag: d.tag || "homebase", icon: "/static/opal/opal-192.png", badge: "/static/opal/opal-192.png", requireInteraction: !!d.urgent, data: {} }));
});

/* clicking a desktop notification opens Opal on that conversation */
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const thread = e.notification.data && e.notification.data.thread;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = all.find(c => c.url.includes("/app")) || all[0];
    if (open) { await open.focus(); if (thread !== undefined) open.postMessage({ type: "open-thread", thread }); }
    else await self.clients.openWindow("/app");
  })());
});
