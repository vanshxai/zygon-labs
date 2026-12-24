// Offline: everything the game has asked for is kept on this device and served again without a network.
const KEEP = 'zygon-app', OUTSIDE = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
self.oninstall = () => self.skipWaiting();
self.onactivate = e => e.waitUntil(self.clients.claim());
self.onfetch = e => {
  const req = e.request, url = new URL(req.url), here = url.origin==location.origin;
  if (req.method!='GET' || (here ? /\/(data|models)\/[^/]+\.zx$/.test(url.pathname) : !OUTSIDE.includes(url.hostname))) return;   // data and models keep their own stores (cloud.js, library.js)
  e.respondWith((async () => {
    const cache = await caches.open(KEEP), fixed = !here || url.searchParams.has('v');            // never changes: a pinned library or a numbered model
    const key = fixed ? req.url : url.origin+url.pathname;
    const kept = () => cache.match(key, {ignoreVary:true});
    if (fixed) {const hit = await kept(); if (hit) return hit}
    const net = fetch(req).then(async res => {if (res.ok && res.status==200) await cache.put(key, res.clone()); return res});
    e.waitUntil(net.catch(() => {}));                                                             // a late answer is still kept for next time
    const late = new Promise(r => setTimeout(r, 1200)).then(async () => await kept() || net);        // slow line: do not wait for it
    try {return await Promise.race([net, late])}
    catch (err) {const hit = await kept(); if (hit) return hit; throw err}                        // no network: the kept copy
  })());
};
