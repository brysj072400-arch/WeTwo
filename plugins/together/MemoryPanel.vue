<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowUpRight, Images, PenLine, Shuffle } from '@lucide/vue'
import { useRoute } from 'vue-router'
import Modal from '../../src/client/components/Modal.vue'
import { api, profile } from '../../src/client/lib/session.js'
import { readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import PhotoThumb from '../gallery/PhotoThumb.vue'
import type { Photo } from '../gallery/types.js'

const route = useRoute()
const photo = ref<Photo | null>()
const busy = ref(false)
const show = ref(false)
const same = ref(false)
const error = ref('')
const thumbSource = ref('')
const previewReady = ref(false)
const previewFailed = ref(false)
const account = profile.value?.id
const photoSource = computed(() => `/api/gallery/media/${photo.value?.id}/preview?cacheUser=${account ?? ''}`)
const fallbackSource = computed(() => `/api/gallery/media/${photo.value?.id}/thumb-jpeg?cacheUser=${account ?? ''}`)
const printRatio = computed(() => {
  if (!photo.value) return 4 / 3
  return Math.max(3 / 4, Math.min(2, photo.value.width / Math.max(1, photo.value.height)))
})
let controller: AbortController | undefined
let active = true
const memoryKey = 'last-memory'

async function draw() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  same.value = false
  const previous = photo.value?.id
  controller = new AbortController()
  const current = controller
  const timer = window.setTimeout(() => current.abort(), 12_000)
  try {
    const result = await api<{ photo: Photo | null }>(`/api/gallery/memory${previous ? `?exclude=${previous}` : ''}`, 'GET', undefined, current.signal)
    same.value = !!previous && result.photo?.id === previous
    photo.value = result.photo
    if (account && result.photo) writeCachedPage(account, memoryKey, result.photo)
  } catch (issue) { if (active) error.value = messageOf(issue) }
  finally { window.clearTimeout(timer); controller = undefined; busy.value = false }
}
function openPhoto(event: MouseEvent) {
  const thumbnail = (event.currentTarget as HTMLButtonElement).querySelector('img')
  thumbSource.value = thumbnail?.naturalWidth ? thumbnail.currentSrc || thumbnail.src : fallbackSource.value
  previewReady.value = false
  previewFailed.value = false
  show.value = true
}
function thumbnailFailed() {
  const fallback = new URL(fallbackSource.value, window.location.href).href
  thumbSource.value = new URL(thumbSource.value, window.location.href).href === fallback ? '' : fallback
}
onMounted(async () => {
  if (account) {
    const saved = await readCachedPage<Photo>(account, memoryKey)
    if (active && !busy.value && photo.value === undefined && profile.value?.id === account) photo.value = saved
  }
  if (active && route.query.draw === '1' && (navigator.onLine || !photo.value)) void draw()
})
onUnmounted(() => { active = false; controller?.abort() })
</script>

<template>
  <section class="panel memory-panel">
    <header class="room-heading">
      <div><h2>回忆抽屉</h2><p>翻一张旧照片，写下你还记得的小细节。</p></div>
      <button type="button" class="button primary" :disabled="busy" @click="draw"><Shuffle :size="16" aria-hidden="true" /> {{ busy ? '正在找…' : photo ? '再翻一张' : '翻一张' }}</button>
    </header>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <figure v-if="photo" :key="photo.id" class="memory-print" :style="{ '--memory-ratio': printRatio }">
      <PhotoThumb :key="photo.id" :id="photo.id" :label="`放大 ${photo.caption || '这张照片'}`" eager priority from-memory @open="openPhoto" />
      <figcaption><time :datetime="photo.day">{{ displayDay(photo.day) }}</time><p v-if="photo.caption">{{ photo.caption }}</p></figcaption>
      <RouterLink class="button outline memory-write" :to="{ path: '/together', query: { tab: 'now', memory: photo.id } }">
        <PenLine :size="16" aria-hidden="true" /> 给这张照片留句话
      </RouterLink>
      <p v-if="same" class="room-note" role="status">相册里目前只有这一张照片。</p>
    </figure>
    <div v-else class="room-empty memory-empty">
      <span class="memory-album" aria-hidden="true"><Images :size="28" :stroke-width="1.5" /></span>
      <template v-if="photo === null"><p>相册里还没有可以重温的照片。</p><RouterLink class="button outline" to="/gallery">去相册 <ArrowUpRight :size="16" aria-hidden="true" /></RouterLink></template>
      <p v-else-if="busy" role="status">正在翻找照片…</p>
    </div>
  </section>
  <Modal v-if="show && photo" :title="photo.caption || displayDay(photo.day)" @close="show = false">
    <div class="memory-preview" :style="{ '--memory-ratio': printRatio }">
      <img v-if="thumbSource && !previewReady" class="memory-preview-thumb" :src="thumbSource"
        :alt="photo.caption || '相册照片'" @error="thumbnailFailed" />
      <img v-if="!previewFailed" class="memory-preview-full" :class="{ 'is-ready': previewReady }"
        :src="photoSource" :alt="previewReady ? photo.caption || '相册照片' : ''" decoding="async"
        @load="previewReady = true" @error="previewFailed = true" />
      <p v-if="previewFailed && !thumbSource" class="form-error" role="alert">照片暂时打不开，可以关掉后重试。</p>
    </div>
  </Modal>
</template>
