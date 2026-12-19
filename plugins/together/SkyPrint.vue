<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { randomSequence } from '../dashboard/shore.js'
import { Maximize2, RotateCcw } from '@lucide/vue'
import { still, theatreOpen } from '../../src/client/lib/atmosphere.js'
import { companion, profile, timeZone } from '../../src/client/lib/session.js'
import { calendarDay } from '../../src/shared/protocol.js'
import { displayDay } from '../../src/client/lib/ui.js'
import Modal from '../../src/client/components/Modal.vue'
import Shoreline from '../dashboard/Shoreline.vue'
import { drawingLabel } from './drawing.js'
import type { Moment } from './types.js'
import Starlines from './Starlines.vue'

const props = defineProps<{ card: Moment; second?:string | null; answer?:string | null; archive?:boolean }>()
const opened = ref(false)
const play = ref(0)
watch(opened, value => { theatreOpen.value = value }, { flush:'sync' })
onBeforeUnmount(() => { if (opened.value) theatreOpen.value = false })
// A stable field per drawing. Four SVG paths cover the sky instead of hundreds of elements.
const skyDust = computed(() => {
  if (!opened.value) return []
  const random = randomSequence(props.card.createdAt)
  return Array.from({length:4},(_,level) => Array.from({length:235-level*62}, () =>
    'M'+Math.round(random()*400)+' '+Math.round(random()*750)+'h.1').join(''))
})
const author = computed(() => props.card.authorId === profile.value?.id)
const names = computed(() => {
  const pair = [profile.value?.name ?? '我', companion.value?.name ?? '你']
  return author.value ? pair : pair.reverse()
})
const date = computed(() => displayDay(calendarDay(new Date(props.card.createdAt),timeZone.value)))
</script>

<template>
  <div class="sky-print">
    <Starlines :key="second || ''" :first="card.drawing" :second="second" :archive="archive">
    <button type="button" class="open-sky" :class="{wide:still}" aria-label="在夜空中看画" @click="opened=true">
      <Maximize2 :size="15" aria-hidden="true"/>
    </button>
    </Starlines>
  </div>
  <Modal v-if="opened" title="同一片夜空" back-on-android @close="opened=false">
    <div class="sky-theatre">
      <svg class="sky-dust" viewBox="0 0 400 750" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <path v-for="(dust,index) in skyDust" :key="index" :d="dust" :stroke="index===2 ? '#ffddae' : '#d0dcff'"
          :stroke-width=".65+index*.45" stroke-linecap="round" :opacity=".37+index*.12" />
      </svg>
      <span v-if="!still" class="sky-meteor" :key="play" aria-hidden="true"></span>
      <div class="sky-view">
        <p class="sky-date">{{ date }}</p>
        <div class="sky-names"><span>{{ names[0] }}</span><i aria-hidden="true">✦</i><span>{{ names[1] }}</span></div>
        <Starlines :key="play + ':' + (second || '')" :first="card.drawing" :second="second" theatre/>
        <div class="sky-words">
          <p><b>{{ names[0] }}</b>{{ card.text && card.text !== drawingLabel ? card.text : '画下了一片星光' }}</p>
          <p v-if="answer"><b>{{ names[1] }}</b>{{ second && answer === drawingLabel ? '添上了蓝色的星光' : answer }}</p>
        </div>
        <button v-if="!still" class="sky-replay" type="button" @click="play++"><RotateCcw :size="15" aria-hidden="true"/>再看一次</button>
      </div>
      <div class="tide"><Shoreline theatre :pulse="play" /></div>
    </div>
  </Modal>
</template>

