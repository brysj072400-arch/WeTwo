<script setup lang="ts">
import Starlines from './Starlines.vue'
import SkyPrint from './SkyPrint.vue'
import DrawStars from './DrawStars.vue'
import { drawingLabel } from './drawing.js'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { Shuffle, Sparkles, ArrowUpRight, Stars, Camera, ChevronLeft, ChevronRight, Clock3, MessageCircle, PenLine, Send } from '@lucide/vue'
import { useRouter } from 'vue-router'
import { continueInMessages } from '../messages/continuation.js'
import { calendarDay } from '../../src/shared/protocol.js'
import { onRecovery } from '../../src/client/lib/recovery.js'
import { api, companion, pluginOptions, profile, session, timeZone } from '../../src/client/lib/session.js'
import { displayDay, displayTime, messageOf, useConnection } from '../../src/client/lib/ui.js'
import { deleteCachedPage, readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { useTogetherRefresh } from './refresh.js'
import { activityPath, momentPath, confirmedMoment, queueMoment, queuedMoments, reconcileMoments, momentNeedsRetry, retryMoment, dismissRejectedMoment } from './moment-outbox.js'
import { currentPostcard, orphanPostcard, finishPostcard, uploading, uploadNotice, restoringPhoto, failedUpload, retryPhotos, dropPhotos, sendPhotos } from '../gallery/upload.js'
import Modal from '../../src/client/components/Modal.vue'
import type { Collection, Moment } from './types.js'

const account = profile.value?.id
const router = useRouter()
const partner = computed(() => companion.value?.name ?? '对方')
const gallery = computed(() => pluginOptions<{ maxUploadMiB: number }>('gallery'))
const online = useConnection()
const stored = ref<Moment[]>([])
const error = ref('')
const composeError = ref('')
const selected = ref<string>()
const picker = ref<HTMLInputElement>()
const draft = ref('')
const prompts = [
  '今天有哪个瞬间，让你突然想起了我？',
  '如果今晚能见面，想带我去哪儿？',
  '最近有哪件小事，想和我再做一次？',
  '哪一首歌会让你想起我们？',
  '如果明天都放假，第一件事想做什么？',
  '这周最想一起吃的那一口是什么？',
  '今天有什么小事，想第一个告诉我？',
]
const promptIndex = ref(new Date().getDay())
const topic = ref('')
const empty = ref(false)
function inspire() {
  compose()
  if (writing.value) topic.value = prompts[promptIndex.value]
}
const preview = ref('')
const writing = ref<{ original?: Moment; photo?: File }>()
const drawing = ref<{ original?:Moment }>()
function drew() {
  drawing.value = undefined
  selected.value = undefined
}
const zoom = ref<string>()
const zoomFailed = ref(false)
const failedImage = ref('')
const fallbackImage = ref('')
const incoming = computed(() => selected.value && index.value > 0 ? visible.value[0] : null)
const moving = ref(false)
const entry = ref<HTMLTextAreaElement>()
const url = (id: string, size = 'thumb') => '/api/gallery/media/' + id + '/' + size + '?cacheUser=' + account
const photoDraft = ref('')
const keyFor = (item?: Moment, photo?: File) => item ? 'card:' + item.kind + ':' + item.id :
  photo ? photoDraft.value : 'postcard:new'
const visible = computed(() => {
  const list = new Map(stored.value.map(card => [card.id, card]))
  const latest = new Map<string, number>()
  for (const item of queuedMoments.value) {
    if (!item.blocked) latest.set(item.id, item.queuedAt)
    if (item.reply) {
      if (item.original && !list.has(item.id)) list.set(item.id, item.original)
    } else if (!list.has(item.id)) list.set(item.id, {
      id: item.id, kind: item.kind, photoId: item.photoId ?? null, authorId: account ?? 0, createdAt: item.queuedAt,
      text: item.text, drawing: item.drawing, response: null, seenAt: null, respondedAt: null,
    })
  }
  const recent = (card: Moment) => latest.get(card.id) ?? card.respondedAt ?? card.createdAt
  return [...list.values()].sort((a, b) => recent(b) - recent(a) || b.createdAt - a.createdAt || b.id.localeCompare(a.id))
})
const current = computed(() => visible.value.find(card => card.id === selected.value) ?? visible.value[0])
const index = computed(() => visible.value.findIndex(card => card.id === current.value?.id))
const mine = computed(() => current.value?.authorId === account)
const pending = computed(() => queuedMoments.value.find(item => item.id === current.value?.id))
const attachment = computed(() => gallery.value && session.value?.csrf ? current.value?.photoId : null)
const response = computed(() => current.value?.response ?? (pending.value?.reply ? pending.value.text : ''))
const replyInk = computed(() => current.value?.replyDrawing ?? (pending.value?.reply ? pending.value.drawing : undefined))
const day = (time: number) => calendarDay(new Date(time), timeZone.value)
const stamp = (time: number) => (day(time) === day(Date.now()) ? '今天' : displayDay(day(time), false)) + ' ' + displayTime(time)
const originalPhoto = computed(() => {
  const original = writing.value?.original
  if (!original || !session.value?.csrf || !gallery.value) return
  return stored.value.find(card => card.id === original.id)?.photoId
})
watch(attachment, id => { if (zoom.value && zoom.value !== id) zoom.value = undefined })
onUnmounted(onRecovery(() => {
  if (failedImage.value) { failedImage.value = ''; fallbackImage.value = '' }
  if (zoomFailed.value) zoomFailed.value = false
}))
const sendingPreview = ref('')
const failedShare = computed(() => !!failedUpload.value?.postcard)
const canPick = computed(() => Boolean(gallery.value && !restoringPhoto.value && !uploading.value && !failedUpload.value && !orphanPostcard.value))
const unconfirmed = computed(() => queuedMoments.value.find(item => item.blocked || momentNeedsRetry(item)))
let active = true
let request: AbortController | undefined
let revision = 0
let known = false
if (account) void readCachedPage<Collection<Moment>>(account, activityPath).then(cache => {
  if (active && !known && account === profile.value?.id && cache) stored.value = cache.items
})
async function refresh() {
  if (!active || !online.value || account !== profile.value?.id) return
  const currentRevision = ++revision
  request?.abort()
  const task = new AbortController()
  request = task
  try {
    const result = await api<Collection<Moment>>(activityPath, 'GET', undefined, task.signal)
    if (!active || currentRevision !== revision || account !== profile.value?.id) return
    known = true
    empty.value = !result.items.length
    error.value = ''
    const previous = stored.value
    stored.value = result.items
    if (account && previous.some(item => !result.items.some(card => card.id === item.id && card.photoId === item.photoId && card.response === item.response))) {
      deleteCachedPage(account, momentPath)
    }
    reconcileMoments(result.items)
    if (account) writeCachedPage(account, activityPath, result)
  } catch {
    if (active && currentRevision === revision && !stored.value.length && navigator.onLine) error.value = '暂时没读到最近的分享'
  }
}
useTogetherRefresh(refresh)
watch(confirmedMoment, item => {
  if (!item || !active || account !== profile.value?.id) return
  known = true
  stored.value = [item, ...stored.value.filter(card => card.id !== item.id)].slice(0, 12)
  if (account) writeCachedPage(account, activityPath, { items: stored.value, more: true })
  void refresh()
})
watch(currentPostcard, (file, _, cleanup) => {
  sendingPreview.value = ''
  if (!file) return
  const src = URL.createObjectURL(file.file)
  sendingPreview.value = src
  cleanup(() => URL.revokeObjectURL(src))
}, { immediate: true })
watch(draft, value => {
  if (writing.value && account === profile.value?.id) writeDraft(account, keyFor(writing.value.original, writing.value.photo), value || undefined)
}, { flush: 'sync' })
function pictureUnavailable() {
  const id = attachment.value
  if (!id) return
  if (fallbackImage.value !== id) fallbackImage.value = id
  else failedImage.value = id
}
function move(step: number) {
  const card = visible.value[index.value + step]
  if (card) selected.value = index.value + step === 0 ? undefined : card.id
}
function compose(original?: Moment, photo?: File) {
  if (writing.value || !account || account !== profile.value?.id || !pluginOptions('together')) return
  topic.value = ''
  composeError.value = ''
  draft.value = readDraft<string>(account, keyFor(original, photo)) ?? ''
  writing.value = { original, photo }
  if (photo) preview.value = URL.createObjectURL(photo)
  if (!photo) void nextTick(() => entry.value?.focus())
}
async function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !canPick.value) return
  if (file.size > (gallery.value?.maxUploadMiB ?? 24) * 1024 * 1024) {
    composeError.value = '照片有点大，请选一张小一点的。'
    return
  }
  try {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    photoDraft.value = 'postcard:photo:' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('')
  } catch {
    photoDraft.value = 'postcard:photo:' + crypto.randomUUID()
  }
  if (active && canPick.value && account === profile.value?.id) compose(undefined, file)
}
function close() {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = ''
  writing.value = undefined
  draft.value = ''
  composeError.value = ''
}
function send() {
  const editor = writing.value
  if (!editor || !account || account !== profile.value?.id || !pluginOptions('together')) return
  const { original, photo } = editor
  const text = draft.value.trim()
  if (!text && !photo) return
  if (photo) {
    if (text.length > 300) { composeError.value = '照片配文最多 300 字，请缩短后再发。'; return }
    if (!canPick.value) {
      composeError.value = '请先处理上一张照片。'
      return
    }
    void sendPhotos({ files: [{ id: crypto.randomUUID(), file: photo }], caption: text, day: day(Date.now()), keepOriginal: false,
      postcard: { id: crypto.randomUUID(), text } })
    selected.value = undefined
  } else {
    const id = original?.id ?? crypto.randomUUID()
    if (!queueMoment({ id, text, kind: original?.kind ?? 'good', original, reply: !!original })) {
      composeError.value = '这次没能保存，你写的文字还在。'
      return
    }
    selected.value = undefined
  }
  writeDraft(account, keyFor(original, photo))
  close()
}
async function withdraw() {
  const item = current.value
  if (!item || moving.value || !mine.value || pending.value || response.value || account !== profile.value?.id) return
  if (!window.confirm(item.photoId ? '收回这次分享？照片仍保留在共同相册。' : '收回这次分享？')) return
  moving.value = true
  try {
    await api(momentPath + '/' + item.id, 'DELETE')
    if (!active || profile.value?.id !== account) return
    stored.value = stored.value.filter(card => card.id !== item.id)
    if (account) deleteCachedPage(account, momentPath)
    if (account) writeCachedPage(account, activityPath, { items: stored.value, more: true })
    selected.value = undefined
    void refresh()
  } catch (issue) { error.value = messageOf(issue) }
  finally { moving.value = false }
}
onUnmounted(() => { active = false; request?.abort(); close() })
</script>

