const CACHE = 'xiaowu-offline-v4'
const OFFLINE = '/offline.html'
const APP_SHELL = '/__xiaowu_app_shell__'
const MEDIA_CACHE_PREFIX = 'xiaowu-media-'
const MAX_CACHED_THUMBNAILS = 80
// Previews exist only in worker memory. Never persist originals or API JSON.
const previews = new Map()
const cacheEpoch = new Map()
const NAVIGATION_WAIT_MS = 100
let shellRevision = 0
let pendingShellCheck

const isAppPage = response => response?.ok && /\btext\/html\b/i.test(response.headers.get('Content-Type') ?? '')

async function cacheShell(cache, response, revision) {
  const markup = await response.clone().text()
  const assets = [...new Set([...markup.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)].map(match => match[1]))]
  if (assets.some(path => !/^\/assets\/[a-zA-Z0-9_.-]+\.(?:css|js)$/.test(path))) return
  const entry = assets.find(path => /^\/assets\/index-[\w-]+\.js$/.test(path))
  if (!entry) return
  const available = await Promise.all(assets.map(async path => {
    const url = new URL(path, self.location.origin)
    const saved = await cache.match(url.href)
    const valid = response => response?.ok && (path.endsWith('.css') ? /\btext\/css\b/i : /\b(?:java|ecma)script\b/i)
      .test(response.headers.get('Content-Type') ?? '')
    if (valid(saved)) return true
    const file = await fetch(url)
    if (!valid(file)) return false
    await cache.put(url.href, file)
    return true
  }))
  if (!available.every(Boolean) || revision !== shellRevision) return
  await cache.put(APP_SHELL, response)
  if (revision === shellRevision) return entry
}

