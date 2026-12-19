<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Bell, Check, ChevronUp, Clock3, Heart, MapPinCheck, Reply, RotateCcw, Search, MessageCircle, MoreHorizontal, Trash2, X } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import { still } from '../../src/client/lib/atmosphere.js'
import Modal from '../../src/client/components/Modal.vue'
import PushSettings from './PushSettings.vue'
import { api, companion, pluginOptions, profile, session, timeZone, unread } from '../../src/client/lib/session.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { inAndroidApp, sendToAndroid } from '../../src/client/lib/android.js'
import { displayDay, displayTime, messageOf, notify, useConnection } from '../../src/client/lib/ui.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { calendarDay } from '../../src/shared/protocol.js'
import { takeContinuation } from './continuation.js'
import { firstMessages, recentMessages } from './first-page.js'
import type { Message, MessageList } from './types.js'
import { journeySteps } from '../../src/shared/journey.js'
import { confirmedMessages, discardExpiredJourney, queuedMessages, queueMessage, reconcileMessages, retryMessage, type QueuedMessage } from './outbox.js'

const options = pluginOptions<{ pollSeconds: number; editMinutes: number; recallMinutes: number }>('messages')
const thread = ref<HTMLElement>()
const composer = ref<HTMLTextAreaElement>()
const online = useConnection()
const initialPage = firstMessages.peek()
const initialItems = initialPage?.items ?? recentMessages.peek()?.items ?? []
const items = ref<Message[]>(initialItems.slice().sort((a, b) => a.id - b.id))
const hasMore = ref(initialPage?.hasMore ?? false)
const awayFromLatest = ref(false)
const messageById = computed(() => new Map(items.value.map(item => [item.id, item])))
const draftKey = 'message'
const ownId = profile.value?.id
const continuation = ref(takeContinuation(ownId))
const followUpKey = 'follow-up:' + continuation.value?.id
const followUpText = ref(continuation.value ? readDraft<string>(ownId, followUpKey) ?? '' : '')
const quotedLine = computed(() => continuation.value ? '「' + continuation.value.quote + '」\n' : '')
watch(followUpText, text => {
  if (continuation.value && profile.value?.id === ownId) writeDraft(ownId, followUpKey, text || undefined)
}, { flush: 'sync' })
watch(() => Boolean(pluginOptions('together')), enabled => { if (!enabled) continuation.value = undefined })
const savedDraft = readDraft<{ text: string; reply?: Message['replyTo'] }>(ownId, draftKey)
const draft = ref(savedDraft?.text ?? '')
const reply = ref<Message['replyTo']>(savedDraft?.reply)
const composerText = computed({
  get: () => continuation.value ? followUpText.value : draft.value,
  set: (text: string) => {
    if (continuation.value) followUpText.value = text
    else draft.value = text
  },
})
watch([draft, reply], ([text, reply]) => { writeDraft(ownId, draftKey, text || reply ? { text, reply } : undefined) }, { flush: 'sync' })
const searchOpen = ref(false)
const searchText = ref('')
const results = ref<Message[]>([])
const searchMore = ref(false)
const searchBusy = ref(false)
const searchError = ref('')
const searchDone = ref(false)
let searchRequest: AbortController | undefined
let searchTimer = 0
const thanksOpen = ref(false)
const pushOpen = ref(false)
const route = useRoute()
const router = useRouter()
const checkInOpen = computed(() => route.query.checkIn === '1')
const checkInSending = ref(false)
const checkInError = ref('')
const travelReplies = ['路上注意安全。', '慢慢来，到了再聊。']
const checkInChoices = [
  { text: journeySteps.home.text, replies: ['到家就好，晚安。', '早点休息，明天见。'] },
  { text: journeySteps.arrived.text, replies: ['到了就好。', '先歇一会儿，晚点聊。'] },
  { text: journeySteps.leaving.text, replies: travelReplies },
  { text: journeySteps.travelling.text, replies: travelReplies },
  { text: '我先忙一会儿，忙完再找你。', replies: ['好，你先忙。', '等你有空再聊。'] },
]
const replyOptions = ref<HTMLDivElement | null>(null)
const replySuggestions = computed(() => {
  const quote = reply.value
  if (!quote || quote.senderId === ownId) return []
  return checkInChoices.find(choice => choice.text === quoteText(quote))?.replies ?? []
})
const canFillReply = computed(() => !draft.value.trim() || replySuggestions.value.includes(draft.value))
watch(checkInOpen, () => { checkInError.value = '' })
function closeCheckIn() { void router.replace('/messages') }
async function sendCheckIn(text: string) {
  if (checkInSending.value || !checkInOpen.value) return
  if (!queueMessage(text)) {
    checkInError.value = '暂时存不到这台手机，可以稍后再试。'
    return
  }
  checkInSending.value = true
  try { await router.replace('/messages'); await nextTick(); goBottom() }
  finally { checkInSending.value = false }
}
function openNotifications() {
  if (!sendToAndroid('notifications')) pushOpen.value = true
}
const writingPrompt = ref('')
const thanksPrompts = [
  { label: '谢谢一个小举动', start: '今天你做了哪件小事，让我觉得被照顾到了？' },
  { label: '夸一个具体的地方', start: '我注意到你当时是怎么做的。这让我很欣赏你，因为……' },
  { label: '一起回味一个瞬间', start: '我还记得我们一起……那一刻我特别喜欢的是……' },
]
const loading = ref(!initialPage && !initialItems.length)
const older = ref(false)
const error = ref('')
const sendError = ref('')
const changed = ref<Message | null>(null)
const editText = ref('')
const editing = ref(false)
const windowHeight = ref<number>()
const keyboard = ref(false)
let heightBeforeFocus = 0
let refreshInFlight = false
let refreshQueued = false
let firstLoad = true
let active = true
let observer: IntersectionObserver | undefined
let stopPageUpdates = () => {}
let readTimer: number | undefined
const marked = new Set<number>()
const visible = new Set<number>()

