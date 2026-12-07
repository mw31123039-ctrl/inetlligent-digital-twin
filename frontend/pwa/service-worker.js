/* HumanTwin service worker. vite.config.ts fills in BUILD and ASSETS when it writes dist/sw.js.
 *
 * What it keeps on this device, so the app opens fast and without a connection:
 *   - the page itself (index.html), refreshed from the network whenever online;
 *   - the built code and styles in /assets/ (their names change with every build);
 *   - 3D models, textures, pictures and reference data, refreshed in the background.
 * It never stores answers from the server (/api/, /sanctum/): accounts, saved records and AI results
 * always go straight to the network. */
const BUILD = '__BUILD__'
const ASSETS = new Set(__ASSETS__)
const SHELL = `humantwin-shell-${BUILD}`
const CODE = 'humantwin-code'
const FILES = 'humantwin-files'
const SHELL_FILES = ['/', '/manifest.webmanifest', '/brand/humantwin-mark.svg', '/brand/icon-192.png']
const SERVER = /^\/(api|sanctum|storage|broadcasting|up)(\/|$)/
const STATIC = /^\/(models|textures|data|illustrations|brand|cancer-examples)\//

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('humantwin-shell-') && name !== SHELL) await caches.delete(name)
    // Drop code from older builds; the current build's files stay.
    const code = await caches.open(CODE)
    for (const request of await code.keys()) if (!ASSETS.has(new URL(request.url).pathname)) await code.delete(request)
    await self.clients.claim()
  })())
})

function storable(request, response) {
  return response.ok && response.status === 200 && response.type === 'basic' && !request.headers.has('range')
}

async function fromNetworkFirst(request) {
  try {
    const response = await fetch(request)
    // The app is one page; only its own address is kept as the offline copy.
    const page = new URL(request.url).pathname
    if ((page === '/' || page === '/index.html') && storable(request, response)) await (await caches.open(SHELL)).put('/', response.clone())
    return response
  } catch (error) {
    const cached = await caches.match('/', { cacheName: SHELL })
    if (cached) return cached
    throw error
  }
}

async function fromCacheFirst(request) {
  const cache = await caches.open(CODE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (storable(request, response)) await cache.put(request, response.clone())
  return response
}

async function fromCacheThenRefresh(event) {
  const { request } = event
  const cache = await caches.open(FILES)
  const cached = await cache.match(request)
  const refresh = fetch(request).then(async response => {
    if (storable(request, response)) await cache.put(request, response.clone())
    return response
  })
  if (cached) { event.waitUntil(refresh.catch(() => undefined)); return cached }
  return refresh
}

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || SERVER.test(url.pathname)) return
  if (request.mode === 'navigate') { event.respondWith(fromNetworkFirst(request)); return }
  if (url.pathname.startsWith('/assets/')) { event.respondWith(fromCacheFirst(request)); return }
  if (STATIC.test(url.pathname) && !request.headers.has('range')) event.respondWith(fromCacheThenRefresh(event))
})
