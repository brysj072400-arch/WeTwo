import { pendingPhotoSlot, readCachedPage } from '../../src/client/lib/offline-cache.js'
import { queuedMoments, momentId, queueMoment } from '../together/moment-outbox.js'
import { ref, shallowRef, watch } from 'vue'
import { canSend, onRecovery, retryTime, retryWindow } from '../../src/client/lib/recovery.js'
import { ApiError, isConnectionError, pluginOptions, profile, session, uploadForm } from '../../src/client/lib/session.js'
import { receiptBeforeRetry, withWriteReceipt } from '../../src/client/lib/write-receipt.js'
import { messageOf } from '../../src/client/lib/ui.js'
import { firstPhotos } from './first-page.js'
import { preparePhoto } from './prepare-photo.js'
import type { Photo } from './types.js'

type Selected = { file: File; id: string }
export type Postcard = { id: string; text: string }
type Batch = {
  files: Selected[]; postcard?: Postcard; savedCount?: number; day: string; caption: string; keepOriginal: boolean
  transferId?: string; submittedAt?: number; attempts?: number; retryAt?: number; paused?: boolean; limited?: boolean
}
export const uploading = ref(false)
export const restoringPhoto = ref(false)
export const currentPostcard = shallowRef<{ file: File; text: string }>()
export const orphanPostcard = shallowRef<{ photoId: string; text: string; id: string }>()
export function finishPostcard() {
  const draft = orphanPostcard.value
  if (!owner || profile.value?.id !== owner || !draft || !pluginOptions('together')) return
  if (queuedMoments.value.some(item => item.id === draft.id) || queueMoment({ ...draft, kind: 'memory' })) {
    void pendingPhotoSlot(owner, draft.id)
    orphanPostcard.value = undefined
  }
}
export const progress = ref('')
export const uploadedPercent = ref<number>()
export const uploadNotice = ref('')
export const failedUpload = shallowRef<Batch>()
export const sendingPhotos = shallowRef<Selected[]>([])
export const lastSavedPhoto = shallowRef<Photo>()
let request: AbortController | undefined
let owner: number | undefined
let generation = 0
let resumeTimer: number | undefined
let resumeOnReconnect = false

function stopRetry() {
  window.clearTimeout(resumeTimer)
  resumeOnReconnect = false
}

function armRetry(batch: Batch, wake = false) {
  window.clearTimeout(resumeTimer)
  if (batch.paused || !resumeOnReconnect || !canSend() || !session.value?.csrf || uploading.value || !owner) return
  if (!batch.submittedAt || Date.now() - batch.submittedAt >= retryWindow) {
    stopRetry()
    uploadNotice.value = '上次的照片还在本机，可以继续发送或放弃。'
    return
  }
  const wait = wake && !batch.limited ? 0 : Math.max(0, (batch.retryAt ?? 0) - Date.now())
  resumeTimer = window.setTimeout(() => {
    if (batch === failedUpload.value && canSend() && session.value?.csrf && resumeOnReconnect) void sendPhotos(batch)
  }, wait)
}

async function restoreBatch(account: number, version: number) {
  restoringPhoto.value = true
  try {
    const saved = await readCachedPage<Batch>(account, 'pending-share-photo')
    if (version !== generation || owner !== account || !saved) return
    if (!Array.isArray(saved.files) || !saved.files.length || saved.files.length > 12 ||
        !saved.files.every(item => item && momentId.test(item.id) && item.file instanceof File) ||
        typeof saved.day !== 'string' || typeof saved.caption !== 'string' || typeof saved.keepOriginal !== 'boolean') return
    if (saved.postcard && (!pluginOptions('together') || saved.files.length !== 1 || !momentId.test(saved.postcard.id))) return
    if (!momentId.test(saved.transferId ?? saved.postcard?.id ?? '')) return
    if (saved.postcard && queuedMoments.value.some(item => item.id === saved.postcard?.id)) {
      void pendingPhotoSlot(account, saved.postcard.id)
      return
    }
    if (uploading.value || failedUpload.value) return
    // Never silently resume a legacy draft, a permanent rejection or an old share.
    resumeOnReconnect = Boolean(saved.submittedAt && Date.now() - saved.submittedAt < retryWindow && !saved.paused)
    saved.retryAt = Math.max(saved.retryAt ?? 0, Date.now() + 4_000)
    failedUpload.value = saved
    uploadNotice.value = resumeOnReconnect ? '已保留照片，联网后继续。' : '上次的照片还没发完，可以继续发送。'
    armRetry(saved)
  } finally {
    if (version === generation) restoringPhoto.value = false
  }
}