const waitingForNetwork = computed(() => !online.value || !session.value?.csrf)
const rows = computed(() => {
  const received = new Set(items.value.map(item => item.clientId))
  const serverRows: { item: Message; pending?: QueuedMessage }[] = items.value.map(item => ({ item }))
  const localRows: typeof serverRows = queuedMessages.value.filter(entry => !received.has(entry.clientId)).map(pending => ({
    pending,
    item: {
      id: 0, clientId: pending.clientId, senderId: profile.value?.id ?? 0,
      text: pending.text, createdAt: pending.queuedAt, readAt: null, editedAt: null, deletedAt: null, replyTo: pending.replyTo,
    },
  }))
  let previousDay = ''
  let previous: Message | undefined
  return [...serverRows, ...localRows].map(row => {
    const day = calendarDay(new Date(row.item.createdAt), timeZone.value)
    const divider = day !== previousDay ? day : undefined
    const continuation = !divider && previous?.senderId === row.item.senderId && row.item.createdAt - previous.createdAt <= 2 * 60_000
    previousDay = day
    previous = row.item
    return { ...row, divider, continuation }
  })
})

// The latest bubble gets one short entrance. Its key survives the server receipt.
const keyOf = (message: Message) => message.clientId ? 'client-' + message.clientId : 'saved-' + message.id
const arriving = ref('')
let arrivalTimer: number | undefined
let readyForIncoming = false
watch(rows, (next, previous) => {
  const tail = next.at(-1)
  if (!tail || still.value || document.hidden || tail.item.deletedAt) return
  const key = keyOf(tail.item)
  if (previous.some(row => keyOf(row.item) === key)) return
  if (!tail.pending && (!readyForIncoming || older.value || awayFromLatest.value ||
    tail.item.id <= (previous.at(-1)?.item.id ?? 0) || tail.item.senderId === ownId)) return
  arriving.value = key
  window.clearTimeout(arrivalTimer)
  arrivalTimer = window.setTimeout(() => { arriving.value = '' }, 405)
})
function nameOf(senderId: number) { return senderId === ownId ? profile.value?.name : companion.value?.name }
function quoteText(quote: NonNullable<Message['replyTo']>) {
  const source = messageById.value.get(quote.id)
  if (source) return source.deletedAt ? '原留言已撤回' : source.text
  return quote.text ?? '原留言已撤回'
}
async function replyTo(item: Message) {
  continuation.value = undefined
  reply.value = { id: item.id, senderId: item.senderId, text: item.text.slice(0, 120) }
  changed.value = null
  searchOpen.value = false
  await nextTick()
  if (replyOptions.value && canFillReply.value) {
    replyOptions.value.querySelector('button')?.focus()
  } else {
    composer.value?.focus()
  }
}
function fillReply(text: string) {
  if (!canFillReply.value) return
  draft.value = text
  sendError.value = ''
}

async function search(append = false) {
  const q = searchText.value.trim()
  if (!q || (append && searchBusy.value)) return
  searchRequest?.abort()
  const request = new AbortController()
  searchRequest = request
  searchBusy.value = true
  searchError.value = ''
  const query = new URLSearchParams({ q })
  const before = append ? results.value.at(-1)?.id : undefined
  if (before) query.set('before', String(before))
  try {
    const page = await api<Pick<MessageList, 'items' | 'hasMore'>>('/api/messages/search?' + query, 'GET', undefined, request.signal)
    if (request.signal.aborted) return
    results.value = append ? [...results.value, ...page.items] : page.items
    searchMore.value = page.hasMore
    searchDone.value = true
  } catch (issue) { if (!request.signal.aborted) searchError.value = messageOf(issue) }
  finally { if (searchRequest === request) searchBusy.value = false }
}
watch([searchText, searchOpen], ([q, open]) => {
  window.clearTimeout(searchTimer)
  searchRequest?.abort()
  results.value = []
  searchMore.value = false
  searchBusy.value = false
  searchError.value = ''
  searchDone.value = false
  if (open && q.trim()) searchTimer = window.setTimeout(() => { void search() }, 240)
})