function checkShell() {
  if (!pendingShellCheck) {
    const revision = ++shellRevision
    pendingShellCheck = (async () => {
      const response = await fetch(new Request(new URL('/', self.location.origin), { cache: 'no-cache' }))
      if (isAppPage(response)) return cacheShell(await caches.open(CACHE), response, revision)
    })().catch(() => undefined).finally(() => { pendingShellCheck = undefined })
  }
  return pendingShellCheck
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const revision = ++shellRevision
    await Promise.allSettled([
      cache.add(new Request(OFFLINE, { cache: 'reload' })),
      fetch(new Request('/', { cache: 'reload' })).then(response => isAppPage(response) && cacheShell(cache, response, revision)),
    ])
  })())
  void self.skipWaiting()
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('xiaowu-offline-') && key !== CACHE) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('message', event => {
  const message = event.data
  if (message?.type === 'clear-account-cache' && Number.isInteger(message.accountId) && message.accountId > 0) {
    const account = String(message.accountId)
    cacheEpoch.set(account, (cacheEpoch.get(account) ?? 0) + 1)
    for (const [key, entry] of previews) if (entry.account === account) previews.delete(key)
    event.waitUntil(caches.delete(MEDIA_CACHE_PREFIX + account))
  }
  if (message?.type === 'forget-photo' && Number.isInteger(message.accountId) && message.accountId > 0 &&
      typeof message.id === 'string' && /^[a-f0-9-]{36}$/.test(message.id)) {
    const account = String(message.accountId)
    cacheEpoch.set(account, (cacheEpoch.get(account) ?? 0) + 1)
    const photo = '/api/gallery/media/' + message.id + '/'
    for (const [key, entry] of previews) if (entry.account === account && new URL(key).pathname.startsWith(photo)) previews.delete(key)
    event.waitUntil((async () => {
      const cache = await caches.open(MEDIA_CACHE_PREFIX + account)
      for (const request of await cache.keys()) if (new URL(request.url).pathname.startsWith(photo)) await cache.delete(request)
    })().catch(() => {}))
  }
  if (message?.type === 'check-app-shell' && event.source) {
    event.waitUntil(checkShell().then(async entry => {
      if (!entry) return
      const saved = await (await caches.open(CACHE)).match(APP_SHELL)
      const html = await saved?.text()
      if (!html?.includes(entry)) return
      const code = html.match(/<meta\s+name=["']xiaowu-android["']\s+content=["'](\d+)["']/i)?.[1]
      event.source.postMessage({ type: 'app-shell-ready', entry, ...(code ? { androidVersion: Number(code) } : {}) })
    }).catch(() => {}))
  }
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  const packaged = /^\/api\/app-shell\/(?:messages|gallery|together|pet|settings|journal)?$/.test(url.pathname)
    && /^[1-9]\d{0,9}$/.test(url.searchParams.get('__hut_start') ?? '')
  if (event.request.mode === 'navigate' && (packaged || !url.pathname.startsWith('/api/'))) {
    // Never save the APK's fallback HTML as a remote release. Check the
    // canonical URL in the background and give an already staged update priority.
    const bundle = packaged ? Number(url.searchParams.get('__hut_start')) : 0
    if (url.searchParams.has('__hut_open') || packaged) {
      const store = caches.open(CACHE).catch(() => undefined)
      event.waitUntil(checkShell())
      event.respondWith((async () => {
        const saved = await (await store)?.match(APP_SHELL).catch(() => undefined)
        // A staged web update may supersede the installed UI, but a previous
        // Android version's saved HTML must not undo an APK upgrade.
        if (saved) {
          if (!bundle) return saved
          const markup = await saved.clone().text().catch(() => '')
          const release = markup.match(/<meta\s+name=["']xiaowu-android["']\s+content=["'](\d+)["']/i)
          if (release && Number(release[1]) >= bundle) return saved
        }
        try {
          const local = await fetch(event.request)
          if (isAppPage(local) || !saved) return local
        } catch { /* Fall back to a complete cached page if the bundle is unavailable. */ }
        return saved ?? (await (await store)?.match(OFFLINE)) ?? Response.error()
      })())
      return
    }
    const revision = ++shellRevision
    const cache = caches.open(CACHE).catch(() => undefined)
    const network = fetch(event.request).catch(() => undefined)
    const verified = network.then(async response => {
      if (!isAppPage(response)) return undefined
      const store = await cache
      return !store || await cacheShell(store, response.clone(), revision) ? response : undefined
    }).catch(() => undefined)
    event.waitUntil(verified.then(() => {}))
    event.respondWith((async () => {
      const store = await cache
      const saved = await store?.match(APP_SHELL).catch(() => undefined)
      if (!saved) {
        const response = await network
        return isAppPage(response) ? response : (await store?.match(OFFLINE)) ?? response ?? Response.error()
      }
      let timer
      try {
        const budget = new Promise(resolve => { timer = setTimeout(resolve, NAVIGATION_WAIT_MS) })
        return (await Promise.race([verified, budget])) ?? saved
      } finally { clearTimeout(timer) }
    })())
    return
  }
  if (url.pathname.startsWith('/assets/')) {
    const cache = caches.open(CACHE).catch(() => undefined)
    const cached = cache.then(store => store?.match(event.request)).catch(() => undefined)
    const network = cached.then(response => response ? undefined : fetch(event.request))
    event.waitUntil(network.then(async response => {
      if (!response?.ok) return
      const copy = response.clone()
      await (await cache)?.put(event.request, copy)
    }).catch(() => {}))
    event.respondWith(cached.then(async response => response ?? await network))
    return
  }
  if (url.pathname.startsWith('/api/gallery/media/')) {
    const account = url.searchParams.get('cacheUser')
    if (!account || !/^[1-9]\d*$/.test(account) || event.request.headers?.has('Range')) return
    const epoch = cacheEpoch.get(account)
    const cacheName = MEDIA_CACHE_PREFIX + account
    const remember = response => response.status === 200 && response.headers.get('Content-Type')?.startsWith('image/')
    if (/\/preview$/.test(url.pathname)) {
      const previous = previews.get(url.href)
      if (previous && Date.now() - previous.at < 10 * 60_000) {
        event.respondWith(Promise.resolve(new Response(previous.bytes, { headers: previous.headers })))
        return
      }
      previews.delete(url.href)
      const network = fetch(event.request)
      event.waitUntil(network.then(async response => {
        const length = Number(response.headers.get('Content-Length'))
        if (!remember(response) || !(length > 0 && length <= 1024 * 1024)) return
        const bytes = await response.clone().arrayBuffer()
        if (bytes.byteLength !== length || cacheEpoch.get(account) !== epoch) return
        previews.set(url.href, { account, at: Date.now(), bytes, headers: response.headers })
        while (previews.size > 8) previews.delete(previews.keys().next().value)
      }).catch(() => {}))
      event.respondWith(network.catch(async () => {
        const saved = await caches.open(cacheName).catch(() => undefined)
        const thumb = url.href.replace('/preview?', '/thumb?')
        return (await saved?.match(thumb)) ?? (await saved?.match(thumb.replace('/thumb?', '/thumb-jpeg?'))) ?? Response.error()
      }))
      return
    }
    if (!/\/(?:thumb|thumb-jpeg)$/.test(url.pathname)) return
    const store = caches.open(cacheName).catch(() => undefined)
    const retry = url.searchParams.has('retry')
    url.searchParams.delete('retry')
    const cached = store.then(cache => retry ? undefined : cache?.match(url.href)).catch(() => undefined)
    const network = cached.then(hit => hit ? undefined : fetch(event.request))
    event.waitUntil(network.then(async response => {
      if (!response || !remember(response)) return
      const copy = response.clone()
      const cache = await store
      if (!cache || cacheEpoch.get(account) !== epoch) return
      await cache.put(url.href, copy)
      const keys = await cache.keys()
      while (keys.length > MAX_CACHED_THUMBNAILS) await cache.delete(keys.shift())
    }).catch(() => {}))
    event.respondWith(cached.then(async hit => hit ?? await network))
  }
})

self.addEventListener('push', event => {
  let test = false
  try { test = event.data?.json()?.kind === 'test' } catch { /* Show the generic notice if the payload is unavailable. */ }
  event.waitUntil(self.registration.showNotification('我们的小屋', {
    body: test ? '留言通知测试成功。' : '收到一条新留言。',
    tag: test ? 'xiaowu-push-test' : 'xiaowu-messages',
    icon: '/icon-192.png',
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const target = new URL('/messages', self.location.origin).href
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const messages = pages.find(page => page.url === target)
    if (messages) await messages.focus()
    else await self.clients.openWindow(target)
  })())
})
