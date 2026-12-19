<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { Camera, Clock3, Images, MoreHorizontal, Search, Shuffle, Trash2, Upload } from '@lucide/vue'
import type PhotoSwipeLightbox from 'photoswipe/lightbox'
import { useRouter } from 'vue-router'
import justifiedLayout from 'justified-layout'
import PhotoThumb from './PhotoThumb.vue'
import { calendarDay } from '../../src/shared/protocol.js'
import Modal from '../../src/client/components/Modal.vue'
import { api, pluginOptions, profile, session, timeZone } from '../../src/client/lib/session.js'
import { still } from '../../src/client/lib/atmosphere.js'
import { changeCover } from '../dashboard/state.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { displayDay, messageOf, notify, useConnection } from '../../src/client/lib/ui.js'
import { dropPhotos, failedUpload, lastSavedPhoto, progress, restoringPhoto, retryPhotos, sendingPhotos, sendPhotos, uploadedPercent, uploading, uploadNotice } from './upload.js'
import { firstPhotos } from './first-page.js'
import type { Photo, PhotoList } from './types.js'

const options = pluginOptions<{ allowOriginalDownload: boolean; maxUploadMiB: number }>('gallery')
const router = useRouter()
const initialPage = firstPhotos.peek()
const items = ref<Photo[]>(initialPage?.items ?? [])
const next = ref<number | null>(initialPage?.nextOffset ?? null)
const loading = ref(!initialPage)
const error = ref('')
const formError = ref('')
const keepOriginal = ref(false)
const uploadOpen = ref(false)
const online = useConnection()
const waiting = computed(() => failedUpload.value?.files ?? sendingPhotos.value)
const localImages = ref<{ id: string; src: string }[]>([])
watch(waiting, (selection, _previous, cleanup) => {
  const visible = selection.slice(0, 3).map(({ file, id }) => ({ id, src: URL.createObjectURL(file) }))
  localImages.value = visible
  cleanup(() => { for (const item of visible) URL.revokeObjectURL(item.src) })
}, { immediate: true })
const searchOpen = ref(false)
const photoQuery = ref('')
const photoMonth = ref('')
const hits = ref<PhotoList>()
const searchError = ref('')
const searchBusy = ref(false)
let searchRequest: AbortController | undefined
const photoInputId = useId()
const editing = ref<Photo | null>(null)
const files = ref<{ file: File; id: string }[]>([])
const day = ref('')
const caption = ref('')
const galleryRoot = ref<HTMLElement>()
const busy = ref(false)
let lightbox: PhotoSwipeLightbox | undefined
let viewerLoading = false
let active = true
let refreshing = false
let refreshQueued = false
let revision = 0
let stopPageUpdates = () => {}
type GalleryBox = { left: number; top: number; width: number; height: number }
const galleryLayouts = ref<Record<string, { height: number; boxes: GalleryBox[] }>>({})
let resizeObserver: ResizeObserver | undefined
let layoutFrame = 0
const eagerPhotos = computed(() => new Set(items.value.slice(0, 4).map(photo => photo.id)))
const monthFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long' })
const groups = computed(() => {
  const byMonth = new Map<string, Photo[]>()
  for (const item of items.value) {
    const month = item.day.slice(0, 7)
    if (!byMonth.has(month)) byMonth.set(month, [])
    byMonth.get(month)?.push(item)
  }
  return Array.from(byMonth, ([month, photos]) => ({ month, photos }))
})
function reflowGallery() {
  const root = galleryRoot.value
  if (!root) return
  const measured: typeof galleryLayouts.value = {}
  const grids = new Map(Array.from(root.querySelectorAll<HTMLElement>('.gallery-grid'), node => [node.dataset.month, node]))
  for (const group of groups.value) {
    const grid = grids.get(group.month)
    const width = grid?.clientWidth ?? 0
    if (!width) continue
    if (group.photos.length === 1) {
      const photo = group.photos[0]
      const w = Math.min(width, 620)
      const h = Math.round(Math.max(136, Math.min(434, w * 1.09, w * photo.height / Math.max(photo.width,1))))
      measured[group.month] = { height:h, boxes:[{ left:(width-w)/2, top:0, width:w, height:h }] }
      continue
    }
    const result = justifiedLayout(group.photos.map(photo => photo.width / Math.max(1, photo.height)), {
      containerWidth: width, containerPadding: 0, boxSpacing: { horizontal: 10, vertical: 12 },
      targetRowHeight: Math.max(142, Math.min(238, width * .49)), targetRowHeightTolerance: .24,
      showWidows: true, fullWidthBreakoutRowCadence: false,
    })
    measured[group.month] = { height: Math.ceil(result.containerHeight), boxes: result.boxes }
  }
  galleryLayouts.value = measured
}
function photoPosition(month: string, index: number) {
  const box = galleryLayouts.value[month]?.boxes[index]
  if (!box) return
  const left = `${box.left}px`
  return {
    left: `min(${left}, 100%)`, top: `${box.top}px`,
    width: `min(${box.width}px, max(0px, calc(100% - ${left})))`, height: `${box.height}px`,
  }
}
function monthLabel(month: string) {
  return monthFormatter.format(new Date(`${month}-01T00:00:00Z`))
}
function media(photo: Photo, size: 'thumb' | 'preview' | 'original') {
  return `/api/gallery/media/${photo.id}/${size}?cacheUser=${profile.value?.id ?? ''}`
}
async function refresh(append = false, quietly = false, force = false) {
  if (!active) return
  if (refreshing) {
    if (!append) refreshQueued = true
    return
  }
  let offset = append ? next.value : 0
  if (offset === null) return
  refreshing = true
  const refreshRevision = revision
  if (!quietly) {
    loading.value = true
    error.value = ''
  }
  // Keep the part of the album already loaded when a partner changes it.
  const visibleCount = append ? 0 : items.value.length
  const photos = new Map((append ? items.value : []).map(item => [item.id, item]))
  try {
    do {
      const page: PhotoList = offset === 0
        ? await firstPhotos.read(force)
        : await api<PhotoList>(`/api/gallery/?offset=${offset}`)
      if (!active) return
      if (refreshRevision !== revision) { refreshQueued = true; return }
      for (const item of page.items) photos.set(item.id, item)
      offset = page.nextOffset
    } while (offset !== null && photos.size < visibleCount)
    items.value = Array.from(photos.values())
    next.value = offset
    error.value = ''
  } catch (issue) {
    if (active && refreshRevision === revision) error.value = messageOf(issue)
  } finally {
    refreshing = false
    loading.value = false
    if (refreshQueued && active) {
      refreshQueued = false
      void refresh(false, true)
    }
  }
}
function showUpload() {
  if (failedUpload.value) { retryPhotos(); return }
  if (uploading.value || files.value.length) { uploadOpen.value = true; return }
  day.value = calendarDay(new Date(), timeZone.value)
  caption.value = ''
  files.value = []
  keepOriginal.value = false
  formError.value = ''
  uploadNotice.value = ''
  uploadOpen.value = true
}
function choose(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const selected = Array.from(input.files ?? [])
  if (!selected.length) return
  formError.value = ''
  if (selected.length > 12 || selected.some(file => file.size > (options?.maxUploadMiB ?? 24) * 1024 * 1024)) {
    formError.value = `每次最多选 12 张，每张不超过 ${options?.maxUploadMiB ?? 24} MB。`
    files.value = []
    input.value = ''
  } else files.value = selected.map(file => ({ file, id: crypto.randomUUID() }))
}
function upload() {
  if (uploading.value || !files.value.length) return
  if (restoringPhoto.value || failedUpload.value) {
    formError.value = '请先处理上次选择的照片。'
    return
  }
  const batch = { files: [...files.value], day: day.value, caption: caption.value, keepOriginal: keepOriginal.value }
  files.value = []
  formError.value = ''
  uploadOpen.value = false
  void sendPhotos(batch)
}
watch(lastSavedPhoto, item => {
  if (!item || !active) return
  revision++
  items.value = [...items.value.filter(photo => photo.id !== item.id), item].sort((a, b) =>
    b.day.localeCompare(a.day) || b.createdAt - a.createdAt || b.id.localeCompare(a.id))
  error.value = ''
  if (refreshing) refreshQueued = true
})
watch(uploading, (current, previous) => {
  if (previous && !current && active) {
    uploadOpen.value = false
    void refresh(false, true, true)
  }
})
function edit(photo: Photo) {
  editing.value = photo
  day.value = photo.day
  caption.value = photo.caption
  formError.value = ''
}
async function update(remove: boolean) {
  if (busy.value || !editing.value) return
  if (remove && !window.confirm('从相册移除这张照片？')) return
  busy.value = true
  try {
    const id = editing.value.id
    const accountId = profile.value?.id
    await api(`/api/gallery/${id}`, remove ? 'DELETE' : 'PUT', remove ? undefined : { day: day.value, caption: caption.value })
    if (remove && accountId) navigator.serviceWorker?.controller?.postMessage({ type: 'forget-photo', accountId, id })
    editing.value = null
    firstPhotos.invalidate()
    await refresh()
  } catch (issue) { formError.value = messageOf(issue) }
  finally { busy.value = false }
}
async function findPhotos(offset = 0) {
  searchRequest?.abort()
  const q = photoQuery.value.trim()
  const month = photoMonth.value
  if (!q && !month) return
  const request = new AbortController()
  searchRequest = request
  searchBusy.value = true
  searchError.value = ''
  if (!offset) hits.value = undefined
  try {
    const query = new URLSearchParams({ offset: String(offset), q })
    if (month) query.set('month', month)
    const page = await api<PhotoList>('/api/gallery/search?' + query, 'GET', undefined, request.signal)
    if (!request.signal.aborted) hits.value = { ...page, items: offset ? [...(hits.value?.items ?? []), ...page.items] : page.items }
  } catch (issue) { if (!request.signal.aborted) searchError.value = messageOf(issue) }
  finally { if (searchRequest === request) searchBusy.value = false }
}
watch([photoQuery, photoMonth], () => {
  searchRequest?.abort()
  searchBusy.value = false
  searchError.value = ''
  hits.value = undefined
})
function closeSearch() { searchRequest?.abort(); searchBusy.value = false; searchOpen.value = false }
async function showSearchPhoto(photo: Photo, event: MouseEvent) {
  const slides = hits.value?.items
  closeSearch()
  await nextTick()
  void openViewer(photo, event, slides)
}
async function openViewer(selected: Photo, event: MouseEvent, slides = items.value) {
  if (viewerLoading) return
  viewerLoading = true
  try {
    const [library] = await Promise.all([import('photoswipe/lightbox'), import('photoswipe/style.css')])
    if (active) showViewer(selected, event, library.default, slides)
  } catch {
    if (active) notify(new Error('照片查看器暂时打不开，请重试'))
  } finally { viewerLoading = false }
}
function showViewer(selected: Photo, event: MouseEvent, Lightbox: typeof PhotoSwipeLightbox, slides: Photo[]) {
  const index = slides.findIndex(item => item.id === selected.id)
  if (index < 0) return
  lightbox?.destroy()
  const thumbs = new Map<string, HTMLElement>()
  if (!still.value) {
    for (const node of galleryRoot.value?.querySelectorAll<HTMLElement>('.photo-card[data-frame] .thumb-ready .photo-open') ?? []) {
      const id = node.closest<HTMLElement>('[data-frame]')?.dataset.frame
      if (id) thumbs.set(id, node)
    }
  }
  lightbox = new Lightbox({
    pswpModule: () => import('photoswipe'),
    preload: [0, 1],
    dataSource: slides.map(photo => ({ get element() {
        const node = thumbs.get(photo.id)
        if (!node?.isConnected) return
        const bounds = node.getBoundingClientRect()
        return bounds.bottom > 56 && bounds.top < innerHeight - 76 ? node : undefined
      }, thumbCropped:true, src: media(photo, 'preview'), msrc: media(photo, 'thumb'), width: photo.width, height: photo.height, alt: photo.caption || '相册照片' })),
    bgOpacity: 1, closeTitle: '关闭照片', zoomTitle: '缩放照片', arrowPrevTitle: '上一张', arrowNextTitle: '下一张',
    showHideAnimationType: still.value ? 'none' : thumbs.has(selected.id) ? 'zoom' : 'fade',
    showAnimationDuration: 265, hideAnimationDuration: 215, zoomAnimationDuration: still.value ? 0 : 240,
    easing: 'cubic-bezier(.22,.8,.22,1)',
  })
  lightbox.on('uiRegister', () => {
    const viewer = lightbox?.pswp
    viewer?.ui?.registerElement({
      name: 'hut-caption', order: 9, appendTo: 'root',
      onInit(element, pswp) {
        const text = () => {
          const current = slides[pswp.currIndex]
          element.textContent = current ? `${displayDay(current.day)}${current.caption ? ` · ${current.caption}` : ''}` : ''
        }
        pswp.on('change', text)
        text()
      },
    })
    if (pluginOptions('together')) viewer?.ui?.registerElement({
      name: 'hut-memory', title: '给这张照片留句话', order: 7, isButton: true, appendTo: 'bar', html: '留句话',
      onClick(_event, _element, pswp) {
        const item = slides[pswp.currIndex]
        if (!item) return
        pswp.close()
        void router.push({ path: '/together', query: { tab: 'now', memory: item.id } })
      },
    })
    if (pluginOptions('dashboard')) viewer?.ui?.registerElement({
      name: 'hut-cover', title: '设为两个人的首页封面', order: 8, isButton: true, appendTo: 'root', html: '设为封面',
      async onClick(_event, element, pswp) {
        const item = slides[pswp.currIndex]
        if (!item || element.hasAttribute('disabled') || !window.confirm('把这张照片设为两个人的首页封面？')) return
        element.setAttribute('disabled', '')
        try {
          await changeCover(item.id)
          if (active) {
            pswp.close()
            void router.push('/')
          }
        } catch (issue) { if (active) notify(issue) }
        finally { element.removeAttribute('disabled') }
      },
    })
    if (options?.allowOriginalDownload) viewer?.ui?.registerElement({
      name: 'hut-download', title: '下载原图', order: 8, isButton: true, appendTo: 'bar', html: '原图',
      onClick(_event, _element, pswp) {
        const item = slides[pswp.currIndex]
        if (item) window.location.assign(media(item, 'original'))
      },
    })
  })
  lightbox.on('loadError', () => notify(new Error('照片暂时无法打开，返回相册后可以重试')))
  lightbox.init()
  lightbox.loadAndOpen(index, undefined, { x: event.clientX, y: event.clientY })
}
watch(groups, async () => {
  await nextTick()
  reflowGallery()
}, { flush: 'post', immediate: true })
onMounted(() => {
  stopPageUpdates = firstPhotos.subscribe(page => {
    if (!active) return
    const updated = new Map(items.value.map(item => [item.id, item]))
    for (const photo of page.items) updated.set(photo.id, photo)
    items.value = Array.from(updated.values()).sort((a, b) =>
      b.day.localeCompare(a.day) || b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    next.value = page.nextOffset
    loading.value = false
    error.value = ''
  }, issue => { if (active) error.value = messageOf(issue) })
  if (galleryRoot.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(layoutFrame)
      layoutFrame = requestAnimationFrame(reflowGallery)
    })
    resizeObserver.observe(galleryRoot.value)
  } else window.addEventListener('resize', reflowGallery, { passive: true })
})
useLiveRefresh('gallery', force => refresh(false, true, force), 18)
onUnmounted(() => {
  active = false
  stopPageUpdates()
  searchRequest?.abort()
  resizeObserver?.disconnect()
  cancelAnimationFrame(layoutFrame)
  window.removeEventListener('resize', reflowGallery)
  lightbox?.destroy()
})
</script>

