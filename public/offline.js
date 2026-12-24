// Saves the whole game on this device, so it starts and plays with no network, and offers to install it as an app.
const ADDONS = 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/', SQL = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/';
const START = ['./', 'index.html', 'app.webmanifest', 'icon-192.png', 'icon-512.png', 'ui.css', 'offline.js', 'config.js', 'cloud.js', 'airbag.js', 'inspect.js', 'forgetools.js', 'forgeproject.js', 'machine.js', 'rigs.json', 'library.js',
  'world.json', 'manifest.json', 'models/catalog.json', 'forge/index.html', 'forge/bank.js', 'forge/shapes.js', 'forge/sim.js', 'forge/data/databank.json', 'forge/models/arm-v1.json',
  'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js', 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.mjs', 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css',
  'https://fonts.googleapis.com/css2?family=Kalam&display=swap', SQL+'sql-wasm.js', SQL+'sql-wasm.wasm',
  ...['loaders/GLTFLoader.js', 'loaders/FBXLoader.js', 'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'objects/Reflector.js', 'exporters/STLExporter.js', 'controls/OrbitControls.js'].map(f => ADDONS+f)];
const state = document.getElementById('offline'), button = document.getElementById('install');
const say = t => {if (state) state.textContent = t};

async function keepAll(unfetched=0) {
  const cache = await caches.open('zygon-app'), seen = new Set(), queue = START.map(u => new URL(u, location.href).href);
  let done = 0, missed = unfetched;
  while (queue.length) {
    const url = queue.shift(); if (seen.has(url)) continue; seen.add(url);
    say(`saving for offline play… ${done++}/${done+queue.length}`);
    try {
      let res = await cache.match(url, {ignoreVary:true});
      if (!res) {res = await fetch(url); if (!res.ok) throw new Error(url); await cache.put(url, res.clone())}
      if (/\.(m?js|css)(\?|$)|\/\+esm$|\/css2\?/.test(url)) {               // follow what this file itself asks for
        const text = await res.text(), css = /\.css|\/css2\?/.test(url);
        const find = css ? /url\(\s*["']?([^"')]+\.woff2|https:[^"')]+)["']?\s*\)/g : /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']((?:\.{1,2}\/|\/npm\/)[^"']+)["']/g;
        for (const [,next] of text.matchAll(find)) queue.push(new URL(next, url).href);
      }
    } catch {missed++}
  }
  for (const r of await cache.keys()) if (/\/models\/[^/]+\.zx/.test(r.url)) await cache.delete(r);   // models live in the database only: no second copy
  say(missed ? `${missed} files not saved yet: they will be tried again next time you are online` : 'ready: this device can play without internet');
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.storage?.persist?.()).then(() => {if (!navigator.onLine) return say('playing offline'); say('will save once the world has loaded'); addEventListener('zygon-placed', e => keepAll(e.detail), {once:true})})
    .catch(() => say('this browser cannot keep the game for offline play'));
} else say('this browser cannot keep the game for offline play');

let offer = null;
const installed = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
addEventListener('beforeinstallprompt', e => {e.preventDefault(); offer = e});
if (button) {
  button.hidden = !!installed();
  button.onclick = async () => {
    if (offer) {offer.prompt(); if ((await offer.userChoice).outcome=='accepted') button.hidden = true; offer = null}
    else say(/iPad|iPhone/.test(navigator.userAgent) ? 'in Safari: Share, then "Add to Home Screen"' : 'open your browser menu and choose "Install app" or "Add to Home screen"');
  };
}
