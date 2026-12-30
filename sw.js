// Bite offline cache. Loads the newest files when online and falls back to the saved copy offline.
// Bump VERSION whenever app files change.
const VERSION = 'bite-v18';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'vendor/zxing-wasm.js', 'vendor/zxing_reader.wasm', 'vendor/zxing.min.js', 'data/foods.json', 'data/recipes.json', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's own HTTP cache so a new version never saves old files
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(FILES.map(f => fetch(f, {cache: 'reload'}).then(r => { if (r.ok) return c.put(f, r); throw new Error(f); })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // barcode lookups and photos go straight to the network
  e.respondWith((async () => {
    const cached = () => caches.match(e.request, {ignoreSearch: true});
    try {
      // network first (the browser revalidates, so unchanged files cost almost nothing); give up after 4 s and use the saved copy
      const res = await Promise.race([fetch(e.request, {cache: 'no-cache'}), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return res; }
      return (await cached()) || res;
    } catch { return (await cached()) || Response.error(); }
  })());
});
