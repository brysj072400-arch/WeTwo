<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ImageOff, RotateCcw } from '@lucide/vue'
import { onRecovery } from '../../src/client/lib/recovery.js'
import { profile } from '../../src/client/lib/session.js'

const props = defineProps<{ id: string; label: string; eager?: boolean; priority?: boolean; fromMemory?: boolean }>()
const emit = defineEmits<{ open: [event: MouseEvent] }>()
const format = ref<'thumb' | 'thumb-jpeg'>('thumb')
const attempt = ref(0)
const ready = ref(false)
const failed = ref(false)
const slow = ref(false)
let timer: number | undefined
const source = computed(() => {
  const query = new URLSearchParams({ cacheUser: String(profile.value?.id ?? '') })
  if (attempt.value) query.set('retry', String(attempt.value))
  return `/api/gallery/media/${props.id}/${format.value}?${query}`
})

function waitForImage() {
  window.clearTimeout(timer)
  slow.value = false
  timer = window.setTimeout(() => { if (!ready.value && !failed.value) slow.value = true }, 6500)
}
function loaded() {
  window.clearTimeout(timer)
  ready.value = true
  slow.value = false
  failed.value = false
}
function retry() {
  format.value = 'thumb-jpeg'
  attempt.value++
  ready.value = false
  failed.value = false
  waitForImage()
}
function imageFailed() {
  if (format.value === 'thumb') {
    format.value = 'thumb-jpeg'
    waitForImage()
  } else {
    window.clearTimeout(timer)
    failed.value = true
  }
}
watch(() => props.id, () => {
  ready.value = failed.value = slow.value = false
  format.value = 'thumb'
  attempt.value = 0
  window.clearTimeout(timer)
  if (props.eager) waitForImage()
})
function retryVisible() {
  if (failed.value && document.visibilityState === 'visible') retry()
}
const stopRecovery = onRecovery(retryVisible)
onMounted(() => {
  if (props.eager) waitForImage()
})
onUnmounted(() => {
  window.clearTimeout(timer)
  stopRecovery()
})
</script>

<template>
  <div class="photo-thumb" :class="{ 'is-memory': fromMemory, 'thumb-ready': ready }">
    <button class="photo-open" type="button" :aria-label="label" @click="emit('open', $event)">
      <img v-if="!failed" :key="source" alt="" decoding="async"
        :loading="eager || format === 'thumb-jpeg' ? 'eager' : 'lazy'" :fetchpriority="priority ? 'high' : undefined" :src="source"
        @load="loaded" @error="imageFailed" />
      <span v-if="!ready" class="thumb-placeholder" aria-hidden="true"><ImageOff v-if="failed" :size="21" /></span>
    </button>
    <button v-if="failed" type="button" class="thumb-retry" @click="retry">
      <RotateCcw :size="14" aria-hidden="true" /><span>重试图片</span>
    </button>
    <span v-else-if="slow" class="thumb-slow" role="status">照片正在加载</span>
  </div>
</template>

<style scoped>
.photo-thumb { position: relative; display: grid; overflow: hidden; aspect-ratio: 1.36; background: var(--soft); }
.photo-open { position: relative; display: block; height: 100%; width: 100%; border: 0; background: transparent; padding: 0; cursor: zoom-in; }
.photo-open:focus-visible { outline-offset: -4px; }
.photo-open img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.photo-open img { opacity:0; transition:opacity var(--motion-state) ease-out; }
.thumb-ready .photo-open img { opacity:1; }
.thumb-placeholder { background:linear-gradient(125deg,#eee0d9,#f3e9e2 50%,#e7d6d1); }
.thumb-placeholder { pointer-events: none; position: absolute; inset: 0; display: grid; place-items: center; color: var(--muted); }
.thumb-retry { position: absolute; z-index:4; bottom: 8px; left: 50%; transform: translateX(-50%); min-height: var(--touch); width: max-content; max-width: calc(100% - 8px); padding: 4px 8px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--accent); font-size: 12px; display: flex; align-items: center; gap: 4px; cursor: pointer; }
.thumb-slow { position:absolute; z-index:3; left:50%; bottom:9px; transform:translateX(-50%); max-width:calc(100% - 14px); padding:4px 8px; border-radius:999px; background:#fffdf8d9; color:var(--muted); font-size:11px; white-space:nowrap; }
.is-memory { aspect-ratio: 4 / 3; }
</style>
