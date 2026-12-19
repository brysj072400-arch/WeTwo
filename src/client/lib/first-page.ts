import { watch } from 'vue'
import type { LiveTopic } from '../../shared/protocol.js'
import { onLiveChange } from './live-updates.js'
import { profile, readApi, session } from './session.js'
import { deleteCachedPage, readCachedPage, writeCachedPage } from './offline-cache.js'

// Keep a small in-memory page for quick tab switches and persist the last page per account.
export function firstPage<T>(url: string, topic: LiveTopic) {
  let snapshot: { data: T; expires: number; reuseUntil: number } | undefined
  let pending: Promise<T> | undefined
  let controller: AbortController | undefined
  let revision = 0
  let cacheGeneration = 0
  let forceNetwork = false
  const listeners = new Set<(data: T) => void>()
  const errorListeners = new Set<(issue: unknown) => void>()

  function reset() {
    snapshot = undefined
    revision++
    controller?.abort()
    controller = undefined
    pending = undefined
    cacheGeneration++
  }

  watch(() => profile.value?.id, () => {
    reset()
    forceNetwork = false
  }, { flush: 'sync' })
  onLiveChange(topic, () => {
    if (snapshot) snapshot.reuseUntil = 0
    revision++
  })

  function fetchPage(prefetch: boolean): Promise<T> {
    if (pending) return pending
    const accountId = profile.value?.id
    const requestRevision = revision
    const generation = cacheGeneration
    const request = new AbortController()
    controller = request
    const result = readApi<T>(url, request.signal).then(data => {
      if (request.signal.aborted || generation !== cacheGeneration || profile.value?.id !== accountId) {
        throw new DOMException('Page was replaced', 'AbortError')
      }
      if (requestRevision !== revision) {
        // Never resolve a caller with a response started before an invalidation.
        if (controller === request) {
          controller = undefined
          pending = undefined
        }
        if (!navigator.onLine && snapshot) return snapshot.data
        return fetchPage(false)
      }
      if (profile.value) {
        const now = Date.now()
        snapshot = { data, expires: now + 5 * 60_000, reuseUntil: prefetch ? now + 3_000 : 0 }
        forceNetwork = false
        if (profile.value.id === accountId && accountId) writeCachedPage(accountId, url, data)
        listeners.forEach(listener => listener(data))
      }
      return data
    }).finally(() => {
      if (controller === request) {
        controller = undefined
        pending = undefined
      }
    })
    pending = result
    return result
  }

  function refreshInBackground(): void {
    const generation = cacheGeneration
    const accountId = profile.value?.id
    void fetchPage(false).catch(issue => {
      if (generation === cacheGeneration && profile.value?.id === accountId) errorListeners.forEach(listener => listener(issue))
    })
  }

  return {
    peek() {
      if (snapshot && snapshot.expires > Date.now()) return snapshot.data
    },
    prepare() {
      if (!profile.value || !navigator.onLine || (snapshot && snapshot.reuseUntil > Date.now())) return
      void fetchPage(true).catch(() => {})
    },
    async read(force = false): Promise<T> {
      const accountId = profile.value?.id
      if (force && snapshot) snapshot.reuseUntil = 0
      if (forceNetwork) {
        if (pending) return pending
        forceNetwork = false
        return fetchPage(false)
      }
      if (snapshot && snapshot.expires > Date.now()) {
        if (snapshot.reuseUntil > Date.now()) {
          snapshot.reuseUntil = 0
          return snapshot.data
        }
        if (!navigator.onLine) return snapshot.data
        return fetchPage(false)
      }
      if (accountId) {
        const before = revision
        const generation = cacheGeneration
        const cached = await readCachedPage<T>(accountId, url)
        if (profile.value?.id !== accountId || generation !== cacheGeneration) throw new DOMException('Page was replaced', 'AbortError')
        if (snapshot) return snapshot.data
        if (before !== revision && navigator.onLine) return fetchPage(false)
        if (profile.value?.id === accountId && cached !== undefined) {
          const now = Date.now()
          snapshot = { data: cached, expires: now + 5 * 60_000, reuseUntil: 0 }
          if (navigator.onLine && !pending) refreshInBackground()
          return cached
        }
      }
      if (pending) return pending
      if (!navigator.onLine) throw new Error('当前离线，尚无可用的本机快照')
      return fetchPage(false)
    },
    subscribe(listener: (data: T) => void, onError?: (issue: unknown) => void) {
      listeners.add(listener)
      if (onError) errorListeners.add(onError)
      return () => {
        listeners.delete(listener)
        if (onError) errorListeners.delete(onError)
      }
    },
    update(change: (data: T) => T) {
      if (snapshot) {
        snapshot = { ...snapshot, data: change(snapshot.data), reuseUntil: 0 }
        const accountId = profile.value?.id
        if (accountId) writeCachedPage(accountId, url, snapshot.data)
        listeners.forEach(listener => listener(snapshot?.data as T))
      }
      revision++
    },
    invalidate() {
      reset()
      forceNetwork = true
      const accountId = profile.value?.id
      if (accountId) deleteCachedPage(accountId, url)
    },
  }
}
