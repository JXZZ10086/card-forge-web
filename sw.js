/* 卡牌工坊 Service Worker
 * 策略：
 *  - 导航请求：网络优先，失败回退缓存的 index.html（离线可打开）
 *  - 静态资源（JS/CSS/字体/卡框图）：缓存优先 + 后台静默更新
 *  - 只处理同源 GET 请求
 * 所有路径基于 SW 的注册作用域，支持部署在子路径（如 GitHub Pages）
 */

const VERSION = 'cardforge-v5'
const scope = () => self.registration.scope
const abs = (path) => new URL(path, scope()).href

const SHELL = ['index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION)
      await Promise.allSettled(SHELL.map((path) => cache.add(abs(path))))
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith('cardforge-') && key !== VERSION)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // 卡查快照：网络优先。重建后的快照要能覆盖旧缓存，断网时回退到上一次的副本。
  if (url.pathname.includes('/cards/')) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request)
          if (response.ok) {
            const cache = await caches.open(VERSION)
            cache.put(request, response.clone())
          }
          return response
        } catch (err) {
          const cached = await caches.match(request)
          return cached || Response.error()
        }
      })(),
    )
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request)
          const cache = await caches.open(VERSION)
          cache.put(abs('index.html'), response.clone())
          return response
        } catch (err) {
          const cached = await caches.match(abs('index.html'))
          return cached || Response.error()
        }
      })(),
    )
    return
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION)
      const cached = await cache.match(request, { ignoreSearch: false })
      if (cached) {
        // 后台静默更新，不阻塞当前响应
        fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone())
          })
          .catch(() => {})
        return cached
      }
      try {
        const response = await fetch(request)
        if (response.ok) cache.put(request, response.clone())
        return response
      } catch (err) {
        return cached || Response.error()
      }
    })(),
  )
})
