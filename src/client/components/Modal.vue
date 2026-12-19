<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { still } from '../lib/atmosphere.js'
import { inAndroidApp } from '../lib/android.js'
import { X } from '@lucide/vue'
const props = defineProps<{ title: string; backOnAndroid?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const modal = ref<HTMLDialogElement>()
const label = useId()
const route = useRoute()
const compact = window.matchMedia('(max-width:540px)')
let drag: { id:number; start:number; down:number; height:number; last:number; time:number; speed:number } | undefined
let closing: number | undefined
const dirty = ref(false)
function pullStart(e:PointerEvent) {
  const layer = modal.value
  if (!layer || !compact.matches || !e.isPrimary || e.button !== 0 || closing !== undefined ||
      (e.target as Element).closest('button')) return
  const header = e.currentTarget as HTMLElement
  header.setPointerCapture(e.pointerId)
  const matrix = getComputedStyle(layer).transform
  const shifted = matrix === 'none' ? 0 : new DOMMatrix(matrix).m42
  drag = { id:e.pointerId, start:e.clientY - shifted, down:e.clientY, height:layer.offsetHeight, last:e.clientY, time:e.timeStamp, speed:0 }
  layer.classList.add('pulled','tracking')
  pullMove(e)
}
function pullMove(e:PointerEvent) {
  const g = drag, layer = modal.value
  if (!g || !layer || g.id !== e.pointerId) return
  const dt = e.timeStamp - g.time
  if (dt > 0) {
    g.speed = (e.clientY - g.last) / dt
    g.last = e.clientY
    g.time = e.timeStamp
  }
  const delta = e.clientY - g.start
  const travel = delta < 0 ? Math.max(-10, delta * .1) : Math.min(g.height + 24, delta)
  layer.style.setProperty('--pull',travel + 'px')
  layer.style.setProperty('--shade',String(Math.max(.15, Math.min(1, 1 - travel / g.height))))
}
function restore() {
  const layer = modal.value
  if (!layer) return
  layer.classList.remove('tracking','leaving')
  layer.style.removeProperty('--pull')
  layer.style.removeProperty('--shade')
}
function dismiss() {
  const layer = modal.value
  if (!layer || closing !== undefined) return
  drag = undefined
  if (!compact.matches || still.value) { restore(); emit('close'); return }
  layer.classList.remove('tracking')
  layer.classList.add('pulled','leaving')
  layer.style.setProperty('--pull','calc(100% + 28px)')
  layer.style.setProperty('--shade','0')
  closing = window.setTimeout(() => {
    closing = undefined
    emit('close')
    // A busy parent can decline a close request.
    restore()
  },170)
}
function release(e:PointerEvent) {
  const g = drag
  if (!g || g.id !== e.pointerId) return
  drag = undefined
  const distance = e.clientY - g.down
  const fast = g.speed > .65 && e.timeStamp - g.time < 95 && distance > 34
  // A downward flick should never lose a drawing, selected file or unsaved edits.
  const protectedInput = modal.value?.querySelector('.draw-pad,.share-preview') ||
    (dirty.value && !modal.value?.querySelector('.share-form'))
  if (!protectedInput && e.type === 'pointerup' && (fast || distance > Math.min(152,g.height * .32))) dismiss()
  else restore()
}
const router = useRouter()
let active = true
let entered = false
const pagePath = route.path
const sheet = '#share-sheet'
function popSheet() {
  if (entered && route.path === pagePath && route.hash === sheet && history.state?.pairSheet === label) router.back()
  entered = false
}
onMounted(() => {
  modal.value?.showModal()
  if (!props.backOnAndroid || !inAndroidApp || !['/', '/together'].includes(pagePath) || route.hash === sheet) return
  void router.push({ path: pagePath, query: route.query, hash: sheet, state: { pairSheet: label } }).then(failure => {
    if (failure) return
    entered = true
    if (!active) popSheet()
  })
})
watch(() => route.hash, hash => {
  if (entered && hash !== sheet) {
    entered = false
    emit('close')
  }
})
onBeforeUnmount(() => { active = false; window.clearTimeout(closing); popSheet() })
</script>

<template>
  <dialog ref="modal" class="modal" :aria-labelledby="label" @cancel.self.prevent="dismiss" @click.self="dismiss" @input="dirty = true" @change="dirty = true">
    <section class="modal-body">
      <header class="modal-header" @touchmove="drag && $event.preventDefault()" @pointerdown="pullStart" @pointermove="pullMove" @pointerup="release" @pointercancel="release" @lostpointercapture="release">
        <h2 :id="label">{{ title }}</h2><button type="button" class="icon-button" aria-label="关闭" @click="dismiss"><X :size="21" /></button></header>
      <slot />
    </section>
  </dialog>
</template>