<template>
  <section ref="galleryRoot" class="gallery-view">
    <header class="page-heading gallery-heading">
      <h1>时光相册</h1>
      <div class="gallery-tools">
        <button class="icon-button" type="button" aria-label="查找照片" @click="searchOpen = true"><Search :size="20" /></button>
        <RouterLink v-if="items.length && pluginOptions('together')" class="button outline" to="/together?tab=memories&draw=1"><Shuffle :size="16" aria-hidden="true" /> 重温一张</RouterLink>
        <button v-if="!failedUpload || (online && session?.csrf)" class="button primary" type="button" :disabled="!!editing || restoringPhoto" @click="showUpload"><Upload :size="17" aria-hidden="true" /> {{ uploading ? '查看上传' : failedUpload ? '继续上传' : '上传照片' }}</button>
      </div>
    </header>
    <section v-if="localImages.length" class="local-roll" aria-label="待传照片">
      <div class="local-roll-strip" :class="{ single: localImages.length === 1 }">
        <div class="local-frame" v-for="(picture,i) in localImages" :key="picture.id">
          <Images :size="24" aria-hidden="true"/>
          <img :src="picture.src" decoding="async" :alt="'待上传照片 ' + (i + 1)" @error="($event.target as HTMLImageElement).hidden = true" />
          <b v-if="i === 2 && waiting.length > 3">+{{ waiting.length - 3 }}</b>
        </div>
      </div>
      <span class="local-state"><Clock3 :size="14" aria-hidden="true" />{{ waiting.length }} 张待上传</span>
    </section>
    <div v-if="!uploadOpen && (uploading || uploadNotice)" class="album-status">
      <span role="status">{{ uploading ? progress : uploadNotice }}</span>
      <button v-if="failedUpload" type="button" class="button text" @click="dropPhotos">放弃剩余照片</button>
      <button v-else-if="!uploading" class="button text" type="button" @click="uploadNotice = ''">收起</button>
      <progress v-if="uploading" :value="uploadedPercent" max="100" aria-label="上传进度" />
    </div>
    <div v-if="error && !items.length && !waiting.length" class="panel empty" role="status"><p>{{ error }}</p><button class="button outline" type="button" @click="refresh(false, false, true)">重新加载</button></div>
    <div v-else-if="!items.length && !waiting.length" class="panel empty"><div class="album-art" aria-hidden="true"><i></i><i></i><Images :size="43" :stroke-width="1.6" /></div><h2>{{ loading ? '正在打开相册…' : '相册等着第一张照片' }}</h2><p v-if="!loading" class="muted">支持手机相册里的 JPEG、PNG 和 HEIC 等照片。</p></div>
    <section v-for="group in groups" :key="group.month" class="gallery-month">
      <header class="gallery-month-heading"><h2>{{ monthLabel(group.month) }}</h2><span>{{ group.photos.length }} 个时刻</span><i aria-hidden="true"></i></header>
      <div class="gallery-grid" :data-month="group.month" :style="{ height: (galleryLayouts[group.month]?.height ?? 1) + 'px' }">
        <figure v-for="(photo, index) in group.photos" :key="photo.id" class="photo-card" :data-frame="photo.id" :style="photoPosition(group.month, index)">
          <PhotoThumb :id="photo.id" :eager="eagerPhotos.has(photo.id)" :priority="photo.id === items[0]?.id"
            :label="photo.caption ? `查看照片 ${photo.caption}` : `查看 ${displayDay(photo.day, false)} 的照片`" @open="openViewer(photo, $event)" />
          <figcaption><time :datetime="photo.day">{{ displayDay(photo.day, false) }}</time><p v-if="photo.caption">{{ photo.caption }}</p></figcaption>
          <button v-if="profile?.id === photo.authorId" type="button" class="icon-button photo-actions" aria-label="照片操作" :disabled="uploading" @click="edit(photo)"><MoreHorizontal :size="20" /></button>
        </figure>
      </div>
    </section>
    <button v-if="next !== null" class="button outline gallery-more" type="button" :disabled="loading" @click="refresh(true)">{{ loading ? '加载中…' : '查看更早照片' }}</button>
    <Modal v-if="uploadOpen || editing" :title="editing ? '编辑照片' : '上传照片'" @close="!busy && (uploadOpen = false, editing = null)">
      <form class="form-stack" @submit.prevent="editing ? update(false) : upload()">
        <div v-if="uploadOpen && !uploading" class="file-picker">
          <div class="picker-heading">
            <label :for="photoInputId"><Camera :size="18" aria-hidden="true" /> 从手机相册选择</label>
            <span role="status">{{ !uploading && files.length ? `待上传 ${files.length} 张` : '' }}</span>
          </div>
          <input :id="photoInputId" type="file" accept="image/*" multiple :disabled="uploading"
            :aria-describedby="`${photoInputId}-help`" @change="choose" />
          <p :id="`${photoInputId}-help`">可从系统相册选多张照片，一次最多 12 张。</p>
        </div>
        <label v-if="!uploading">照片日期<input v-model="day" type="date" required min="1900-01-01" max="2199-12-31" :disabled="uploading" /></label>
        <label v-if="!uploading">备注<textarea v-model="caption" rows="2" maxlength="300" :disabled="uploading" placeholder="记下一点当时的心情" /></label>
        <label v-if="uploadOpen && !uploading" class="check-row"><input v-model="keepOriginal" type="checkbox" :disabled="uploading" /> 保留原图（优先画质）</label>
        <div v-if="uploading" class="upload-progress">
          <p role="status">{{ progress }}<template v-if="uploadedPercent !== undefined"> · {{ uploadedPercent }}%</template></p>
          <progress :value="uploadedPercent" max="100" aria-label="当前照片上传进度" />
        </div>
        <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        <div class="form-actions"><button v-if="editing" type="button" class="button text" :disabled="busy" @click="update(true)"><Trash2 :size="17" /> 移除</button>
          <button v-if="uploading" type="button" class="button outline" @click="uploadOpen = false">返回相册，继续上传</button>
          <button v-if="!uploading" type="submit" class="button primary" :disabled="busy || (uploadOpen && !files.length)">{{ editing ? '保存修改' : '上传到相册' }}</button></div>
      </form>
    </Modal>
    <Modal v-if="searchOpen" title="查找照片" @close="closeSearch">
      <form class="form-stack" @submit.prevent="findPhotos()">
        <label>照片备注<input v-model="photoQuery" type="search" maxlength="80" placeholder="例如：海边" /></label>
        <label>拍摄月份<input v-model="photoMonth" type="month" /></label>
        <div class="form-actions"><button type="submit" class="button primary" :disabled="searchBusy || (!photoQuery.trim() && !photoMonth)"><Search :size="16" /> 查找</button></div>
      </form>
      <p v-if="searchError" class="form-error" role="status">{{ searchError }}</p>
      <p v-else-if="hits && !hits.items.length" class="muted" role="status">这个条件下没有照片</p>
      <div v-if="hits?.items.length" class="gallery-search-results">
        <PhotoThumb v-for="photo in hits.items" :key="photo.id" :id="photo.id"
          :label="photo.caption || displayDay(photo.day)" @open="showSearchPhoto(photo, $event)" />
      </div>
      <button v-if="hits?.nextOffset" type="button" class="button outline" :disabled="searchBusy" @click="findPhotos(hits.nextOffset)">更多照片</button>
    </Modal>
  </section>