watch(() => pluginOptions('gallery') ? profile.value?.id : undefined, account => {
  generation++
  stopRetry()
  restoringPhoto.value = false
  request?.abort()
  request = undefined
  currentPostcard.value = undefined
  orphanPostcard.value = undefined
  owner = account
  sendingPhotos.value = []
  uploading.value = false
  failedUpload.value = undefined
  lastSavedPhoto.value = undefined
  progress.value = ''
  uploadNotice.value = ''
  uploadedPercent.value = undefined
  if (account) void restoreBatch(account, generation)
}, { immediate: true, flush: 'sync' })

watch(() => Boolean(pluginOptions('together')), enabled => {
  if (!owner) return
  generation++
  restoringPhoto.value = false
  if (enabled) { void restoreBatch(owner, generation); return }
  if (!currentPostcard.value && !failedUpload.value && !uploading.value) void restoreBatch(owner, generation)
  if (currentPostcard.value || failedUpload.value?.postcard) stopRetry()
  if (currentPostcard.value) {
    request?.abort()
    request = undefined
    currentPostcard.value = undefined
    sendingPhotos.value = []
    uploading.value = false
    uploadedPercent.value = undefined
    progress.value = ''
  }
  if (failedUpload.value?.postcard) {
    failedUpload.value = undefined
    uploadNotice.value = ''
  }
  orphanPostcard.value = undefined
}, { flush: 'sync' })

function reconnect() {
  if (failedUpload.value) armRetry(failedUpload.value, true)
}
onRecovery(reconnect)
watch(() => session.value?.csrf, reconnect)

