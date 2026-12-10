// DaBuurma Farms Barn Checks and Spreading Checks: service worker
// Caches the app shell so the app opens with no signal.
// Bump the version any time you change index.html or barn.js so phones pick up the update.
const CACHE = "cc-v7";
const SHELL = [
  "./",
  "./index.html",
  "./barn.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // never cache Supabase API traffic
  if (url.hostname.endsWith(".supabase.co")) return;

  // the app page itself: network first so updates land, cache fallback offline
  if (req.mode === "navigate") {
    e.respondWith(
      fetch("./index.html", { cache: "no-store" }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put("./index.html", copy)); return r; })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  // the Barn Checks script: network first as well, so an update never mixes old and new code
  if (url.origin === location.origin && url.pathname.endsWith("/barn.js")) {
    e.respondWith(
      fetch("./barn.js", { cache: "no-store" }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put("./barn.js", copy)); return r; })
        .catch(() => caches.match("./barn.js"))
    );
    return;
  }

  // everything else (fonts, icons, supabase-js library): cache first
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((r) => {
      const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return r;
    }).catch(() => hit))
  );
});
