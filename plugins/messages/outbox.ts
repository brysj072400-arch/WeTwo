import type { JourneyRef } from '../../src/shared/journey.js'
import { shallowRef, watch } from 'vue'
import { api, ApiError, isConnectionError, pluginOptions, profile, session } from '../../src/client/lib/session.js'
import { canSend, onRecovery, retryTime, retryWindow } from '../../src/client/lib/recovery.js'
import { receiptBeforeRetry, withWriteReceipt } from '../../src/client/lib/write-receipt.js'
import { firstMessages, recentMessages } from './first-page.js'
import type { Message } from './types.js'

export interface QueuedMessage {
  clientId: string
  text: string
  queuedAt: number
  attempts: number
  retryAt: number
  journey?: JourneyRef
  expired?: boolean
  checkOnly?: boolean
  needsAttention?: boolean
  limited?: boolean
  retrySince?: number
  replyTo?: Message['replyTo']
}

const queue = shallowRef<QueuedMessage[]>([])
export const queuedMessages = queue
export const confirmedMessages = shallowRef<Message[]>([])
let account: number | undefined
let timer: number | undefined
let sending: { clientId: string; controller: AbortController } | undefined

const prefix = (id: number) => `xiaowu:pending-messages:${id}`
const key = (id: number, clientId: string) => `${prefix(id)}:${clientId}`

function validEntry(value: unknown): value is Pick<QueuedMessage, 'clientId' | 'text'> {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<QueuedMessage>
  return typeof entry.clientId === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(entry.clientId) &&
    typeof entry.text === 'string' && Boolean(entry.text.trim()) && entry.text.length <= 2000
}

function restore(id: number): QueuedMessage[] {
  const entries = new Map<string, QueuedMessage>()
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const name = localStorage.key(index)
      if (!name?.startsWith(`${prefix(id)}:`)) continue
      const entry = JSON.parse(localStorage.getItem(name) ?? 'null') as QueuedMessage | null
      if (entry && validEntry(entry) && Number.isFinite(entry.queuedAt)) entries.set(entry.clientId, entry)
    }
    const legacy: unknown = JSON.parse(localStorage.getItem(prefix(id)) ?? 'null')
    if (Array.isArray(legacy)) {
      for (const entry of legacy.filter(validEntry)) {
        if (entries.has(entry.clientId)) continue
        const migrated = { ...entry, queuedAt: Date.now(), attempts: 0, retryAt: 0, checkOnly: true }
        localStorage.setItem(key(id, entry.clientId), JSON.stringify(migrated))
        entries.set(entry.clientId, migrated)
      }
      localStorage.removeItem(prefix(id))
    }
  } catch { /* Saved entries already read can still be used if storage is interrupted. */ }
  return [...entries.values()].sort((a, b) => a.queuedAt - b.queuedAt)
}

function store(id: number, entry: QueuedMessage): boolean {
  try { localStorage.setItem(key(id, entry.clientId), JSON.stringify(entry)) }
  catch { return false }
  return true
}

function remove(id: number, entry: QueuedMessage) {
  try { localStorage.removeItem(key(id, entry.clientId)) }
  catch { /* If it is restored again, the same identifier still matches its receipt. */ }
  queue.value = queue.value.filter(item => item.clientId !== entry.clientId)
  if (sending?.clientId === entry.clientId) sending.controller.abort()
}

function confirm(id: number, entry: QueuedMessage, message: Message) {
  const item = { ...message, clientId: entry.clientId }
  confirmedMessages.value = [...confirmedMessages.value.filter(current => current.id !== item.id), item].slice(-50)
  remove(id, entry)
}

export function reconcileMessages(items: Message[]) {
  if (!account || !queue.value.length) return
  const receipts = new Map(items.filter(item => item.senderId === account && item.clientId).map(item => [item.clientId, item]))
  for (const entry of queue.value) {
    const receipt = receipts.get(entry.clientId)
    if (receipt) confirm(account, entry, receipt)
  }
  schedule()
}

export function queueMessage(text: string, replyTo?: Message['replyTo'], journey?: JourneyRef): boolean {
  if (!account) return false
  const entry = { clientId: crypto.randomUUID(), text, queuedAt: Date.now(), attempts: 0, retryAt: 0, replyTo, journey }
  if (!store(account, entry)) return false
  queue.value = [...queue.value, entry]
  schedule()
  return true
}

function replaceEntry(id: number, entry: QueuedMessage, changes: Partial<QueuedMessage>) {
  if (account !== id || !queue.value.includes(entry)) return
  const updated = { ...entry, ...changes }
  try {
    if (localStorage.getItem(key(id, entry.clientId)) === null) {
      queue.value = queue.value.filter(item => item !== entry)
      return
    }
  } catch { /* Continue with the current in-memory entry. */ }
  store(id, updated)
  queue.value = queue.value.map(item => item === entry ? updated : item)
}

