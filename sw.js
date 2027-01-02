// Keeps the app working without internet. Only this site's own files are cached, never anyone's data.
// Raise the number with every change, here and in js/config.js. Open apps see it and move to the new version.
const VERSION = 112;
const CACHE = `doctor-visits-${VERSION}`;
const FILES = [
  "./", "get.html", "css/style.css", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/apple-touch-icon.png",
  "js/app.js", "js/config.js", "js/schedule.js", "js/store.js", "js/calendar.js", "js/cloud.js", "js/edits.js", "js/distance.js", "js/labs.js", "js/contacts.js", "js/pharmacy.js", "js/label.js", "js/phone.js",
  "js/lists.js", "js/facilities.js", "js/providers.js", "privacy.html", "terms.html",
];

/** Saves every file of this version, or none. The number in the address gets past copies that a server on the way still holds. */
async function saveAll() {
  const files = await Promise.all(FILES.map(async (f) => {
    const res = await fetch(`${f}?v=${VERSION}`, { cache: "reload" });
    if (!res.ok) throw new Error(`${f}: ${res.status}`);
    return [f, res];
  }));
  const config = await files.find(([f]) => f === "js/config.js")[1].clone().text();
  if (!config.includes(`version: ${VERSION},`)) throw new Error("The new version is not all there yet."); // the app looks again later
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([f, res]) => cache.put(f, res)));
}
self.addEventListener("install", (e) => { e.waitUntil(saveAll().then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith("doctor-visits-") && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

// The saved copy first: pages open at once, and a slow or failing connection can't leave one without its styles or mix two
// versions. A new version arrives whole, through "install", and then open apps move to it.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith(".shortcut") || /^\/(data|tools)\//.test(url.pathname)) return; // the provider list and the bus schedules have to be the newest
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const home = e.request.mode === "navigate" && /^\/(index\.html)?$/.test(url.pathname);
    const kept = await cache.match(home ? "./" : e.request, { ignoreSearch: true });
    if (kept) return kept;
    const res = await fetch(e.request);
    if (res.ok && res.type === "basic") e.waitUntil(cache.put(e.request, res.clone()));
    return res;
  })());
});
