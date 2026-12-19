import { shallowRef, watch } from 'vue'
import { api, ApiError, isConnectionError, pluginOptions, profile, session } from '../../src/client/lib/session.js'
import { messageOf } from '../../src/client/lib/ui.js'
import { canSend, onRecovery, retryTime, retryWindow } from '../../src/client/lib/recovery.js'
import { receiptBeforeRetry, withWriteReceipt } from '../../src/client/lib/write-receipt.js'
import { unpackDrawing } from './drawing.js'
import { momentKinds, type Moment, type MomentKind } from './types.js'

export const momentPath = '/api/together/moments'
export const activityPath = momentPath + '?limit=12&order=activity'
export const momentId = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export type MomentDraft = { id: string; kind: MomentKind; text: string; drawing?: string; photoId?: string; reply?: boolean; original?: Moment }
export type QueuedMoment = MomentDraft & { queuedAt: number; attempts: number; retryAt: number; blocked?: string; limited?: boolean; paused?: boolean; retrySince?: number }
const queue = shallowRef<QueuedMoment[]>([])
export const queuedMoments = queue
export const confirmedMoment = shallowRef<Moment>()
let account: number | undefined
let timer: number | undefined
let inFlight: { id: string; request: AbortController } | undefined

const storagePrefix = (id: number) => `xiaowu:pending-moment:${id}`
const storageKey = (id: number, cardId: string) => `${storagePrefix(id)}:${cardId}`

function decode(value: string | null): QueuedMoment | undefined {
  try {
    const card = JSON.parse(value ?? 'null') as QueuedMoment | null
    if (!card || typeof card.id !== 'string' || !momentId.test(card.id) || !momentKinds.includes(card.kind) ||
      typeof card.text !== 'string' || card.text.length > 600) return
    if (card.drawing !== undefined && !unpackDrawing(card.drawing).length) return
    if (!card.text.trim() && (card.reply || card.kind !== 'memory' || !card.photoId || !momentId.test(card.photoId))) return
    return { ...card, queuedAt: card.queuedAt ?? Date.now(), attempts: card.attempts ?? 0, retryAt: card.retryAt ?? 0 }
  } catch { return undefined }
}

function restore(id: number): QueuedMoment[] {
  const cards: QueuedMoment[] = []
  try {
    const prefix = storagePrefix(id)
    const previous = decode(localStorage.getItem(prefix))
    if (previous) {
      const key = storageKey(id, previous.id)
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(previous))
      localStorage.removeItem(prefix)
    }
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(`${prefix}:`)) continue
      const card = decode(localStorage.getItem(key))
      if (card) cards.push(card)
    }
  } catch { /* The app can still display cards from the server. */ }
  return cards.sort((a, b) => a.queuedAt - b.queuedAt)
}

function setInMemory(id: string, card?: QueuedMoment) {
  queue.value = queue.value.filter(item => item.id !== id).concat(card ? [card] : []).sort((a, b) => a.queuedAt - b.queuedAt)
}

function save(id: number, card: QueuedMoment): boolean {
  try { localStorage.setItem(storageKey(id, card.id), JSON.stringify(card)) }
  catch { return false }
  setInMemory(card.id, card)
  return true
}

function remove(id: number, cardId: string) {
  try { localStorage.removeItem(storageKey(id, cardId)) }
  catch { /* The original identifier remains safe to reconcile on the next launch. */ }
  setInMemory(cardId)
}

function matches(sent: MomentDraft, card: Moment, id: number) {
  return sent.id === card.id && (sent.reply
    ? card.authorId !== id && card.response === sent.text && (card.replyDrawing ?? null) === (sent.drawing ?? null)
    : card.authorId === id && card.kind === sent.kind && card.text === sent.text && (card.drawing ?? null) === (sent.drawing ?? null) && card.photoId === (sent.photoId ?? null))
}

export function reconcileMoments(cards: Moment[]) {
  const id = account
  if (!id) return
  let changed = false
  for (const sent of queue.value) {
    if (!cards.some(card => matches(sent, card, id))) continue
    remove(id, sent.id)
    changed = true
    if (inFlight?.id === sent.id) inFlight.request.abort()
  }
  if (changed) schedule()
}

export function queueMoment(draft: MomentDraft): boolean {
  if (!account || account !== profile.value?.id || !pluginOptions('together') || queue.value.some(item => item.id === draft.id)) return false
  if (!save(account, { ...draft, queuedAt: Date.now(), attempts: 0, retryAt: 0 })) return false
  schedule()
  return true
}