<style scoped>
.sky-print { position:relative; margin-bottom:6px; }
.sky-print .starlines { margin-bottom:0; }
.open-sky { position:absolute; display:flex; justify-content:flex-start; align-items:flex-start; z-index:1; top:0; left:0; width:calc(100% - 48px); height:100%; padding:15px; -webkit-tap-highlight-color:transparent; background:none; border:none; border-radius:16px; color:#fffbf5; cursor:zoom-in; }
.open-sky svg { opacity:.83; } .open-sky.wide { width:100%; }
.open-sky:focus-visible { outline-color:#ffe1b7; outline-offset:-4px; }
.sky-theatre { display:flex; flex-direction:column; align-items:center; justify-content:space-between; min-height:calc(100dvh - var(--hut-safe-top) - 60px); position:relative; isolation:isolate; overflow:hidden; color:#fff8eb; }
.sky-theatre::before,.sky-theatre::after { content:''; position:absolute; inset:0; z-index:-1; pointer-events:none; }
.sky-theatre::before { background:radial-gradient(ellipse at 32% 32%,#465eac61,transparent 38%),radial-gradient(ellipse at 86% 41%,#894e9152, transparent 42%); }
.sky-dust { position:absolute; inset:0; width:100%; height:85%; opacity:.84; pointer-events:none; mask-image:linear-gradient(transparent,#111 12%,#111 57%,transparent); }
.sky-meteor { position:absolute; top:9%; right:0; width:19%; height:1.5px; transform:rotate(-28deg); background:linear-gradient(90deg,#ffe9cb,transparent); opacity:0; pointer-events:none; animation:print-meteor 1.55s .38s ease-out; }
.sky-meteor::before { position:absolute; content:''; left:0; top:-1px; width:3px; height:3px; border-radius:50%; background:#fff7d6; box-shadow:0 0 7px 3px #ffd5bb66; }
@keyframes print-meteor { 0% { transform:rotate(-28deg) translateX(60%); } 32% { opacity:1; } 100% { opacity:0; transform:rotate(-28deg) translateX(-340%); } }
.sky-view { display:flex; flex-direction:column; align-items:center; z-index:1; width:100%; flex:1; padding:clamp(4px,4dvh,38px) 10px 4px; justify-content:space-evenly; gap:10px; }
.sky-names { display:flex; gap:14px; align-items:center; justify-content:center; width:100%; font:500 clamp(22px,5.5vw,32px)/1.4 var(--display-font); letter-spacing:.1em; }
.sky-names span { min-width:0; max-width:43%; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.sky-names i { color:#ffcd96; font:16px Georgia,serif; text-shadow:0 0 17px #ffab74; }
.sky-date { font-size:13px; letter-spacing:.19em; color:#c8ceef; }
.sky-view .starlines { width:min(100%,61dvh); background:none; overflow:visible; }
.sky-view .starlines::before { display:none; }
.sky-words { display:grid; gap:9px; width:94%; max-height:25dvh; overflow:auto; line-height:1.6; font-size:16px; text-align:center; overflow-wrap:anywhere; white-space:pre-wrap; }
.sky-words b { color:#ffdaa7; font-weight:550; margin-inline-end:10px; font-size:14px; }
.sky-words p+p b { color:#a8eaff; }
.sky-replay { -webkit-tap-highlight-color:transparent; display:inline-flex; align-items:center; gap:7px; padding-inline:18px; min-height:44px; background:#ffffff0d; border:1px solid #ffe4c540; border-radius:30px; font-size:14px; color:#ffecd6; cursor:pointer; }
.tide { position:relative; width:100%; aspect-ratio:800/470; flex:none; margin-top:-3%; mask-image:linear-gradient(transparent,#111 22%); }
.tide::after { content:''; position:absolute; inset:auto 0 0; height:var(--hut-safe-bottom); background:linear-gradient(transparent,#060820); pointer-events:none; }
@media(max-height:640px) and (orientation:landscape){
  .sky-theatre { flex-direction:row; align-items:center; }
  .sky-view { width:52%; padding-top:6px; gap:6px; }
  .sky-view .starlines { width:min(100%,52dvh); }
  .tide { width:46%; align-self:stretch; margin:0; mask-image:linear-gradient(90deg,transparent,#000 23%); }
}
</style>

<style>
.site .modal:has(.sky-theatre) { width:min(100%,530px); max-width:100%; height:100dvh; max-height:100dvh; margin:auto; inset:0; border:0; background:linear-gradient(#080e28,#0e1638 42%,#080e32 76%); color:#ffeed6; border-radius:0; --accent:#ffe4bf; }
.site .modal:has(.sky-theatre) .modal-body { padding:max(2px,var(--hut-safe-top)) 0 0; }
.site .modal:has(.sky-theatre) .modal-header { padding:0 19px; margin:0; height:56px; }
.site .modal:has(.sky-theatre) .modal-header h2 { color:#f0d8bd; font:500 15px/1.4 var(--display-font); letter-spacing:.24em; }
.site .modal:has(.sky-theatre) .modal-header .icon-button { color:#fff1de; background:#ffffff0a; }
.site .modal:has(.sky-theatre) :focus-visible { outline-color:#ffdda7; }
body:has(.sky-theatre) { overflow:hidden; }
@media (max-height:640px) and (orientation:landscape) { .site .modal:has(.sky-theatre) { width:min(100%,980px); } }
</style>