<template>
  <section class="postcards" aria-label="我们的分享">
    <button v-if="incoming" type="button" class="show-current" @click="selected = undefined">回到最新分享</button>
    <section v-if="empty && !current && !currentPostcard && !failedShare && !error" class="idea-card" aria-label="分享灵感">
      <div class="idea-kicker"><Sparkles :size="16" aria-hidden="true" /> 今天聊点什么</div>
      <button class="idea-write" type="button" @click="inspire">
        <span aria-live="polite"><span :key="promptIndex">{{ prompts[promptIndex] }}</span></span>
        <span class="idea-link">写一句 <ArrowUpRight :size="16" aria-hidden="true" /></span>
      </button>
      <button type="button" class="idea-shuffle" aria-label="换个话题" @click="promptIndex = (promptIndex + 1) % prompts.length">
        <Shuffle :size="16" aria-hidden="true" /> 换一句
      </button>
    </section>
    <div class="postcard-actions">
      <button type="button" class="compose-line" @click="compose()"><PenLine :size="18" aria-hidden="true" /><span>写给{{ partner }}</span></button>
      <button v-if="gallery" type="button" class="pick-photo" :disabled="!canPick" @click="picker?.click()"><Camera :size="19" aria-hidden="true" />发照片</button>
      <button type="button" class="draw-action" @click="drawing = {}"><Stars :size="18" aria-hidden="true"/>画星星</button>
      <input ref="picker" type="file" class="postcard-input" hidden accept="image/*" aria-label="选择分享的照片" @change="choose" />
    </div>
    <div v-if="currentPostcard" class="local-share" role="status"><img :src="sendingPreview" alt="" />{{ currentPostcard.text || '照片' }}<Clock3 :size="14" aria-label="等待确认" /></div>
    <div v-if="failedShare" class="local-share"><span>{{ uploadNotice || '照片还没发完' }}</span><button v-if="online && session?.csrf" class="button text" @click="retryPhotos">继续发送</button><button class="button text" @click="dropPhotos">放弃</button></div>
    <div v-else-if="orphanPostcard" class="local-share">照片已收进相册，分享还没发出。<button class="button text" @click="finishPostcard">再发一次</button></div>
    <RouterLink v-else-if="gallery && (failedUpload || (uploading && !currentPostcard))" class="postcard-hint" to="/gallery">去相册查看上传</RouterLink>
    <p v-if="composeError && !writing" class="form-error" role="alert">{{ composeError }}</p>
    <article v-if="current" :key="current.id" class="postcard" :class="{ illustrated: attachment && failedImage !== attachment }" :style="session?.backgrounds?.today ? { background:session.backgrounds.today, '--ink':'#272544', '--muted':'#5d5369', '--accent':'#783450', '--soft':'#f5e8ee', color:'#272544' } : undefined" :data-tinted="session?.backgrounds?.today ? 'yes' : undefined" :data-id="current.id">
      <header class="byline">
        <strong>{{ mine ? '我' : partner }}</strong><time>{{ stamp(current.createdAt) }}</time>
        <div v-if="visible.length > 1" class="paging">
          <button class="icon-button" aria-label="更早的分享" :disabled="index >= visible.length - 1" @click="move(1)"><ChevronLeft :size="18" /></button>
          <button class="icon-button" aria-label="更新的分享" :disabled="index === 0" @click="move(-1)"><ChevronRight :size="18" /></button>
        </div>
      </header>
      <button v-if="attachment && failedImage !== attachment" type="button" class="postcard-photo" aria-label="看大图" @click="zoomFailed = false; zoom = attachment">
        <img :key="attachment" :src="url(attachment, fallbackImage === attachment ? 'thumb-jpeg' : 'thumb')" alt="分享的照片" fetchpriority="high" decoding="async" @error="pictureUnavailable" />
      </button>
      <p v-if="attachment && failedImage === attachment" class="postcard-hint">照片暂时打不开<button class="button text" @click="failedImage = ''; fallbackImage = ''">重试</button></p>
      <p v-if="current.kind === 'memory' && !attachment" class="postcard-hint">{{ !gallery ? '相册已关闭' : !current.photoId ? '照片已移出相册' : '联网后可以看照片' }}</p>
      <SkyPrint v-if="current.drawing || replyInk" :card="current" :second="replyInk" :answer="response" />
      <p v-if="current.text && !(current.drawing && current.text === drawingLabel)" class="words">{{ current.text }}</p>
      <blockquote v-if="response" class="paired-response"><strong>{{ mine ? partner : '我' }}</strong>{{ replyInk && response === drawingLabel ? '添上了蓝色的星光' : response }}</blockquote>
      <div v-if="pending" class="delivery">
        <span v-if="pending.blocked">{{ pending.blocked }}<button class="button text" @click="dismissRejectedMoment(pending)">移除本机副本</button></span>
        <button v-else-if="momentNeedsRetry(pending)" class="button text" @click="retryMoment(pending)">重新发送</button>
        <span v-else-if="!online || !session?.csrf">联网后发送</span>
        <Clock3 v-else :size="14" aria-label="等待确认" />
      </div>
      <div v-else-if="!mine && !current.response" class="answer-row">
        <button class="inline-answer" @click="compose(current)"><MessageCircle :size="17" aria-hidden="true" />回一句</button>
        <button v-if="current.drawing" type="button" class="inline-answer add-ink" @click="drawing = { original:current }"><Stars :size="17" aria-hidden="true"/>添一笔</button>
      </div>
      <button v-else-if="mine && !current.response" class="button text retract" :disabled="moving" @click="withdraw">收回分享</button>
      <button v-else-if="current.response && pluginOptions('messages')" class="continue-talk" type="button" @click="continueInMessages(router, current.id, current.response)">接着聊 <ArrowUpRight :size="16" /></button>
    </article>
    <p v-if="error" class="form-error">{{ error }}<button class="button text" @click="refresh">重新查看</button></p>
    <RouterLink v-if="unconfirmed && unconfirmed.id !== current?.id" class="postcard-hint" to="/together?tab=now">有一条分享需要处理 <ArrowUpRight :size="15" /></RouterLink>
    <DrawStars v-if="drawing" :original="drawing.original" @close="drawing = undefined" @sent="drew" />
    <Modal v-if="writing" back-on-android :title="writing.original ? '回给' + partner : '给' + partner" @close="close">
      <form class="form-stack share-form" @submit.prevent="send">
        <img v-if="preview" class="share-preview" :src="preview" alt="发送前预览" />
        <img v-else-if="originalPhoto && gallery" class="share-preview" :src="url(originalPhoto)" alt="正在回应的照片" />
        <Starlines v-if="writing.original?.drawing" :first="writing.original.drawing" thumbnail />
        <blockquote v-if="writing.original?.text">{{ writing.original.text }}</blockquote>
        <p v-if="topic" class="topic-hint">{{ topic }}</p>
        <textarea ref="entry" v-model="draft" :maxlength="preview ? 300 : 600" :rows="preview ? 2 : 4"
          :placeholder="preview ? '想说的话，可不填' : '写一句就好…'" :aria-label="writing.original ? '写下回应' : '写下分享'" />
        <p v-if="composeError" class="form-error" role="alert">{{ composeError }}</p>
        <div class="send-row"><small v-if="preview">照片也会存进共同相册</small><button class="button primary" :disabled="!draft.trim() && !preview"><Send :size="16" />{{ preview && (!online || !session?.csrf) ? '联网后发送' : '发送' }}</button></div>
      </form>
    </Modal>
    <Modal v-if="zoom" back-on-android title="这张照片" @close="zoom = undefined"><img v-if="!zoomFailed" class="full-photo" :src="url(zoom, 'preview')" alt="照片大图" @error="zoomFailed = true" /><p v-else class="postcard-hint">暂时打不开大图<button class="button text" @click="zoomFailed = false">重试</button></p></Modal>
  </section>
</template>

<style scoped src="./postcards.css"></style>