function apply(messages: Message[]) {
  const combined = new Map(items.value.map(item => [item.id, item]))
  for (const message of messages) {
    const previous = combined.get(message.id)
    if (previous?.deletedAt && !message.deletedAt) continue
    if (!message.deletedAt && (previous?.editedAt ?? 0) > (message.editedAt ?? 0)) continue
    combined.set(message.id, {
      ...message, clientId: message.clientId ?? previous?.clientId,
      readAt: message.readAt ?? previous?.readAt ?? null,
    })
  }
  items.value = Array.from(combined.values()).sort((a, b) => a.id - b.id)
  reconcileMessages(messages)
}
watch(confirmedMessages, messages => {
  const latest = messages.at(-1)
  if (latest && !items.value.some(item => item.id === latest.id)) apply([latest])
})
let swipe: { id: number; x: number; y: number; element: HTMLElement; distance: number } | undefined
const highlighted = ref<number>()
let highlightTimer: number | undefined
function cancelSwipe() {
  if (!swipe) return
  swipe.element.style.removeProperty('--reply-shift')
  swipe.element.classList.remove('swiping', 'can-reply')
  swipe = undefined
}
function beginSwipe(event: TouchEvent, item: Message) {
  cancelSwipe()
  if (!item.id || item.deletedAt || event.touches.length !== 1 || (event.target as Element).closest('button, a')) return
  const touch = event.touches[0]
  if (touch.clientX < 24 || touch.clientX > innerWidth - 24) return
  swipe = { id: item.id, x: touch.clientX, y: touch.clientY, element: event.currentTarget as HTMLElement, distance: 0 }
}
function moveSwipe(event: TouchEvent) {
  if (!swipe) return
  if (event.touches.length !== 1) { cancelSwipe(); return }
  const x = event.touches[0].clientX - swipe.x
  const y = Math.abs(event.touches[0].clientY - swipe.y)
  if (x < -8 || y > Math.max(12, x * .6)) { cancelSwipe(); return }
  if (x < 8 && !swipe.distance) return
  swipe.distance = Math.max(0, x)
  swipe.element.classList.add('swiping')
  swipe.element.classList.toggle('can-reply', x >= 58)
  swipe.element.style.setProperty('--reply-shift', Math.min(54, swipe.distance * .72) + 'px')
}
function finishSwipe(item: Message) {
  const shouldReply = swipe?.id === item.id && swipe.distance >= 58 && !item.deletedAt
  cancelSwipe()
  if (shouldReply) void replyTo(item)
}
async function locateMessage(id: number) {
  searchOpen.value = false
  await nextTick()
  if (!active || !thread.value) return
  const target = thread.value.querySelector<HTMLElement>('[data-message-id="' + id + '"]')
  if (!target) {
    const source = await api<MessageList>('/api/messages/?before=' + (id + 1)).catch(() => null)
    if (!active) return
    const item = source?.items.find(entry => entry.id === id)
    if (item) {
      original.value = item
      return
    }
    notify(new Error('暂时找不到原留言，请稍后再试。'))
    return
  }
  target.scrollIntoView({ block: 'center', behavior: still.value ? 'auto' : 'smooth' })
  highlighted.value = id
  window.clearTimeout(highlightTimer)
  highlightTimer = window.setTimeout(() => { highlighted.value = undefined }, 1600)
}
const original = ref<Message>()
function atBottom() {
  const node = thread.value
  return node && node.scrollHeight - node.scrollTop - node.clientHeight < 90
}
function goBottom() { if (thread.value) thread.value.scrollTop = thread.value.scrollHeight; awayFromLatest.value = false }
function observeVisible() {
  observer?.disconnect()
  visible.clear()
  if (!thread.value || document.visibilityState !== 'visible') return
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const id = Number((entry.target as HTMLElement).dataset.messageId)
      if (entry.isIntersecting) visible.add(id)
      else visible.delete(id)
    }
    window.clearTimeout(readTimer)
    if (visible.size) readTimer = window.setTimeout(() => { void markSeen() }, 400)
  }, { root: thread.value, threshold: 0.12 })
  for (const element of thread.value.querySelectorAll<HTMLElement>('[data-unread="true"]')) observer.observe(element)
}
async function markSeen() {
  if (document.visibilityState !== 'visible') return
  const ids = Array.from(visible).filter(id => !marked.has(id)).slice(0, 50)
  if (!ids.length) return
  for (const id of ids) marked.add(id)
  try {
    const receipt = await api<{ readAt: number; unread: number }>('/api/messages/read', 'POST', { ids })
    if (!active) return
    const markRead = (messages: Message[]) => messages.map(item => ids.includes(item.id) ? { ...item, readAt: receipt.readAt } : item)
    firstMessages.update(page => ({ ...page, items: markRead(page.items), unread: receipt.unread }))
    recentMessages.update(page => ({ items: markRead(page.items), unread: receipt.unread }))
    items.value = markRead(items.value)
    unread.value = receipt.unread
  } catch {
    for (const id of ids) marked.delete(id)
  }
}
function refreshWhenReady() {
  if (refreshQueued) void refresh()
}
async function refresh(force = false) {
  if (!active) return
  if (refreshInFlight || older.value || editing.value) {
    refreshQueued = true
    return
  }
  refreshInFlight = true
  refreshQueued = false
  const snap = firstLoad || atBottom()
  firstLoad = false
  try {
    const data = await firstMessages.read(force)
    if (!active) return
    if (older.value || editing.value) {
      refreshQueued = true
      return
    }
    unread.value = data.unread
    if (items.value.length <= 50) hasMore.value = data.hasMore
    apply(data.items)
    error.value = ''
  } catch (issue) { if (active) error.value = messageOf(issue) }
  finally {
    loading.value = false
    await nextTick()
    if (active) {
      readyForIncoming = true
      if (snap && !awayFromLatest.value) goBottom()
      observeVisible()
    }
    refreshInFlight = false
    refreshWhenReady()
  }
}
async function loadOlder() {
  if (older.value || !items.value.length) return
  older.value = true
  try {
    const initial = thread.value?.scrollHeight ?? 0
    const data = await api<MessageList>(`/api/messages/?before=${items.value[0].id}`)
    apply(data.items)
    hasMore.value = data.hasMore
    await nextTick()
    if (thread.value) thread.value.scrollTop += thread.value.scrollHeight - initial
    observeVisible()
  } catch (issue) { notify(issue) }
  finally { older.value = false; refreshWhenReady() }
}
async function send() {
  const text = composerText.value.trim()
  if (!text || !ownId || profile.value?.id !== ownId) return
  const outgoing = quotedLine.value + text
  if (outgoing.length > 2000) { sendError.value = '这条留言有点长，缩短后再发。'; return }
  if (!queueMessage(outgoing, continuation.value ? undefined : reply.value)) {
    sendError.value = '暂时存不到这台手机，文字已保留。'
    return
  }
  sendError.value = ''
  if (continuation.value) {
    followUpText.value = ''
    continuation.value = undefined
  } else {
    draft.value = ''
    reply.value = undefined
  }
  await nextTick()
  goBottom()
}
function canEdit(item: Message, minutes: number) { return item.senderId === profile.value?.id && !item.deletedAt && minutes > 0 && Date.now() - item.createdAt <= minutes * 60_000 }
function showActions(item: Message) { changed.value = item; editText.value = item.text }
async function useThanksPrompt(prompt: string) {
  writingPrompt.value = prompt
  thanksOpen.value = false
  await nextTick()
  composer.value?.focus()
}
async function modify(recall: boolean) {
  const item = changed.value
  if (!item || editing.value) return
  if (recall && !window.confirm('撤回这条留言？')) return
  editing.value = true
  try {
    const updated = await api<Message>(`/api/messages/${item.id}`, recall ? 'DELETE' : 'PUT', recall ? undefined : { text: editText.value })
    firstMessages.invalidate()
    recentMessages.invalidate()
    apply([updated])
    changed.value = null
  } catch (issue) { notify(issue) }
  finally { editing.value = false; refreshWhenReady() }
}
function updateViewport() {
  const viewport = window.visualViewport
  if (!viewport || !window.matchMedia('(max-width: 760px)').matches || document.activeElement !== composer.value) {
    windowHeight.value = undefined
    keyboard.value = false
    return
  }
  keyboard.value = heightBeforeFocus - viewport.height > 100
  windowHeight.value = keyboard.value ? viewport.height : undefined
}
// Keep the keyboard in place through pointerup. A blur would reflow the nav
// between press and release. Only the native form submit sends a message.
function keepComposerFocus(event:PointerEvent) {
  if (event.isPrimary && event.button === 0 && document.activeElement === composer.value) event.preventDefault()
}
function focusComposer() { heightBeforeFocus = Math.max(window.innerHeight, window.visualViewport?.height ?? 0); updateViewport() }
onMounted(() => {
  if (continuation.value) void nextTick(() => composer.value?.focus())
  apply(confirmedMessages.value.filter(message => !items.value.some(item => item.id === message.id)))
  stopPageUpdates = firstMessages.subscribe(data => {
    if (!active) return
    unread.value = data.unread
    if (items.value.length <= 50) hasMore.value = data.hasMore
    apply(data.items)
    error.value = ''
  }, issue => { if (active) error.value = messageOf(issue) })
  window.visualViewport?.addEventListener('resize', updateViewport)
})
onUnmounted(() => {
  active = false
  window.clearTimeout(arrivalTimer)
  cancelSwipe()
  window.clearTimeout(highlightTimer)
  searchRequest?.abort()
  window.clearTimeout(searchTimer)
  stopPageUpdates()
  observer?.disconnect()
  window.clearTimeout(readTimer)
  window.visualViewport?.removeEventListener('resize', updateViewport)
})
useLiveRefresh('messages', refresh, options?.pollSeconds ?? 18)
</script>