function recordPhoto(item: Photo) {
  firstPhotos.update(page => {
    const photos = page.items.filter(photo => photo.id !== item.id)
    photos.push(item)
    photos.sort((a, b) => b.day.localeCompare(a.day) || b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    return { items: photos.slice(0, 32), nextOffset: photos.length > 32 ? 32 : page.nextOffset }
  })
  lastSavedPhoto.value = item
}

export async function sendPhotos(batch: Batch) {
  if (uploading.value || !owner || owner !== profile.value?.id || !batch.files.length) return
  if (batch.postcard && (!pluginOptions('together') || batch.files.length !== 1)) return
  if (failedUpload.value && failedUpload.value !== batch) return
  stopRetry()
  const transferId = batch.transferId ?? batch.postcard?.id ?? batch.files[0].id
  // Vue wraps the album selection in proxies. IndexedDB clones plain records and Files only.
  const files = batch.files.map(({ file, id }) => ({ file, id }))
  batch = { ...batch, files, transferId, submittedAt: batch.submittedAt ?? Date.now() }
  const task = new AbortController()
  const account = owner
  request = task
  const isCurrent = () => request === task && owner === account && !task.signal.aborted
  currentPostcard.value = batch.postcard ? { file: batch.files[0].file, text: batch.postcard.text } : undefined
  const remaining = [...batch.files]
  const retry = failedUpload.value
  failedUpload.value = undefined
  uploading.value = true
  sendingPhotos.value = [...remaining]
  uploadNotice.value = ''
  let saved = batch.savedCount ?? 0
  const total = saved + batch.files.length
  try {
    const savedSlot = await pendingPhotoSlot(account, transferId, batch)
    if (!isCurrent()) return
    if (savedSlot === 'busy') {
      failedUpload.value = batch
      uploadNotice.value = '还有照片没发完，请先在原来的窗口完成发送。'
      return
    }
    if (!navigator.onLine || !session.value?.csrf) {
      failedUpload.value = batch
      resumeOnReconnect = true
      uploadNotice.value = savedSlot === 'saved' ? '联网后发送' : '暂时无法保存到手机，请保持页面打开直到联网。'
      return
    }
    for (const { file, id } of batch.files) {
      if (!isCurrent()) return
      const position = (saved + 1) + ' / ' + total
      uploadedPercent.value = undefined
      progress.value = '正在准备照片（' + position + '）'
      let item: Photo | null = null
      if (retry?.files.some(entry => entry.id === id)) {
        item = await receiptBeforeRetry<Photo>('/api/gallery/receipts/' + id, task.signal)
        if (!isCurrent()) return
      }
      if (!item) {
        const photo = batch.keepOriginal ? file : await preparePhoto(file)
        if (!isCurrent()) return
        const form = new FormData()
        form.set('day', batch.day)
        form.set('caption', batch.caption)
        form.set('clientId', id)
        form.set('photo', photo)
        progress.value = '正在上传照片（' + position + '）'
        item = await withWriteReceipt<Photo>('/api/gallery/receipts/' + id, (signal, confirm) =>
          uploadForm<Photo>('/api/gallery/', form, percent => {
            if (!isCurrent()) return
            uploadedPercent.value = percent === 100 ? undefined : percent
            if (percent === 100) confirm()
          }, signal), task.signal, photo => photo.authorId === account)
      }
      if (!isCurrent()) return
      recordPhoto(item)
      if (batch.postcard && isCurrent() && pluginOptions('together')) {
        orphanPostcard.value = { ...batch.postcard, photoId: item.id }
        finishPostcard()
      }
      remaining.shift()
      sendingPhotos.value = [...remaining]
      saved++
    }
    if (!batch.postcard) await pendingPhotoSlot(account, transferId)
    if (isCurrent()) uploadNotice.value = '已保存 ' + saved + ' 张照片'
  } catch (issue) {
    if (!isCurrent()) return
    const limited = issue instanceof ApiError && issue.status === 429
    const temporary = limited || isConnectionError(issue) || (issue instanceof ApiError && issue.status >= 500)
    const attempts = (batch.attempts ?? 0) + 1
    const next = { ...batch, files: remaining, savedCount: saved, attempts, paused: !temporary, limited, retryAt: retryTime(attempts, limited) }
    const stored = await pendingPhotoSlot(account, transferId, next)
    if (!isCurrent()) return
    failedUpload.value = next
    resumeOnReconnect = temporary && stored !== 'busy'
    const detail = stored === 'unavailable' ? '暂时无法保存到手机，请保持页面打开。'
      : isConnectionError(issue) ? '照片已留在本机，联网后继续。' : messageOf(issue)
    uploadNotice.value = (saved ? '已保存 ' + saved + ' 张。' : '') + detail
  } finally {
    if (isCurrent()) {
      request = undefined
      currentPostcard.value = undefined
      sendingPhotos.value = []
      uploading.value = false
      progress.value = ''
      uploadedPercent.value = undefined
      if (failedUpload.value) armRetry(failedUpload.value)
    }
  }
}

export function retryPhotos() {
  const batch = failedUpload.value
  if (!batch) return
  if (!session.value?.csrf || !navigator.onLine) {
    uploadNotice.value = '剩余照片还在，连上小屋后再继续。'
    return
  }
  const next = { ...batch, attempts: 0, retryAt: 0, paused: false, limited: false, submittedAt: Date.now() }
  failedUpload.value = next
  void sendPhotos(next)
}
export function dropPhotos() {
  if (uploading.value || !failedUpload.value) return
  if (!window.confirm('放弃这次还没传完的照片？')) return
  const id = failedUpload.value.transferId ?? failedUpload.value.postcard?.id
  if (owner && id) void pendingPhotoSlot(owner, id)
  stopRetry()
  failedUpload.value = undefined
  uploadNotice.value = ''
}
