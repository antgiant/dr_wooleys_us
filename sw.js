// Keeps the app working without internet. Only this site's own files are cached, never anyone's data.
// Raise the number with every change, here and in js/config.js. Open apps see it and move to the new version.
const CACHE = "doctor-visits-79";
const FILES = [
  "./", "get.html", "css/style.css", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/apple-touch-icon.png",
  "js/app.js", "js/config.js", "js/schedule.js", "js/store.js", "js/calendar.js", "js/cloud.js", "js/edits.js", "js/distance.js", "js/labs.js", "js/contacts.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith("doctor-visits-") && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

// Newest version first, the saved one when there is no connection. "no-cache" asks the site each time; without it the
// browser may hand back copies up to ten minutes old, and mix old files with new ones.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith(".shortcut")) return;
  e.respondWith(fetch(e.request.url, { cache: "no-cache" }).then((res) => {
    if (res.ok && res.type === "basic") {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)));
    }
    return res;
  }).catch(async () => (await caches.match(e.request)) || (e.request.mode === "navigate" && (await caches.match("./"))) || Response.error()));
});