export function discardExpiredJourney(entry: QueuedMessage) {
  if (!account || !entry.expired || !queue.value.includes(entry)) return
  remove(account, entry)
  schedule()
}

export function retryMessage(entry: QueuedMessage) {
  if (!account || !entry.needsAttention) return
  replaceEntry(account, entry, { attempts: 0, retryAt: 0, retrySince: Date.now(), limited: false, needsAttention: false, checkOnly: false })
  schedule()
}

function wake() {
  if (account && !sending && session.value?.csrf) {
    const next = queue.value.find(item => !item.needsAttention)
    if (next && !next.limited && next.retryAt > Date.now()) replaceEntry(account, next, { retryAt: 0 })
  }
  schedule()
}

function schedule() {
  window.clearTimeout(timer)
  if (!account || !session.value?.csrf || !canSend() || sending) return
  const next = queue.value.find(entry => !entry.needsAttention)
  if (!next) return
  const id = account
  timer = window.setTimeout(() => {
    if (account === id && queue.value.includes(next) && session.value?.csrf && navigator.onLine && document.visibilityState === 'visible') {
      void deliver(id, next)
    }
  }, Math.max(0, next.retryAt - Date.now()))
}

async function deliver(id: number, entry: QueuedMessage) {
  if (!entry.checkOnly && Date.now() - (entry.retrySince ?? entry.queuedAt) >= retryWindow) {
    replaceEntry(id, entry, { needsAttention: true })
    schedule()
    return
  }
  const current = { clientId: entry.clientId, controller: new AbortController() }
  sending = current
  const receipt = `/api/messages/receipts/${entry.clientId}`
  const { signal } = current.controller
  try {
    // A lost acknowledgement can look just like a lost request. Check first.
    let item = entry.checkOnly
      ? (await api<{ item: Message | null }>(receipt, 'GET', undefined, signal)).item
      : entry.attempts > 0 ? await receiptBeforeRetry<Message>(receipt, signal) : null
    if (signal.aborted || account !== id || !queue.value.includes(entry)) return
    if (!item && !entry.checkOnly) item = await withWriteReceipt<Message>(receipt, (writeSignal, startConfirmation) => {
      startConfirmation()
      return api<Message>('/api/messages/', 'POST', {
        text: entry.text, clientId: entry.clientId, replyTo: entry.replyTo?.id, journey: entry.journey,
      }, writeSignal)
    }, signal, message => message.senderId === id, 9000)
    if (signal.aborted || account !== id || !queue.value.includes(entry)) return
    if (item) {
      confirm(id, entry, item)
      const stored = { ...item, clientId: entry.clientId }
      firstMessages.update(page => ({ ...page, items: merge(page.items, stored, 50), hasMore: page.hasMore || page.items.length === 50 }))
      recentMessages.update(page => ({ ...page, items: merge(page.items, stored, 3).reverse() }))
    } else replaceEntry(id, entry, { needsAttention: true })
  } catch (issue) {
    if (signal.aborted) return
    const status = issue instanceof ApiError ? issue.status : 0
    if (entry.journey && status === 409) {
      replaceEntry(id, entry, { needsAttention: true, expired: true })
      return
    }
    const temporary = isConnectionError(issue) || status === 429 || status >= 500
    const attempts = entry.attempts + 1
    replaceEntry(id, entry, {
      attempts, needsAttention: !temporary, limited: status === 429,
      retryAt: retryTime(attempts, status === 429),
    })
  } finally {
    if (sending === current) { sending = undefined; schedule() }
  }
}

function merge(list: Message[], item: Message, limit: number) {
  const existing = list.find(message => message.id === item.id)
  const confirmed = existing ? { ...item, ...existing } : item
  return [...list.filter(message => message.id !== item.id), confirmed].sort((a, b) => a.id - b.id).slice(-limit)
}

watch(() => pluginOptions('messages') ? profile.value?.id : undefined, id => {
  sending?.controller.abort()
  sending = undefined
  account = id
  confirmedMessages.value = []
  queue.value = id ? restore(id) : []
  schedule()
}, { immediate: true, flush: 'sync' })
watch(() => session.value?.csrf, wake)
onRecovery(wake)
window.addEventListener('offline', () => { sending?.controller.abort(); schedule() })
document.addEventListener('visibilitychange', schedule)
window.addEventListener('storage', event => {
  if (!account || !event.key?.startsWith(`${prefix(account)}:`)) return
  const restored = restore(account)
  const current = sending
  if (current && restored.some(item => item.clientId === current.clientId)) {
    const entry = queue.value.find(item => item.clientId === current.clientId)
    queue.value = restored.map(item => item.clientId === current.clientId && entry ? entry : item)
  } else {
    current?.controller.abort()
    queue.value = restored
  }
  schedule()
})
