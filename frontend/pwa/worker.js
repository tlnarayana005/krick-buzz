self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then(tabs =>
    tabs.length ? tabs[0].focus() : self.clients.openWindow('/')))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('krikbuzz-') && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!shell.includes(path)) return
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(path)) ?? fetch(event.request)))
})
