/* CHORDIO offline application shell
 *
 * HOW UPDATES REACH USERS
 *  - Pages, scripts, styles and JSON are NETWORK-FIRST: when online the newest file is always used and
 *    stored; the stored copy is only used when the network fails or answers too slowly.
 *  - Images, fonts and CDN files are served from the cache and refreshed quietly in the background.
 *  - Bump VERSION on every release. The old caches are deleted and the open pages are told to reload.
 *  - Installing never fails because one file is missing; each file is stored on its own.
 */
const VERSION = 'v41';
const CACHE = 'chordio-shell-' + VERSION;
const RUNTIME = 'chordio-runtime-' + VERSION;
const NETWORK_TIMEOUT_MS = 4000;

const SHELL = [
  "./",
  "./index.html",
  "./login.html",
  "./register.html",
  "./settings.html",
  "./custom-song.html",
  "./multi-screen-output.html",
  "./song-editor-embed.html",
  "./offline.html",
  "./manifest.json",
  "./css/chordio-minimal.css",
  "./css/chordio-modern-v2.css",
  "./css/chordio-ms-dock-v3.css",
  "./css/chordio-ms-popup-v3.css",
  "./css/chordio-ms-resize.css",
  "./css/chordio-ms-pro.css",
  "./css/chordio-ms-ew.css",
  "./css/ministry.css",
  "./images/jfcm-logo.png",
  "./ministry.html",
  "./js/ministry.js",
  "./js/ministry-deck.js",
  "./js/chordio-start.js",
  "./css/chordio-ms-phone.css",
  "./js/chordio-ms-phone.js",
  "./js/chordio-ms-boot.js",
  "./js/chordio-remote-host.js",
  "./remote/index.html",
  "./remote/remote.css",
  "./remote/remote.js",
  "./remote/manifest.json",
  "./remote/icon-192.png",
  "./remote/icon-512.png",
  "./css/chordio-editor-fix.css",
  "./css/chordio-list-contrast.css",
  "./css/chordio-quick.css",
  "./css/chordio-plus.css",
  "./css/chordio-future.css",
  "./css/ministry-future.css",
  "./js/chordio-plus.js",
  "./js/chordio-loader.js",
  "./js/chordio-plus-ms.js",
  "./js/chordio-quick.js",
  "./css/chordio-mobile.css",
  "./js/chordio-mobile.js",
  "./js/ministry-link.js",
  "./css/chordio-multiscreen-control-v2.css",
  "./css/chordio-multiscreen-v2.css",
  "./css/chordio-pages-v2.css",
  "./css/chordio-print.css",
  "./css/chordio-song-view.css",
  "./css/chordio-theme.css",
  "./css/chordio-tools.css",
  "./css/modern.css",
  "./css/responsive.css",
  "./css/style.css",
  "./js/admin-settings.js",
  "./js/app.js",
  "./js/auth.js",
  "./js/chordio-ms-dock.js",
  "./js/chordio-ms-resize.js",
  "./js/chordio-ms-pro.js",
  "./js/chordio-ms-ew.js",
  "./js/chordio-pptx.js",
  "./js/vendor/jszip.min.js",
  "./js/vendor/pptxgen.bundle.js",
  "./js/chordio-ms-extras.js",
  "./js/chordio-print.js",
  "./js/chordio-save-status.js",
  "./js/chordio-settings-extra.js",
  "./js/chordio-song-view.js",
  "./js/chordio-theme.js",
  "./js/chordio-tools.js",
  "./js/chordio-v63-ux.js",
  "./js/custom-song-runtime.js",
  "./js/firebase.js",
  "./js/firestore.js",
  "./js/initial-songs.js",
  "./js/presentation-runtime.js",
  "./js/pwa.js",
  "./js/register.js",
  "./js/song-editor.js",
  "./images/WHlogo.png",
  "./images/chordio-favicon.png",
  "./images/chordio-login-logo.png",
  "./images/chordio-logo.png",
  "./images/chordio-topbar.png",
  "./images/jfcm-favicon.png",
  "./images/jfcm-header-logo.png",
  "./images/jfcm_meta.png",
  "./data/offline-bible.json",
  "./data/artist.json",
  "./data/genre.json",
  "./data/keys.json"
];

// Third-party files the pages need (icons, fonts, Firebase). Stored so the app also looks and starts right offline.
const CDN_PRECACHE = [
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'
];
const CDN_HOSTS = ['cdnjs.cloudflare.com', 'www.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'unpkg.com'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const one = async (url, opts) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload', ...opts }));
        if (res && (res.ok || res.type === 'opaque')) await cache.put(url, res);
      } catch (error) { /* offline or missing: skip this file, keep installing */ }
    };
    await Promise.all([...SHELL.map(u => one(u)), ...CDN_PRECACHE.map(u => one(u, { mode: 'cors', credentials: 'omit' }))]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const old = keys.filter(k => k.startsWith('chordio-') && k !== CACHE && k !== RUNTIME);
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
    // Tell open pages that a newer version is ready so they can offer a reload.
    if (old.length) {
      const clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach(c => c.postMessage({ type: 'chordio-updated', version: VERSION }));
    }
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'skipWaiting' || event.data?.type === 'skipWaiting') self.skipWaiting();
  if (event.data?.type === 'getVersion') event.source?.postMessage({ type: 'chordio-version', version: VERSION });
});

function isFirebaseRequest(url) {
  return /(^|\.)(firestore|securetoken|identitytoolkit|firebaseinstallations|firebaseapp)\.googleapis\.com$|^www\.googleapis\.com$|\.firebaseio\.com$|\.firebaseapp\.com$/.test(url.hostname);
}

async function lookup(request, ignoreSearch) {
  return (await caches.match(request, { ignoreSearch })) || null;
}

async function store(request, response) {
  if (response && (response.ok || response.type === 'opaque')) {
    try { const cache = await caches.open(RUNTIME); await cache.put(request, response.clone()); } catch (e) { /* quota */ }
  }
  return response;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

function offlineResponse(request) {
  if (request.mode === 'navigate') return caches.match('./offline.html').then(r => r || new Response('Offline', { status: 503 }));
  return new Response('', { status: 503, statusText: 'Offline' });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (isFirebaseRequest(url)) return; // Firebase manages its own offline data.
  const sameOrigin = url.origin === self.location.origin;
  const isCdn = CDN_HOSTS.includes(url.hostname);
  if (!sameOrigin && !isCdn) return;
  if (url.pathname.endsWith('/service-worker.js')) return;

  const isCode = sameOrigin && (request.mode === 'navigate' || /\.(?:html|js|css|json)$/i.test(url.pathname) || url.pathname.endsWith('/'));

  if (isCode) {
    event.respondWith((async () => {
      try {
        const fresh = await withTimeout(fetch(request, { cache: 'no-cache' }), NETWORK_TIMEOUT_MS);
        if (fresh && fresh.status >= 500) throw new Error('server error');
        return store(request, fresh);
      } catch (error) {
        // Offline or too slow: use the newest stored copy. The query string is ignored so
        // custom-song.html?id=... opens the stored custom-song.html.
        const cached = await lookup(request, true);
        return cached || offlineResponse(request);
      }
    })());
    return;
  }

  // Images, icons, fonts and CDN files: stored copy first, refreshed in the background.
  event.respondWith((async () => {
    const cached = await lookup(request, false);
    const refresh = fetch(request).then(res => store(request, res)).catch(() => null);
    if (cached) { event.waitUntil(refresh); return cached; }
    const res = await refresh;
    return res || offlineResponse(request);
  })());
});
