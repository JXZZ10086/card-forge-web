/* HSDou Service Worker
 * 策略：
 *  - 版本号由构建期自动注入（cardforge-4e194a3d05），每次发版自动淘汰旧 CacheStorage，不再靠手改
 *  - 导航请求（index.html）：强制 cache:'no-cache' 网络优先，绕过 GitHub Pages max-age=600 强缓存，
 *    彻底杜绝老 index.html 引用已删除的旧哈希 chunk 导致白屏或抽屉点不动
 *  - 带哈希的 /assets/* 静态资源：校验 MIME（防止把 HTML 404 当 JS 缓存）后 Cache-First
 *  - 卡查/社区 /cards/* 快照：网络优先，断网回退缓存
 *  - 只处理同源 GET 请求；所有路径基于注册 scope，兼容子路径部署
 */

const RAW_VERSION = 'cardforge-4e194a3d05'
const VERSION = RAW_VERSION.startsWith('__') ? 'cardforge-v6' : RAW_VERSION
const scope = () => self.registration.scope
const abs = (path) => new URL(path, scope()).href

const SHELL = [
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'share/qr-site.png',
  'share/qr-app.png',
]

function isValidAssetResponse(pathname, response) {
  if (!response || !response.ok) return false
  const ct = (response.headers.get('content-type') || '').toLowerCase()
  if (pathname.endsWith('.js') && !ct.includes('javascript') && !ct.includes('ecmascript')) return false
  if (pathname.endsWith('.css') && !ct.includes('css')) return false
  if (pathname.endsWith('.json') && !ct.includes('json')) return false
  return true
}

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

  // 卡查与社区快照：网络优先 + 绕过 HTTP 强缓存
  if (url.pathname.includes('/cards/')) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request, { cache: 'no-cache' })
          if (isValidAssetResponse(url.pathname, response)) {
            const cache = await caches.open(VERSION)
            cache.put(request, response.clone())
          }
          return response
        } catch {
          const cached = await caches.match(request)
          return cached || Response.error()
        }
      })(),
    )
    return
  }

  // 导航请求（index.html）：强制向源站校验（绕过 GitHub Pages max-age=600），断网才退回缓存
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request, { cache: 'no-cache' })
          if (response.ok) {
            const cache = await caches.open(VERSION)
            cache.put(abs('index.html'), response.clone())
          }
          return response
        } catch {
          const cached = await caches.match(abs('index.html'))
          return cached || Response.error()
        }
      })(),
    )
    return
  }

  // 带内容哈希的构建资产（/assets/*）：内容不可变，缓存优先且严格校验 MIME
  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(VERSION)
        const cached = await cache.match(request, { ignoreSearch: false })
        if (cached && isValidAssetResponse(url.pathname, cached)) return cached
        try {
          const response = await fetch(request)
          if (isValidAssetResponse(url.pathname, response)) cache.put(request, response.clone())
          return response
        } catch {
          return cached || Response.error()
        }
      })(),
    )
    return
  }

  // 其他同源资源（manifest / icons 等）：网络优先，离线回退缓存
  event.respondWith(
    (async () => {
      try {
        const response = await fetch(request, { cache: 'no-cache' })
        if (response.ok) {
          const cache = await caches.open(VERSION)
          cache.put(request, response.clone())
        }
        return response
      } catch {
        const cached = await caches.match(request)
        return cached || Response.error()
      }
    })(),
  )
})
