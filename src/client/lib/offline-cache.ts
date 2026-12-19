import type { Bootstrap } from '../../shared/protocol.js'

const databaseName = 'xiaowu-local-data-v1'
const storeName = 'snapshots'
const offlineBootstrapKey = 'offline-bootstrap'
const maximumAge = 30 * 24 * 60 * 60 * 1000

interface Snapshot<T> {
  key: string
  accountId: number | null
  savedAt: number
  value: T
}

let databaseRequest: Promise<IDBDatabase> | undefined

function database(): Promise<IDBDatabase> {
  if (!('indexedDB' in window)) return Promise.reject(new Error('本机缓存不可用'))
  if (!databaseRequest) {
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, { keyPath: 'key' })
      }
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close()
        resolve(request.result)
      }
      request.onerror = () => reject(request.error ?? new Error('本机缓存打开失败'))
      request.onblocked = () => reject(new Error('本机缓存正在升级'))
    }).catch(error => {
      databaseRequest = undefined
      throw error
    })
    databaseRequest = opening
  }
  return databaseRequest
}

async function readSnapshot<T>(key: string): Promise<Snapshot<T> | undefined> {
  try {
    const db = await database()
    return await new Promise((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key)
      request.onsuccess = () => resolve(request.result as Snapshot<T> | undefined)
      request.onerror = () => reject(request.error)
    })
  } catch { return undefined }
}

async function writeSnapshot<T>(snapshot: Snapshot<T>): Promise<void> {
  try {
    const db = await database()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      transaction.objectStore(storeName).put(snapshot)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } catch { /* The app remains usable when browser storage is unavailable. */ }
}

// Use a single local slot per account. A second window must never replace an
// unfinished batch, or clear a newer one after a late network response.
export async function pendingPhotoSlot<T extends { transferId?: string; postcard?: { id: string } }>(
  accountId: number, id: string, value?: T,
): Promise<'saved' | 'busy' | 'unavailable'> {
  const key = 'account:' + accountId + ':pending-share-photo'
  try {
    const db = await database()
    return await new Promise<'saved' | 'busy'>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      const store = tx.objectStore(storeName)
      const current = store.get(key)
      let busy = false
      current.onsuccess = () => {
        const snapshot = current.result as Snapshot<T> | undefined
        if (snapshot && (snapshot.value.transferId ?? snapshot.value.postcard?.id) !== id && Date.now() - snapshot.savedAt <= maximumAge) {
          busy = true
          return
        }
        try {
          if (value) store.put({ key, accountId, savedAt: Date.now(), value })
          else store.delete(key)
        } catch { tx.abort() }
      }
      tx.oncomplete = () => resolve(busy ? 'busy' : 'saved')
      tx.onabort = () => reject(tx.error)
      tx.onerror = () => reject(tx.error)
    })
  } catch { return 'unavailable' }
}

export async function readCachedPage<T>(accountId: number, path: string): Promise<T | undefined> {
  const cached = await readSnapshot<T>(`account:${accountId}:${path}`)
  if (!cached || cached.accountId !== accountId) return undefined
  if (Date.now() - cached.savedAt > maximumAge) {
    if (path === 'pending-share-photo') {
      const value = cached.value as { transferId?: string; postcard?: { id: string } }
      const id = value?.transferId ?? value?.postcard?.id
      if (id) void pendingPhotoSlot(accountId, id)
    }
    return undefined
  }
  return cached.value
}

export function writeCachedPage<T>(accountId: number, path: string, value: T): void {
  void writeSnapshot({ key: `account:${accountId}:${path}`, accountId, savedAt: Date.now(), value })
}

export function deleteCachedPage(accountId: number, path: string): void {
  void (async () => {
    try {
      const db = await database()
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite')
        transaction.objectStore(storeName).delete(`account:${accountId}:${path}`)
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    } catch { /* Fresh server data will replace the snapshot when available. */ }
  })()
}

export function saveOfflineBootstrap(data: Bootstrap): void {
  if (!data.user) return
  const cached: Bootstrap = { ...data, csrf: null }
  void writeSnapshot({ key: offlineBootstrapKey, accountId: data.user.id, savedAt: Date.now(), value: cached })
}

export async function readOfflineBootstrap(): Promise<Bootstrap | undefined> {
  const cached = await readSnapshot<Bootstrap>(offlineBootstrapKey)
  if (!cached || !cached.value.user || cached.value.user.id !== cached.accountId || Date.now() - cached.savedAt > maximumAge) return undefined
  return { ...cached.value, csrf: null }
}

export async function clearOfflineAccount(accountId: number): Promise<void> {
  try {
    const db = await database()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)
      const prefix = `account:${accountId}:`
      const request = store.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const snapshot = cursor.value as Snapshot<unknown>
        if (snapshot.key.startsWith(prefix) || (snapshot.key === offlineBootstrapKey && snapshot.accountId === accountId)) cursor.delete()
        cursor.continue()
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } catch { /* Best effort cleanup when the browser blocks local storage. */ }
  try {
    const messagePrefix = `xiaowu:pending-messages:${accountId}`
    localStorage.removeItem(messagePrefix)
    const momentPrefix = `xiaowu:pending-moment:${accountId}`
    const draftPrefix = `xiaowu:draft:${accountId}:`
    localStorage.removeItem(momentPrefix)
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      if (key?.startsWith(`${momentPrefix}:`) || key?.startsWith(`${messagePrefix}:`) || key?.startsWith(draftPrefix)) localStorage.removeItem(key)
    }
  }
  catch { /* Session cleanup must still clear the Service Worker cache. */ }
  navigator.serviceWorker?.controller?.postMessage({ type: 'clear-account-cache', accountId })
  try { if ('caches' in window) await caches.delete('xiaowu-media-' + accountId) }
  catch { /* The worker also clears these thumbnails on logout. */ }
}

export async function clearLastOfflineAccount(): Promise<void> {
  const cached = await readSnapshot<Bootstrap>(offlineBootstrapKey)
  if (cached?.accountId) await clearOfflineAccount(cached.accountId)
}