export function momentNeedsRetry(card: QueuedMoment) {
  return Boolean(card.paused && !card.blocked)
}

export function retryMoment(card: QueuedMoment) {
  if (!account || !momentNeedsRetry(card)) return
  const next = { ...card, attempts: 0, retryAt: 0, paused: false, limited: false, retrySince: Date.now() }
  if (!save(account, next)) setInMemory(next.id, next)
  schedule()
}

export function dismissRejectedMoment(card: QueuedMoment) {
  if (account && card.blocked) remove(account, card.id)
}

function resumeAfterReconnect() {
  const now = Date.now()
  for (const card of queue.value) {
    if (!card.blocked && !card.paused && !card.limited && card.retryAt > now && inFlight?.id !== card.id) {
      setInMemory(card.id, { ...card, retryAt: 0 })
    }
  }
  schedule()
}

function schedule() {
  window.clearTimeout(timer)
  if (!account || !session.value?.csrf || !canSend() || inFlight) return
  const ready = queue.value.filter(card => !card.blocked && !momentNeedsRetry(card))
  if (!ready.length) return
  const nextAt = Math.min(...ready.map(card => card.retryAt))
  timer = window.setTimeout(() => {
    const card = ready.find(item => item.retryAt <= Date.now() && queue.value.includes(item))
    if (card && account && session.value?.csrf && navigator.onLine && document.visibilityState === 'visible') void deliver(account, card)
    else schedule()
  }, Math.max(0, nextAt - Date.now()))
}

async function deliver(id: number, sent: QueuedMoment) {
  if (Date.now() - (sent.retrySince ?? sent.queuedAt) >= retryWindow) {
    const paused = { ...sent, paused: true }
    if (!save(id, paused)) setInMemory(sent.id, paused)
    schedule()
    return
  }
  const current = { id: sent.id, request: new AbortController() }
  inFlight = current
  const path = `${momentPath}/${sent.id}`
  try {
    const receipt = sent.attempts ? await receiptBeforeRetry<Moment>(path, current.request.signal) : null
    if (current.request.signal.aborted || account !== id || !queue.value.includes(sent)) return
    const card = receipt && matches(sent, receipt, id) ? receipt : await withWriteReceipt<Moment>(path, (signal, confirm) => {
      confirm()
      return sent.reply
        ? api<Moment>(`${path}/reply`, 'PUT', { text: sent.text, drawing: sent.drawing }, signal)
        : api<Moment>(momentPath, 'POST', { id: sent.id, kind: sent.kind, text: sent.text, drawing: sent.drawing, photoId: sent.photoId }, signal)
    }, current.request.signal, item => matches(sent, item, id))
    if (account !== id || !queue.value.includes(sent)) return
    confirmedMoment.value = card
    remove(id, sent.id)
  } catch (issue) {
    if (current.request.signal.aborted || account !== id || !queue.value.includes(sent)) return
    const attempts = sent.attempts + 1
    const temporary = isConnectionError(issue) || (issue instanceof ApiError && (issue.status === 429 || issue.status >= 500))
    const limited = issue instanceof ApiError && issue.status === 429
    const next = temporary
      ? { ...sent, attempts, limited, retryAt: retryTime(attempts, limited) }
      : { ...sent, blocked: messageOf(issue) }
    if (!save(id, next)) setInMemory(next.id, next)
  } finally {
    if (inFlight === current) { inFlight = undefined; schedule() }
  }
}

watch(() => pluginOptions('together') ? profile.value?.id : undefined, id => {
  inFlight?.request.abort()
  inFlight = undefined
  account = id
  confirmedMoment.value = undefined
  queue.value = id ? restore(id) : []
  resumeAfterReconnect()
}, { immediate: true, flush: 'sync' })
watch(() => session.value?.csrf, resumeAfterReconnect)
onRecovery(resumeAfterReconnect)
window.addEventListener('offline', () => {
  inFlight?.request.abort()
  schedule()
})
document.addEventListener('visibilitychange', schedule)
window.addEventListener('storage', event => {
  if (!account || !event.key?.startsWith(`${storagePrefix(account)}:`)) return
  const id = event.key.slice(storagePrefix(account).length + 1)
  setInMemory(id, decode(event.newValue))
  if (!event.newValue && inFlight?.id === id) inFlight.request.abort()
  schedule()
})
