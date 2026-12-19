<script setup lang="ts">
import { ref, watch } from 'vue'
import { ArrowUpRight } from '@lucide/vue'
import { readCachedPage } from '../../src/client/lib/offline-cache.js'
import { profile, session } from '../../src/client/lib/session.js'
import { displayDay } from '../../src/client/lib/ui.js'
import { firstPhotos, photoListPath } from './first-page.js'
import type { Photo, PhotoList } from './types.js'

const memory = ref<{ photo: Photo; src: string }>()

watch(() => session.value?.csrf ? profile.value?.id : undefined, async (account, _previous, cleanup) => {
  memory.value = undefined
  let active = true
  let src: string | undefined
  cleanup(() => {
    active = false
    if (src) URL.revokeObjectURL(src)
  })
  if (!account || !('caches' in window)) return
  try {
    const cacheName = `xiaowu-media-${account}`
    if (!await caches.has(cacheName)) return
    const photos = firstPhotos.peek() ?? await readCachedPage<PhotoList>(account, photoListPath)
    if (!active || !photos?.items.length) return
    const indexed = new Map(photos.items.map(photo => [photo.id, photo]))
    const cache = await caches.open(cacheName)
    const candidates = new Map<string, Request>()
    for (const request of await cache.keys()) {
      const url = new URL(request.url)
      const match = /^\/api\/gallery\/media\/([^/]+)\/(thumb|thumb-jpeg)$/.exec(url.pathname)
      if (url.origin === location.origin && url.searchParams.get('cacheUser') === String(account) && match && indexed.has(match[1])) {
        candidates.set(match[1], request)
      }
    }
    const choices = [...candidates.entries()]
    if (!choices.length) return
    const [id, request] = choices[Math.floor(Math.random() * choices.length)]
    const response = await cache.match(request)
    if (!response?.ok || !response.headers.get('Content-Type')?.startsWith('image/')) return
    const picture = await response.blob()
    const photo = indexed.get(id)
    if (!active || !photo || !picture.size) return
    src = URL.createObjectURL(picture)
    memory.value = { photo, src }
  } catch { /* The home page opens normally when local storage is unavailable. */ }
}, { immediate: true })
</script>

<template>
  <RouterLink v-if="memory" class="panel home-memory"
    :to="{ path: '/together', query: { tab: 'now', memory: memory.photo.id } }">
    <img :src="memory.src" alt="" decoding="async" @error="memory = undefined" />
    <div><time :datetime="memory.photo.day">{{ displayDay(memory.photo.day, false) }}</time><h2>想起这一天</h2><span>给这张照片留句话</span></div>
    <ArrowUpRight :size="19" aria-hidden="true" />
  </RouterLink>
</template>

<style scoped>
.home-memory { display: grid; grid-template-columns: clamp(64px, 23%, 105px) minmax(0, 1fr) auto; align-items: center; gap: 13px; background: #f8ece6; color: #52343c; }
.home-memory img { aspect-ratio: 1; width: 100%; object-fit: cover; border: 4px solid #fffaf4; border-radius: 13px; box-shadow: 0 4px 12px #5a362416; }
.home-memory time { color: #775653; font-size: 12px; }
.home-memory h2 { margin: 2px 0; font: 650 19px/1.3 var(--display-font); }
.home-memory span { color: #775653; font-size: 13px; }
.home-memory :deep(svg) { color: var(--accent); }
</style>
