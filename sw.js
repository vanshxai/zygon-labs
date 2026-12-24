// Offline: everything the game has asked for is kept on this device and served again without a network.
const KEEP = 'zygon-app', OUTSIDE = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
self.oninstall = () => self.skipWaiting();
self.onactivate = e => e.waitUntil(self.clients.claim());
self.onfetch = e => {
  const req = e.request, url = new URL(req.url), here = url.origin==location.origin;
  if (req.method!='GET' || (here ? /\/data\/[^/]+\.zx$/.test(url.pathname) : !OUTSIDE.includes(url.hostname))) return;   // data/*.zx has its own store (cloud.js)
  e.respondWith((async () => {
    const cache = await caches.open(KEEP), fixed = !here || url.searchParams.has('v');            // never changes: a pinned library or a numbered model
    const key = fixed ? req.url : url.origin+url.pathname;
    const kept = () => cache.match(key, {ignoreVary:true});
    if (fixed) {const hit = await kept(); if (hit) return hit}
    try {const res = await fetch(req); if (res.ok && res.status==200) await cache.put(key, res.clone()); return res}
    catch (err) {const hit = await kept(); if (hit) return hit; throw err}                        // no network: the kept copy
  })());
};