</template>
<style scoped>
.gallery-search-results { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; margin:10px 0; }
.gallery-search-results :deep(.photo-thumb) { aspect-ratio:1; overflow:hidden; border-radius:9px; }
.gallery-heading { flex-wrap:wrap; align-items:center; gap:10px 15px; padding:13px 0 16px; border-bottom:1px solid var(--border); background:var(--section-gallery,transparent); }
.gallery-heading h1 { font:700 clamp(30px,5vw,44px)/1.2 var(--display-font); color:var(--ink); }
.gallery-tools { display:flex; flex-wrap:wrap; gap:7px; }
.gallery-month + .gallery-month { margin-top: 31px; }
.gallery-month-heading { display:flex; align-items:baseline; gap:9px; margin:5px 1px 12px; }
.gallery-month-heading h2 { color:var(--ink); font:600 21px/1.3 var(--display-font); letter-spacing:.025em; }
.gallery-month-heading > span { color:var(--muted); font-size:11px; white-space:nowrap; }
.gallery-month-heading > i { height:1px; flex:1; margin-inline-start:6px; background:linear-gradient(90deg,var(--border),transparent); }
.gallery-grid { position:relative; width:100%; }
.gallery-month { content-visibility:auto; contain-intrinsic-size:auto 340px; }
.photo-card { position:absolute; min-width:0; overflow:hidden; border-radius:15px; background:var(--section-gallery,var(--surface)); box-shadow:0 9px 26px #44302614; }
:deep(.photo-thumb) { width:100%; height:100%; aspect-ratio:auto; background:#e9ded7; }
:deep(.photo-thumb.is-memory) { aspect-ratio:4/3; }
.photo-card::after { position:absolute; pointer-events:none; content:''; inset:35% 0 0; background:linear-gradient(180deg,transparent 0%,#21181820 35%,#241a1ad9 100%); }
figcaption { position:absolute; z-index:2; right:12px; bottom:10px; left:12px; display:grid; gap:3px; color:#fffaf3; pointer-events:none; }
figcaption time { color:#fff0d9; font-size:11px; text-shadow:0 1px 5px #21181895; }
figcaption p { display:-webkit-box; overflow:hidden; -webkit-box-orient:vertical; -webkit-line-clamp:2; font-size:13px; line-height:1.4; font-weight:600; overflow-wrap:anywhere; text-shadow:0 1px 6px #211818b5; }
.photo-actions { position:absolute; z-index:4; top:7px; right:7px; min-width:42px; width:42px; min-height:42px; border:1px solid #ffffff99; border-radius:50%; background:#fffdf0df; color:#684547; backdrop-filter:blur(8px); }
.file-picker { display: grid; gap: 7px; }
.picker-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; }
.picker-heading label { display: flex; align-items: center; color: var(--accent); cursor: pointer; }
.picker-heading span, .file-picker p { color: var(--muted); font-size: 13px; line-height: 1.4; }
.file-picker input { padding: 0 8px; cursor: pointer; }
.file-picker input::file-selector-button {
  min-height: var(--touch); margin-inline-end: 8px; padding: 0 10px; border: 0; border-radius: 8px;
  background: var(--soft); color: var(--accent); font: inherit; cursor: inherit;
}
.file-picker input:disabled { cursor: default; }
.upload-progress { display: grid; gap: 5px; color: var(--muted); font-size: 13px; }
.local-roll { position:relative; margin:3px 0 6px; }
.local-roll-strip { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; gap:3px; border-radius:16px; overflow:hidden; height:clamp(124px,38vw,222px); }
.local-roll-strip.single { height:clamp(172px,53vw,292px); }
.local-frame { position:relative; display:grid; place-items:center; background:linear-gradient(125deg,var(--soft),var(--surface)); color:var(--accent); }
.local-frame img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.local-frame b { position:absolute; inset:0; display:grid; place-items:center; color:white; font-size:21px; background:#11153561; }
.local-state { position:absolute; left:9px; bottom:9px; display:flex; align-items:center; gap:5px; color:#fffcf6; background:#10142bbd; border-radius:99px; padding:6px 10px; font-size:12px; }
.album-status { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin:0 0 12px; color:var(--muted); font-size:14px; }
.upload-progress progress { width: 100%; height: 8px; accent-color: var(--accent); }
.gallery-more { display: flex; margin: 22px auto 0; }
:global(.pswp:not(.pswp--ui-visible) .pswp__button--hut-cover),
:global(.pswp:not(.pswp--ui-visible) .pswp__hut-caption) { opacity:0; pointer-events:none; }
:global(.pswp button.pswp__button--hut-cover) { position:absolute; margin:0; height:44px; white-space:nowrap; font-family:var(--system-font); line-height:1.3; z-index:15; bottom:calc(12px + var(--hut-safe-bottom)); left:50%; transform:translateX(-50%); min-height:44px; width:max-content; padding-inline:17px; color:white; background:#2c1e25b8; border:1px solid #ffffff80; border-radius:24px; font-size:14px; opacity:1; }
.album-status progress { width:100%; height:5px; accent-color:var(--accent); }
:global(.pswp__hut-caption) { width:max-content; max-width:min(680px,calc(100vw - 32px)); max-height:22dvh; overflow:auto; position: absolute; bottom: calc(70px + var(--hut-safe-bottom)); left: 50%; transform: translateX(-50%); padding: 8px 13px; color: #fff8ef; border-radius: 10px; background: #291a19bd; font: 14px/1.6 var(--system-font); text-align: center; overflow-wrap: anywhere; }
:global(.pswp button.pswp__button--hut-download) { min-width: 48px; min-height: 48px; color: #fff8ef; font-size: 14px; }
:global(.pswp button.pswp__button--hut-memory) { width: auto; min-width: 72px; min-height: 48px; padding: 0 10px; color: #fff8ef; font: 600 14px/1 var(--system-font); }
@media (max-width: 760px) {
  .gallery-month + .gallery-month { margin-top:25px; }
  .gallery-month-heading h2 { font-size:18px; }
  .gallery-heading .button { white-space: nowrap; padding-inline: 11px; }
  .photo-card { border-radius:12px; }
  figcaption { left:9px; right:9px; bottom:8px; }
  figcaption p { font-size:12px; }
  .photo-actions { top:5px; right:5px; width:40px; min-width:40px; min-height:40px; }
}
</style>
