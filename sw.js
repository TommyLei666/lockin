// LockIn Service Worker：静态资源 cache-first，API network-only；版本与资源 rev 同步更新。
const CACHE_VERSION = 'lockin-v65';
// 音频与 audio.js 必须随站点一并部署；addAll 只预缓存这三段小型本地循环，不缓存 data.js 副本。
const CACHE_FILES = ['./js/focus-records.js?rev=20261202-v65', './js/focus-records-ui.js?rev=20261202-v65', './js/achievements.js?rev=20261202-v65', './js/achievement-cards.js?rev=20261202-v65', './css/focus-records.css?rev=20261202-v65', './css/achievement-cards.css?rev=20261202-v65', './js/studio-fonts.js?rev=20261202-v65', './css/studio-fonts.css?rev=20261202-v65', './js/studio-brushes.js?rev=20261202-v65', './css/studio.css?rev=20261202-v65', './js/studio.js?rev=20261202-v65', './', './index.html', './releases/v65.html', './css/style.css?rev=20261202-v65', './js/app.js?rev=20261202-v65', './js/audio.js?rev=20261102-v2&ui=19', './js/video-import.js?rev=20261104-v23', './js/library.js?rev=20261104-v23', './vendor/mediabunny-1.65.1.min.js', './vendor/mediabunny-LICENSE.txt', './vendor/mediabunny.json', './manifest.webmanifest', './assets/video/dunes.jpg', './assets/video/forest.jpg', './assets/audio/rain.mp3?rev=20261102-v2', './assets/audio/cafe.mp3?rev=20261102-v2', './assets/audio/waves.mp3?rev=20261102-v2', './assets/audio/SOURCES.html?rev=20261102-v2', './assets/audio/sources.json?rev=20261102-v2'];

// Optional full fonts/licenses: individually best-effort, never fail main-app installation.
// Exact paths only; no new wildcard cache rules. Failed assets can retry on their next request.
const FONT_FILES = ['./assets/fonts/xiaowei.woff2', './assets/fonts/mashan.woff2', './assets/fonts/zhimang.woff2', './assets/fonts/caveat.woff2', './assets/fonts/SOURCES.html', './assets/fonts/manifest.json', './assets/fonts/xiaowei-OFL.txt', './assets/fonts/mashan-OFL.txt', './assets/fonts/zhimang-OFL.txt', './assets/fonts/caveat-OFL.txt', './assets/fonts/noto-serif.woff2', './assets/fonts/noto-serif-OFL.txt', './assets/fonts/chenyuluoyan-2.0-thin.ttf', './assets/fonts/chenyuluoyan-OFL.txt', './assets/fonts/yozai-light.ttf', './assets/fonts/yozai-OFL.txt'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE_VERSION)
      .then(function (cache) { return cache.addAll(CACHE_FILES); })
      .then(function () { return caches.open(CACHE_VERSION).then(function (cache) {
        // Bounded optional requests, including offline/unresponsive font delivery.
        // Without cancellation/timers, skip preloading rather than fail core install
        // or issue unbounded optional requests. Normal on-demand fetch stays available.
        if (typeof AbortController !== 'function' || typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') return;
        return Promise.all(FONT_FILES.map(function (file) {
          const controller = new AbortController(), timer = setTimeout(function () { controller.abort(); }, 12000);
          return fetch(new URL(file, self.location.href).href, { signal: controller.signal }).then(function (response) {
            const type = response.headers.get('content-type') || '';
            if (!response.ok || response.status !== 200 || response.type === 'opaque' || response.redirected || (/text\/html/i.test(type) && !/\.html$/.test(file))) return;
            return cache.put(file, response);
          }).catch(function () {}).finally(function () { clearTimeout(timer); });
        }));
      }); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return /^lockin-v\d+$/.test(key) && key !== CACHE_VERSION ? caches.delete(key) : null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

// API/unknown URLs never read old worker caches. Query revisions remain exact.
const STATIC_URLS = new Set(CACHE_FILES.concat(FONT_FILES).map(function (file) { return new URL(file, self.location.href).href; }));
function isStaticResource(url) {
  if (url.origin !== self.location.origin) return false;
  if (STATIC_URLS.has(url.href)) return true;
  const base = new URL('./', self.location.href).pathname;
  const relative = url.pathname.slice(base.length);
  return url.pathname.indexOf(base) === 0 &&
    /^(?:css\/[^/]+\.css|js\/[^/]+\.js|icons\/[^/]+\.png|assets\/(?:audio|video|wallpapers)\/[^/]+\.(?:mp3|jpg|png|webp|json|html))$/i.test(relative);
}
self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET' || /\/assets\/video\/.*\.mp4(?:[?#]|$)/i.test(req.url)) return;
  const url = new URL(req.url);
  const navigation = url.origin === self.location.origin && req.mode === 'navigate';
  if (!navigation && !isStaticResource(url)) {
    e.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }
  e.respondWith(caches.open(CACHE_VERSION).then(function (cache) {
    return cache.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        const type = res.headers.get('content-type') || '';
        const htmlAsset = !navigation && /text\/html/i.test(type) && !/\.html$/.test(url.pathname) && url.pathname !== new URL('./', self.location.href).pathname;
        if (res.ok && res.status === 200 && res.type !== 'opaque' && !res.redirected && !htmlAsset) {
          e.waitUntil(cache.put(req, res.clone()).catch(function () {}));
        }
        return res;
      }).catch(function (err) {
        if (!navigation) throw err;
        return cache.match(new URL('./index.html', self.location.href).href).then(function (fallback) {
          if (fallback) return fallback;
          throw err;
        });
      });
    });
  }));
});
