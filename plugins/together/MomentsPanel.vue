<script setup lang="ts">
import SkyPrint from './SkyPrint.vue'
import DrawStars from './DrawStars.vue'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUpRight, AudioLines, Clock3, Heart, Images, Sparkles } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import Modal from '../../src/client/components/Modal.vue'
import { calendarDay } from '../../src/shared/protocol.js'
import { api, companion, isConnectionError, pluginOptions, profile, session, timeZone } from '../../src/client/lib/session.js'
import { displayDay, messageOf, useConnection } from '../../src/client/lib/ui.js'
import { deleteCachedPage, readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { activityPath, confirmedMoment, dismissRejectedMoment, momentId, momentNeedsRetry, momentPath, queueMoment, queuedMoments, reconcileMoments, retryMoment, type QueuedMoment } from './moment-outbox.js'
import { useTogetherRefresh } from './refresh.js'
import type { Collection, Moment, MomentKind } from './types.js'

const kinds = {
  good: {
    label: '跟你分享件开心的事', tag: '分享', icon: Sparkles,
    write: '今天的哪一刻让你想立刻告诉对方？', reply: '说说哪一点让你也替对方开心，或者问问事情是怎么发生的。',
    suggestions: ['替你开心！', '想听你多说一点。'],
  },
  listen: {
    label: '想请你听我说一会儿', tag: '想被听见', icon: AudioLines,
    write: '从你愿意分享的地方讲起。', reply: '先回应你听见的感受。想给建议时，可以先问一句对方需要什么。',
    suggestions: ['我在听，你慢慢说。', '我看到了，晚点认真听你说。'],
  },
  thanks: {
    label: '有件事想认真谢谢你', tag: '谢谢你', icon: Heart,
    write: '记下一件具体的小事。对方做了什么？那一刻对你有什么意义？', reply: '可以告诉对方，你看到这张卡片时的感受。',
    suggestions: ['你记得这件事，我很开心。', '看到这张卡，心里暖暖的。'],
  },
  memory: {
    label: '给这张照片留句话', tag: '照片', icon: Images,
    write: '你还记得这张照片之外的哪一个小细节？', reply: '也说说你记得的一个场景，或问问对方那天的感受。',
    suggestions: ['我也记得那天。', '还想和你再去一次。'],
  },
} satisfies Record<MomentKind, { label: string; tag: string; icon: typeof Heart; write: string; reply: string; suggestions: string[] }>
const quickKinds = ['good', 'listen', 'thanks'] as const
const memoryStarter = '你还记得拍这张照片前，我们在做什么吗？'
const route = useRoute()
const router = useRouter()
const partner = computed(() => companion.value?.name ?? '对方')
const album = computed(() => Boolean(pluginOptions('gallery')))
const online = useConnection()
const data = ref<Collection<Moment>>()
const modal = ref<{ kind: MomentKind; id: string; replyTo?: Moment; photoId?: string }>()
const drawing = ref<Moment>()
const draft = ref('')
const error = ref('')
const dialogError = ref('')
const loading = ref(false)
const action = ref<string>()
const list = ref<HTMLElement>()
const writingSuggestions = computed(() => {
  const editor = modal.value
  if (editor?.replyTo) return kinds[editor.kind].suggestions
  return editor?.kind === 'memory' ? [memoryStarter] : []
})
const canPickSuggestion = computed(() => !draft.value.trim() || writingSuggestions.value.includes(draft.value))
const accountId = profile.value?.id
const cardDraftKey = (kind: MomentKind, target?: string) => 'card:' + kind + ':' + (target ?? 'new')
watch(draft, text => {
  const editor = modal.value
  if (editor) writeDraft(accountId, cardDraftKey(editor.kind, editor.replyTo?.id ?? editor.photoId), text || undefined)
}, { flush: 'sync' })
let active = true
let limit = 12
let request: AbortController | undefined

const rows = computed(() => {
  const pending = new Map(queuedMoments.value.map(card => [card.id, card]))
  const cards = data.value?.items ?? []
  const present = new Set(cards.map(card => card.id))
  const local = queuedMoments.value.filter(card => !present.has(card.id)).reverse().map(sent => {
    const card: Moment = sent.original ?? {
      id: sent.id, kind: sent.kind, authorId: sent.reply ? companion.value?.id ?? 0 : accountId ?? 0,
      text: sent.reply ? '' : sent.text, drawing: sent.drawing, photoId: sent.photoId ?? null, createdAt: sent.queuedAt,
      response: null, respondedAt: null, seenAt: null,
    }
    return { card, pending: sent }
  })
  return [...local, ...cards.map(card => ({ card, pending: pending.get(card.id) }))]
})

if (accountId) {
  void readCachedPage<Collection<Moment>>(accountId, momentPath).then(cached => {
    if (active && profile.value?.id === accountId && !data.value && cached) data.value = cached
  })
}

function pendingLabel(card: QueuedMoment) {
  if (card.blocked) return card.blocked
  if (!online.value || !session.value?.csrf) return '待联网发送'
  return momentNeedsRetry(card) ? '暂未确认送达' : card.attempts >= 3 ? '待送达' : '发送中'
}

async function refresh() {
  if (!navigator.onLine) return
  request?.abort()
  const current = new AbortController()
  request = current
  loading.value = true
  try {
    const cards = await api<Collection<Moment>>(`${momentPath}?limit=${limit}`, 'GET', undefined, current.signal)
    if (current === request && !current.signal.aborted && profile.value?.id === accountId) {
      error.value = ''
      data.value = cards
      reconcileMoments(cards.items)
      if (accountId) writeCachedPage(accountId, momentPath, cards)
    }
  } catch (issue) {
    if (!current.signal.aborted && !data.value) error.value = isConnectionError(issue) ? '暂时读不到其他卡片' : messageOf(issue)
  } finally {
    if (current === request) { loading.value = false; request = undefined }
  }
}

watch(confirmedMoment, card => {
  if (!card) return
  const items = data.value?.items ?? []
  data.value = {
    items: items.some(item => item.id === card.id) ? items.map(item => item.id === card.id ? card : item) : [card, ...items],
    more: data.value?.more ?? false,
  }
  if (accountId) writeCachedPage(accountId, momentPath, data.value)
  void refresh()
})

function compose(kind: MomentKind, replyTo?: Moment, photoId?: string) {
  dialogError.value = ''
  modal.value = { kind, replyTo, id: replyTo?.id ?? crypto.randomUUID(), photoId }
  draft.value = readDraft<string>(accountId, cardDraftKey(kind, replyTo?.id ?? photoId)) ?? ''
}

watch(() => route.query.memory, value => {
  if (!album.value || typeof value !== 'string' || !momentId.test(value)) return
  compose('memory', undefined, value)
  void router.replace({ path: '/together', query: { tab: 'now' } })
}, { immediate: true })

async function send() {
  const editor = modal.value
  const text = draft.value.trim()
  if (!editor || !text || profile.value?.id !== accountId) return
  const { id, kind, photoId, replyTo } = editor
  if (!queueMoment({ id, kind, photoId, text, reply: !!replyTo, original: replyTo })) {
    dialogError.value = '这台设备暂时无法保存内容，你写的文字还在。'
    return
  }
  writeDraft(accountId, cardDraftKey(kind, replyTo?.id ?? photoId))
  modal.value = undefined
  draft.value = ''
  await nextTick()
  list.value?.querySelector(`[data-card-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
}

async function update(card: Moment, mode: 'seen' | 'withdraw') {
  if (action.value) return
  if (mode === 'withdraw' && !window.confirm('收回这张还没有回复的卡片？')) return
  action.value = card.id
  error.value = ''
  try {
    const path = `${momentPath}/${card.id}`
    if (mode === 'seen') await api(path + '/seen', 'PUT')
    else {
      await api(path, 'DELETE')
      if (accountId) deleteCachedPage(accountId, activityPath)
    }
    await refresh()
  } catch (issue) { error.value = messageOf(issue) }
  finally { action.value = undefined }
}

function more() {
  limit = Math.min(limit + 12, 120)
  void refresh()
}

function date(at: number) { return displayDay(calendarDay(new Date(at), timeZone.value), false) }
const isMine = (card: Moment) => card.authorId === profile.value?.id
useTogetherRefresh(refresh)
onUnmounted(() => {
  active = false
  request?.abort()
})
</script>

<template>
  <section class="moment-station">
    <div class="moment-heading">
      <Heart :size="20" aria-hidden="true" />
      <h2>今天想怎么靠近一点？</h2>
      <p>写一张卡给 {{ partner }}。有空的时候，再慢慢回。</p>
    </div>
    <div class="moment-compose">
      <button v-for="key in quickKinds" :key="key" class="moment-option" type="button" @click="compose(key)">
        <span class="moment-icon" :class="key"><component :is="kinds[key].icon" :size="19" aria-hidden="true" /></span>
        <span>{{ kinds[key].label }}</span><ArrowUpRight :size="16" aria-hidden="true" />
      </button>
    </div>
  </section>
  <section ref="list" class="panel moment-list">
    <header class="room-heading"><h2>你们的小卡片</h2></header>
    <p v-if="error && (data || !rows.length)" class="room-note" role="status">{{ error }} <button type="button" class="button text" @click="refresh">重新加载</button></p>
    <p v-else-if="loading && !data && !rows.length" role="status" class="room-note">正在打开卡片…</p>
    <p v-else-if="!online && !data && !rows.length" class="room-note">联网后即可查看卡片。</p>
    <p v-else-if="data && !rows.length" class="room-note">第一张卡，可以从今天的一件小事写起。</p>
    <article v-for="{ card, pending } in rows" :key="card.id" class="moment-note" :data-card-id="card.id" :class="['note-' + card.kind, { 'moment-new': isMine(card) && card.respondedAt && !card.seenAt }]">
      <header class="moment-meta">
        <span class="moment-icon" :class="card.kind"><component :is="kinds[card.kind].icon" :size="16" aria-hidden="true" /></span>
        <div><h3>{{ kinds[card.kind].tag }}</h3><p>{{ isMine(card) ? '你写给 ' + partner : partner + ' 写给你' }} · {{ date(card.createdAt) }}</p></div>
        <strong v-if="isMine(card) && card.respondedAt && !card.seenAt">新回应</strong>
      </header>
      <img v-if="card.photoId && album" class="moment-photo" :src="'/api/gallery/media/' + card.photoId + '/thumb-jpeg'" alt="这张回忆卡的照片" loading="lazy" decoding="async" @error="($event.target as HTMLImageElement).hidden = true" />
      <p v-if="card.kind === 'memory' && (!card.photoId || !album)" class="room-note">{{ album ? '照片已移出相册' : '相册已关闭' }}</p>
      <SkyPrint archive v-if="card.drawing || card.replyDrawing || pending?.drawing" :card="card" :second="card.replyDrawing || (pending?.reply ? pending.drawing : null)" :answer="card.response || (pending?.reply ? pending.text : null)" />
      <p v-if="card.text" class="moment-text">{{ card.text }}</p>
      <div v-if="card.response" class="moment-reply">
        <h4>{{ isMine(card) ? partner + ' 的回应' : '你的回应' }}</h4><p class="moment-text">{{ card.response }}</p>
        <button v-if="isMine(card) && !card.seenAt" type="button" class="button outline" :disabled="!!action" @click="update(card, 'seen')">我看到了</button>
      </div>
      <div v-else-if="!pending" class="moment-actions">
        <button v-if="isMine(card)" type="button" class="button outline" :disabled="!!action" @click="update(card, 'withdraw')">收回卡片</button>
        <button v-else type="button" class="button primary" @click="compose(card.kind, card)">回一句</button>
        <button v-if="card.drawing && !isMine(card)" type="button" class="button outline" @click="drawing = card">添一笔</button>
      </div>
      <div v-if="pending?.reply" class="moment-reply">
        <h4>你的回应</h4><p class="moment-text">{{ pending.text }}</p>
      </div>
      <div v-if="pending" class="moment-delivery">
        <span role="status"><Clock3 :size="13" aria-hidden="true" /> {{ pendingLabel(pending) }}</span>
        <button v-if="pending.blocked" type="button" class="button text" @click="dismissRejectedMoment(pending)">移除本机副本</button>
        <button v-else-if="momentNeedsRetry(pending) && online" type="button" class="button text" @click="retryMoment(pending)">重试发送</button>
      </div>
    </article>
    <button v-if="data?.more" type="button" class="button outline room-more" :disabled="loading" @click="more"><ArrowDown :size="16" aria-hidden="true" /> 更多卡片</button>
  </section>
  <DrawStars v-if="drawing" :original="drawing" @close="drawing = undefined" @sent="drawing = undefined" />
  <Modal v-if="modal" :title="modal.replyTo ? '给 ' + partner + ' 回一句' : kinds[modal.kind].label" @close="modal = undefined">
    <form class="form-stack" @submit.prevent="send">
      <img v-if="modal.photoId" class="moment-photo" :src="'/api/gallery/media/' + modal.photoId + '/thumb-jpeg'" alt="这张回忆卡的照片" decoding="async" @error="($event.target as HTMLImageElement).hidden = true" />
      <blockquote v-if="modal.replyTo?.text" class="moment-original">{{ modal.replyTo.text }}</blockquote>
      <p class="room-note" id="moment-help">{{ modal.replyTo ? kinds[modal.kind].reply : kinds[modal.kind].write }}</p>
      <div v-if="writingSuggestions.length" class="reply-suggestions" role="group" :aria-label="modal.replyTo ? '回应建议' : '回忆提问'">
        <button v-for="suggestion in writingSuggestions" :key="suggestion" type="button" class="button outline"
          :aria-pressed="draft === suggestion" :disabled="!canPickSuggestion" @click="draft = suggestion">{{ suggestion }}</button>
      </div>
      <label>{{ modal.replyTo ? '你的回应' : '你想说的话' }}<textarea v-model="draft" rows="4" maxlength="600" required aria-describedby="moment-help" /></label>
      <p v-if="dialogError" class="form-error" role="alert">{{ dialogError }}</p>
      <div class="form-actions"><button class="button primary" type="submit" :disabled="!draft.trim()">{{ modal.replyTo ? '送出回应' : '送出卡片' }}</button></div>
    </form>
  </Modal>
</template>

<style scoped>
.moment-station { padding:clamp(19px,4vw,36px); border:1px solid #deccc1; border-radius:calc(var(--radius) + 3px); background:radial-gradient(ellipse at 100% 0,#ecd2d6,transparent 58%),#fff6eb; color:#442e2a; }
.moment-heading { max-width:34em; }
.moment-heading > svg { color:#8c4c5a; margin-bottom:11px; }
.moment-heading h2 { font:700 clamp(24px,4vw,36px)/1.3 var(--display-font); }
.moment-heading p { margin-top:7px; color:#72504e; font-size:14px; line-height:1.6; overflow-wrap:anywhere; }
.moment-compose { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); gap:9px; margin-top:18px; }
.moment-option { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:center; gap:10px; min-height:56px; padding:7px 11px; text-align:start; background:#fffcf6; border:1px solid #e4ccc1; border-radius:15px; color:#553930; font:inherit; font-size:14px; font-weight:650; cursor:pointer; transition:transform var(--motion-press) var(--motion-out), background-color var(--motion-state), border-color var(--motion-state); }
.moment-option:active { transform:scale(.985); background:#f7e8de; }
.moment-option > svg { color:#8c5457; }
.moment-icon { display:grid; place-items:center; height:34px; width:34px; border-radius:50%; background:#f0dedf; color:#823f52; }
.moment-icon.good { background:#f6e7c9; color:#7c4f22; }
.moment-icon.listen { background:#e9e5f0; color:#625279; }
.moment-icon.memory { background:#e6ebdf; color:#465a45; }
.panel.moment-list { padding:clamp(16px,3vw,25px); }
.moment-list > .room-heading { margin-bottom:13px; }
.moment-list > .room-heading h2 { font-family:var(--display-font); }
.moment-note { --paper-edge:#dab0ac; position:relative; padding:13px clamp(11px,3vw,18px); border:1px solid #e9d8ce; border-inline-start:3px solid var(--paper-edge); border-radius:13px; background:#fffaf3; }
.moment-note + .moment-note { margin-top:10px; }
.note-good { --paper-edge:#d8b77d; }
.note-listen { --paper-edge:#b3a7bf; }
.note-memory { --paper-edge:#a9b49b; }
.moment-meta { display:flex; align-items:center; gap:9px; }
.moment-meta > div { min-width:0; }
.moment-meta h3 { font-size:15px; color:var(--ink); }
.moment-meta p { font-size:12px; color:var(--muted); overflow-wrap:anywhere; }
.moment-meta strong { font-size:12px; color:#873f50; margin-inline-start:auto; flex:none; }
.moment-new .moment-reply { background:#f8e8e5; }
.moment-new .moment-meta > strong { animation:reply-arrives var(--motion-enter) var(--motion-out); }
@keyframes reply-arrives { from { opacity:.45; transform:translateY(4px); } }
.moment-text { white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.68; }
.moment-note > .moment-text { margin-block:11px; }
.moment-photo { width:min(100%,350px); max-height:245px; object-fit:contain; border-radius:9px; margin-top:8px; }
.moment-actions { margin-top:10px; }
.moment-delivery { margin-top:7px; color:var(--muted); display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:12px; }
.moment-delivery span { display:inline-flex; align-items:center; gap:5px; }
.moment-delivery .button { padding-inline:6px; font-size:12px; }
.moment-reply,.moment-original { margin:10px 0 0; padding:12px; background:#f9eee8; border-radius:12px; }
.moment-original { margin:0; color:#5c413a; max-height:26vh; overflow:auto; overflow-wrap:anywhere; white-space:pre-wrap; }
.reply-suggestions { display:flex; flex-wrap:wrap; gap:6px; }
.reply-suggestions .button { min-height:44px; max-width:100%; padding-inline:12px; font-size:13px; text-align:start; white-space:normal; }
.reply-suggestions .button[aria-pressed="true"] { background:#f9eee8; border-color:#a85b69; color:#743d49; }
.moment-reply h4 { margin-bottom:4px; color:#743d49; font-size:13px; }
.moment-reply button { margin-top:8px; }
@media (hover:hover) { .moment-option:hover { border-color:#b67f7c; } }
@media (prefers-reduced-motion:reduce) { .moment-option:active { transform:none; } .moment-new .moment-meta > strong { animation:none; } }
</style>