<template>
  <section class="messages-view" :data-keyboard="keyboard ? 'open' : undefined" :style="windowHeight ? { '--visible-height': `${windowHeight}px` } : undefined">
    <header class="page-heading">
      <div><h1>留言</h1><p v-if="companion">和 {{ companion.name }} 的双人留言</p></div>
      <div class="message-heading-tools">
        <button class="icon-button" type="button" aria-label="搜索留言" @click="searchOpen = true"><Search :size="22" :stroke-width="1.7" /></button>
        <button v-if="inAndroidApp || pluginOptions('message-push')" class="icon-button messages-heading-icon" type="button" aria-label="留言通知" @click="openNotifications"><Bell :size="24" :stroke-width="1.6" /></button>
      </div>
    </header>
    <div class="thread-area">
    <div ref="thread" class="panel thread" role="region" aria-label="留言列表" tabindex="0" @scroll.passive="awayFromLatest = !atBottom()">
      <div v-if="loading && !rows.length" class="thread-status" role="status">正在打开留言…</div>
      <div v-else-if="!rows.length" class="thread-status">
        <MessageCircle :size="35" :stroke-width="1.5" /><h2>{{ error ? '暂时读不到留言' : '留下一句话' }}</h2><p v-if="!error" class="muted">想到什么，写在这里就好。</p>
      </div>
      <button v-if="hasMore" type="button" class="button text older" :disabled="older" @click="loadOlder"><ChevronUp :size="18" /> {{ older ? '正在加载…' : '查看更早留言' }}</button>
      <template v-for="{ item, pending, divider, continuation } in rows" :key="keyOf(item)">
      <time v-if="divider" :datetime="divider" class="message-day">{{ displayDay(divider, false) }}</time>
      <article class="message-row" :class="{ 'message-arrival': arriving === keyOf(item), mine: item.senderId === profile?.id, 'message-continuation': continuation, 'message-located': item.id === highlighted }" :data-message-id="pending ? undefined : item.id" :data-unread="!pending && item.senderId !== profile?.id && !item.readAt && !item.deletedAt">
        <span class="avatar" aria-hidden="true">{{ Array.from((item.senderId === profile?.id ? profile.name : companion?.name) ?? '伴')[0] }}</span>
        <div class="message-content" @touchstart.passive="beginSwipe($event, item)" @touchmove.passive="moveSwipe"
          @touchend.passive="finishSwipe(item)" @touchcancel.passive="cancelSwipe">
          <div v-if="!continuation" class="message-meta"><strong>{{ nameOf(item.senderId) }}</strong><time :datetime="new Date(item.createdAt).toISOString()">{{ displayTime(item.createdAt) }}</time></div>
          <span v-else class="visually-hidden">{{ nameOf(item.senderId) }} · {{ displayTime(item.createdAt) }}</span>
          <div class="message-bubble" :class="{ recalled: item.deletedAt }">
            <RouterLink v-if="item.journey && !item.deletedAt && pluginOptions('together')" class="message-journey"
              :to="{ path: '/together', query: { tab: 'wishes', plan: item.journey.id } }">
              <MapPinCheck :size="14" aria-hidden="true" />{{ item.journey.title }}
            </RouterLink>
            <button v-if="item.replyTo && !item.deletedAt" type="button" class="message-quote" aria-label="查看原留言"
              @click="locateMessage(item.replyTo.id)"><strong>{{ nameOf(item.replyTo.senderId) }}</strong><span>{{ quoteText(item.replyTo) }}</span></button>
            <span>{{ item.deletedAt ? '留言已撤回' : item.text }}</span>
          </div>
          <div v-if="pending" class="read-receipt local-receipt">
            <span v-if="pending.expired">约会已变动，未发出 <button class="button text message-retry" type="button" @click="discardExpiredJourney(pending)">移除</button></span>
            <button v-else-if="pending.needsAttention" type="button" class="button text message-retry" @click="retryMessage(pending)"><RotateCcw :size="13" aria-hidden="true" /> 重试这条</button>
            <span v-else-if="waitingForNetwork" role="status"><Clock3 :size="13" aria-hidden="true" /> 联网后发送</span>
            <span v-else class="message-pending-icon" role="status" aria-label="等待送出"><Clock3 :size="13" aria-hidden="true" /></span>
          </div>
          <div v-else-if="item.senderId === profile?.id && !item.deletedAt" class="read-receipt"><Check :size="13" /> {{ item.readAt ? '已读' : '未读' }}<template v-if="item.editedAt"> · 已编辑</template></div>
        </div>
        <button v-if="!pending && (canEdit(item, options?.editMinutes ?? 0) || canEdit(item, options?.recallMinutes ?? 0))" type="button" class="icon-button message-actions" aria-label="留言操作" @click="showActions(item)"><MoreHorizontal :size="19" /></button>
        <button v-else-if="!pending && !item.deletedAt" type="button" class="icon-button message-actions" aria-label="回复留言" @click="replyTo(item)"><Reply :size="17" /></button>
      </article>
      </template>
    </div>
    <button v-if="awayFromLatest" type="button" class="icon-button latest-message" aria-label="回到最新留言" @click="goBottom"><ArrowDown :size="19" /></button>
    </div>
    <div v-if="error && !rows.length" class="message-error" role="status">{{ error }} <button type="button" class="button text" @click="refresh(true)">重新连接</button></div>
    <p v-if="sendError" class="message-error" role="alert">{{ sendError }}</p>
    <div v-if="!keyboard && !continuation" class="message-tools">
      <RouterLink class="button text" to="/messages?checkIn=1" replace><MapPinCheck :size="16" aria-hidden="true" /> 报平安</RouterLink>
      <button type="button" class="button text" @click="thanksOpen = true"><Heart :size="16" aria-hidden="true" /> 说声谢谢</button>
    </div>
    <p v-if="writingPrompt" id="message-writing-prompt" class="message-prompt"><span>{{ writingPrompt }}</span>
      <button type="button" class="button text" @click="writingPrompt = ''">收起提示</button>
    </p>
    <div v-if="continuation" class="composer-reply continuation-quote">
      <blockquote class="message-quote"><strong>引用分享中的回应</strong><span>{{ quotedLine }}</span></blockquote>
      <button type="button" class="icon-button" aria-label="退出接着聊" @click="continuation = undefined; sendError = ''"><X :size="17" /></button>
    </div>
    <div v-else-if="reply" class="composer-reply">
      <blockquote class="message-quote"><strong>回复 {{ nameOf(reply.senderId) }}</strong><span>{{ quoteText(reply) }}</span></blockquote>
      <button type="button" class="icon-button" aria-label="取消引用" @click="reply = undefined"><X :size="17" /></button>
    </div>
    <div v-if="!continuation && replySuggestions.length" ref="replyOptions" class="reply-suggestions" role="group" aria-label="报平安回复建议">
      <button v-for="text in replySuggestions" :key="text" type="button" class="button outline"
        :aria-pressed="draft === text" :disabled="!canFillReply" @click="fillReply(text)">{{ text }}</button>
    </div>
    <form class="composer" @submit.prevent="send">
      <textarea ref="composer" v-model="composerText" aria-label="写条留言" :aria-describedby="writingPrompt ? 'message-writing-prompt' : undefined" rows="1" :maxlength="2000 - quotedLine.length" :placeholder="continuation ? '接着说…' : '写条留言…'" enterkeyhint="send" @focus="focusComposer" @blur="updateViewport" @input="sendError = ''" />
      <button type="submit" class="button primary" :disabled="!composerText.trim()" @pointerdown="keepComposerFocus"><ArrowUp :size="25" :stroke-width="2.6" aria-hidden="true" /><span class="visually-hidden">发送</span></button>
    </form>
    <Modal v-if="original" title="原留言" @close="original = undefined">
      <p class="muted">{{ nameOf(original.senderId) }} · {{ displayTime(original.createdAt, true) }}</p>
      <p class="original-message">{{ original.deletedAt ? '原留言已撤回' : original.text }}</p>
      <button v-if="!original.deletedAt" type="button" class="button outline" @click="replyTo(original); original = undefined">引用回复</button>
    </Modal>
    <Modal v-if="searchOpen" title="搜索留言" @close="searchOpen = false">
      <input v-model="searchText" type="search" maxlength="80" aria-label="留言关键词" placeholder="输入关键词" autofocus />
      <p v-if="searchError" class="message-error" role="status">{{ searchError }} <button class="button text" type="button" @click="search()">重试</button></p>
      <p v-else-if="searchDone && !results.length" class="muted" role="status">没有找到相关留言</p>
      <ul v-if="results.length" class="message-search-results">
        <li v-for="item in results" :key="item.id">
          <div><small>{{ nameOf(item.senderId) }} · {{ displayTime(item.createdAt, true) }}</small><p>{{ item.text }}</p></div>
          <button type="button" class="icon-button" aria-label="回复搜索结果" @click="replyTo(item)"><Reply :size="18" /></button>
        </li>
      </ul>
      <button v-if="searchMore" class="button outline" type="button" :disabled="searchBusy" @click="search(true)">更多结果</button>
    </Modal>
    <Modal v-if="checkInOpen" title="报平安" @close="closeCheckIn">
      <div class="thanks-options">
        <button v-for="{ text } in checkInChoices" :key="text" class="button outline" type="button" :disabled="checkInSending" @click="sendCheckIn(text)">
          <MapPinCheck :size="16" aria-hidden="true" /> {{ text }}
        </button>
      </div>
      <p v-if="checkInError" class="message-error" role="alert">{{ checkInError }}</p>
    </Modal>
    <Modal v-if="thanksOpen" title="说声谢谢" @close="thanksOpen = false">
      <div class="thanks-options">
        <button v-for="prompt in thanksPrompts" :key="prompt.label" class="button outline" type="button" @click="useThanksPrompt(prompt.start)">{{ prompt.label }}</button>
      </div>
    </Modal>
    <Modal v-if="pushOpen" title="留言通知" @close="pushOpen = false"><PushSettings /></Modal>
    <Modal v-if="changed" title="留言操作" @close="!editing && (changed = null)">
      <form class="form-stack" @submit.prevent="modify(false)">
        <label v-if="canEdit(changed, options?.editMinutes ?? 0)">编辑留言<textarea v-model="editText" rows="4" required maxlength="2000" /></label>
        <div class="form-actions">
          <button type="button" class="button outline" :disabled="editing" @click="replyTo(changed)"><Reply :size="16" /> 回复</button>
          <button v-if="canEdit(changed, options?.recallMinutes ?? 0)" type="button" class="button text" :disabled="editing" @click="modify(true)"><Trash2 :size="16" /> 撤回</button>
          <button v-if="canEdit(changed, options?.editMinutes ?? 0)" type="submit" class="button primary" :disabled="editing">保存</button>
        </div>
      </form>
    </Modal>
  </section>
