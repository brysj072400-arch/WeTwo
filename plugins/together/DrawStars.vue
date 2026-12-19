<script setup lang="ts">
import { computed, ref, onBeforeUnmount, watch } from 'vue'
import { Heart, Send, Undo2 } from '@lucide/vue'
import { companion, profile, pluginOptions } from '../../src/client/lib/session.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import Modal from '../../src/client/components/Modal.vue'
import { drawingLabel, maxPoints, maxStrokes, packDrawing, unpackDrawing, type Point, type Sketch } from './drawing.js'
import { queueMoment } from './moment-outbox.js'
import type { Moment } from './types.js'
import Starlines from './Starlines.vue'
const props = defineProps<{ original?:Moment }>()
const emit = defineEmits<{ close: []; sent: [] }>()
const id = profile.value?.id
const key = 'stardust:' + (props.original?.id ?? 'new')
const saved = readDraft<{ ink:string; caption:string }>(id,key)
const lines = ref<Sketch>(unpackDrawing(saved?.ink))
const caption = ref(typeof saved?.caption === 'string' ? saved.caption.slice(0,160) : '')
const count = computed(() => lines.value.reduce((total,line) => total+line.length,0))
const ink = computed(() => packDrawing(lines.value))
const error = ref('')
const pad = ref<HTMLElement>()
const captionField = ref<HTMLInputElement>()
function keepCaptionFocus(event:PointerEvent) {
  if (event.isPrimary && event.button === 0 && document.activeElement === captionField.value) event.preventDefault()
}
let pointer: number | undefined
let sent = false
function save() {
  if (sent || !id || profile.value?.id !== id) return
  if (!writeDraft(id,key,ink.value || caption.value ? { ink:ink.value, caption:caption.value } : undefined)) {
    error.value = '暂时无法保存草稿，请留在页面上。'
  }
}
watch(caption,save)
onBeforeUnmount(save)
function position(e:PointerEvent): Point {
  const bounds=pad.value!.getBoundingClientRect()
  return {
    x:Math.max(7,Math.min(473,Math.round((e.clientX-bounds.left)*480/bounds.width))),
    y:Math.max(8,Math.min(252,Math.round((e.clientY-bounds.top)*260/bounds.height))),
  }
}
function limit() {
  error.value='这张画已经画满了，可以撤销上一笔再画。'
}
function down(e:PointerEvent) {
  if (pointer!==undefined || !e.isPrimary || e.button!==0 || !pad.value) return
  if (lines.value.length>=maxStrokes || count.value>=maxPoints) { limit(); return }
  error.value=''
  pointer=e.pointerId
  pad.value.setPointerCapture(pointer)
  lines.value.push([position(e)])
}
function move(e:PointerEvent) {
  if (e.pointerId !== pointer || !pad.value) return
  if (count.value>=maxPoints) { limit(); return }
  const last=lines.value[lines.value.length-1]
  const prev=last[last.length-1], p=position(e)
  if (Math.hypot(p.x-prev.x,p.y-prev.y)>=4) last.push(p)
}
function finish(e:PointerEvent) {
  if (pointer!==e.pointerId) return
  pointer=undefined
  save()
}
function undo() {
  if (pointer!==undefined) return
  lines.value.pop()
  error.value=''
  save()
}
function heart() {
  if (pointer!==undefined) return
  if (lines.value.length>=maxStrokes || count.value+73>maxPoints) { limit(); return }
  const shift = lines.value.length%3
  const answering = !!props.original
  const size = shift===0 ? (answering ? 4.15 : 6.4) : 2.1
  const x = shift===0 ? (answering ? 339 : 240) : shift===1 ? 89 : 395
  const y = shift===0 ? (answering ? 159 : 120) : 83
  lines.value.push(Array.from({length:73},(_,i)=>{
    const t=i*Math.PI/36
    return {x:Math.round(x+size*16*Math.sin(t)**3),
      y:Math.round(y-size*(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t)))}
  }))
  error.value=''
  save()
}
function send() {
  if (sent || pointer!==undefined || !count.value || !id || profile.value?.id!==id || !pluginOptions('together')) return
  const original=props.original
  if(!queueMoment({ id:original?.id ?? crypto.randomUUID(), kind:original?.kind ?? 'good',
    text:caption.value.trim() || drawingLabel, drawing:ink.value, reply:!!original, original })) {
    error.value='没能保存这幅画，先留在这里。'
    return
  }
  sent=true
  writeDraft(id,key)
  emit('sent')
}
</script>
<template>
  <Modal :title="original ? '添上你的星光' : '画给' + (companion?.name ?? '对方')" back-on-android @close="emit('close')">
    <form class="draw-form" @submit.prevent="send">
      <p class="muted">{{ original ? '在金色的笔迹旁，用蓝色接着画。' : '用手指画，或点一下，留下一颗星。' }}</p>
      <div ref="pad" class="draw-pad" role="group" aria-label="星光画布" @pointerdown="down" @pointermove="move" @pointerup="finish"
        @touchmove.prevent @pointercancel="finish" @lostpointercapture="finish" @contextmenu.prevent>
        <Starlines edit :first="original ? original.drawing : ink" :second="original ? ink : undefined" />
      </div>
      <div class="draw-controls">
        <button type="button" class="button text" @click="heart"><Heart :size="16" />画颗心</button>
        <button type="button" class="button text" :disabled="!count" @click="undo"><Undo2 :size="16" />撤销一笔</button>
      </div>
      <input ref="captionField" v-model="caption" maxlength="160" placeholder="捎句话给对方，可不填" aria-label="星光画配文" />
      <p v-if="error" role="alert" class="form-error">{{ error }}</p>
      <button type="submit" class="button primary full-button" :disabled="!count" @pointerdown="keepCaptionFocus"><Send :size="17"/>送出星光画</button>
    </form>
  </Modal>
</template>
<style scoped>
.draw-form { display:grid; gap:10px; }
.draw-form .muted { font-size:14px; }
.draw-pad { position:relative; cursor:crosshair; touch-action:none; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; border-radius:16px; }
.draw-pad > * { pointer-events:none; }
.draw-controls { display:flex; justify-content:space-between; gap:8px; margin-block:-8px; }
.draw-controls .button { min-height:44px; }
.draw-form input { font-size:16px; }
.draw-form :is(input,button) { touch-action:manipulation; }
.draw-form input:focus-visible { outline-width:2px; outline-offset:1px; }
.draw-form .button:focus-visible { outline-offset:-2px; }
@media (max-height:530px) {
  .draw-form { gap:8px; }
  .draw-form .muted { display:none; }
  .draw-pad { width:min(100%, 39dvh); margin:auto; }
  .draw-form input { min-height:44px; padding-block:6px; }
  .draw-form .full-button { min-height:44px; }
}
</style>