</template>

<style scoped>
.message-content { touch-action:pan-y pinch-zoom; transform:translateX(var(--reply-shift, 0)); transition:transform 180ms var(--motion-out); }
.message-content.swiping { transition:none; }
.message-content.can-reply .message-bubble,.message-located .message-bubble { box-shadow:0 0 0 2px var(--accent); }
button.message-quote { display:block; width:100%; max-width:100%; border:0; background:transparent; color:inherit; cursor:pointer; min-height:44px; }
.message-journey { display:flex; gap:4px; color:var(--accent); font-size:12px; font-weight:650; margin-bottom:4px; align-items:center; overflow-wrap:anywhere; }
.message-journey svg { flex:none; }
.original-message { white-space:pre-wrap; overflow-wrap:anywhere; margin-block:12px; }
.thread { overflow-x:hidden; }
.message-heading-tools { display:flex; gap:4px; }
.message-day { display:block; margin:14px auto 10px; text-align:center; color:var(--muted); font-size:12px; }
.message-quote { margin:0 0 6px; border-inline-start:2px solid currentColor; padding:4px 8px; font-size:12px; text-align:start; min-width:0; }
.message-quote strong,.message-quote span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.message-quote span { opacity:.82; }
.composer-reply { display:flex; justify-content:space-between; align-items:center; color:var(--ink); padding-inline:8px; background:var(--surface); }
.composer-reply .message-quote { margin:0; flex:1; }
.continuation-quote { padding:6px 6px 6px 12px; border-radius:15px; margin-top:8px; }
.continuation-quote .message-quote span { display:block; max-height:4.4em; overflow-y:auto; white-space:normal; overflow-wrap:anywhere; }
.reply-suggestions { display:flex; flex-wrap:wrap; gap:6px; padding-inline:6px; }
.reply-suggestions .button { min-height:44px; padding:6px 12px; font-size:13px; max-width:100%; white-space:normal; }
.reply-suggestions .button[aria-pressed='true'] { color:var(--accent); border-color:var(--accent); background:var(--soft); }
.message-search-results { padding:0; list-style:none; }
.message-search-results li { display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--border); padding:8px 0; gap:6px; }
.message-search-results li > div { min-width:0; }
.message-search-results small { color:var(--muted); }
.message-search-results p { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; margin:3px 0; }
.messages-view { display: flex; flex-direction: column; max-width: 895px; margin: 0 auto; min-height: 460px; height: calc(100dvh - var(--desktop-header) - 66px); }
.messages-heading-icon { color: var(--accent); margin-right: 6px; }
.message-tools { display:flex; flex-wrap:wrap; gap:4px; }
.message-tools .button { color:var(--accent); padding-inline:9px; }
.thread-area { flex:1 1 auto; min-height:0; position:relative; display:flex; }
.latest-message { position:absolute; inset-inline-end:12px; bottom:10px; background:var(--surface); border-color:var(--border); color:var(--accent); box-shadow:var(--shadow); }
.message-prompt { display:flex; align-items:center; justify-content:space-between; gap:6px; padding-inline:6px; color:var(--muted); font-size:13px; line-height:1.45; }
.message-prompt .button { flex:none; padding-inline:7px; }
.thanks-options { display:grid; gap:8px; }
.thanks-options .button { justify-content:flex-start; }
.thread { display: flex; flex-direction: column; gap: 17px; padding: 20px; overflow-y: auto; flex: 1 1 auto; min-height: 0; overscroll-behavior: contain; }
.thread-status { display: grid; justify-items: center; align-content: center; align-self: center; text-align: center; gap: 10px; flex: 1; color: var(--accent); min-height: 120px; }
.thread-status h2 { color: var(--ink); font-size: 19px; }
.older { align-self: center; flex: none; }
.message-row { display: flex; align-items: flex-start; gap: 9px; }
.message-row.mine { flex-direction: row-reverse; }
.message-continuation { margin-block-start:-9px; }
.message-continuation > .avatar { visibility:hidden; }
.message-content { min-width: 0; max-width: min(75%, 570px); }
.message-meta { display: flex; gap: 9px; align-items: baseline; margin: 0 0 5px; color: var(--muted); font-size: 11px; flex-wrap: wrap; }
.message-meta strong { color: var(--ink); font-size: 13px; overflow-wrap: anywhere; }
.mine .message-meta { flex-direction: row-reverse; }
.message-bubble { background: var(--background); border-radius: 3px 17px 17px; padding: 10px 13px; overflow-wrap: anywhere; white-space: pre-wrap; line-height: 1.6; font-size: 15px; }
.mine .message-bubble { background: var(--soft); border-radius: 17px 3px 17px 17px; }
.message-bubble.recalled { color: var(--muted); font-size: 13px; }
.read-receipt { margin-top: 4px; color: var(--muted); font-size: 11px; text-align: right; }
.local-receipt { min-height: 15px; }
.local-receipt span { display: inline-flex; gap: 4px; align-items: center; }
.message-pending-icon { opacity: 0; animation: message-pending 1ms 650ms forwards; }
@keyframes message-pending { to { opacity: 1; } }
.message-retry { min-height: 44px; padding-inline: 4px; font-size: 12px; }
.message-actions { align-self: center; }
.composer { display: flex; gap: 10px; margin-top: 12px; justify-content: space-between; align-items: flex-end; }
.composer textarea { min-height: var(--touch); max-height: 120px; resize: none; field-sizing: content; border-radius: 18px; }
.composer button { flex-shrink: 0; touch-action:manipulation; }
.message-error { display: flex; align-items: center; gap: 6px; color: var(--accent); font-size: 13px; }
@media (max-width: 760px) {
  .messages-view { min-height: 320px; height: calc(var(--visible-height, 100dvh) - var(--desktop-header) - 86px - var(--hut-safe-bottom)); }
  .messages-view[data-keyboard='open'] { min-height: 0; height: calc(var(--visible-height) - var(--desktop-header) - 22px); }
  .messages-view[data-keyboard='open'] .page-heading { display: none; }
  :global(.site:has([data-keyboard='open']) .main-nav) { visibility: hidden; }
  .thread { padding: 14px 11px; }
  .thread .avatar { width: 29px; height: 29px; font-size: 12px; }
  .message-content { max-width:calc(100% - 86px); }
  .messages-view .page-heading { margin-bottom:10px; }
  .messages-view .page-heading h1 { font-size:21px; }
  .messages-view .page-heading p { margin-top:2px; font-size:12px; }
  .messages-view .composer { margin-top:3px; }
  .thread { border:0; box-shadow:none; background:color-mix(in srgb,var(--surface) 70%,var(--background)); }
  .message-row:not(.mine) .message-bubble { background:var(--surface); box-shadow:0 1px 5px #5e3b3512; }
  .message-row .message-content.can-reply .message-bubble,.message-row.message-located .message-bubble { box-shadow:0 0 0 2px var(--accent); }
  .message-row { gap: 5px; }
  .composer { gap: 6px; }
  .composer .button { padding-inline: 11px; }
}
</style>
