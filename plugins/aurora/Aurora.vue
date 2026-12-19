<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { RotateCcw, Shuffle, Sparkles } from '@lucide/vue'
import { still } from '../../src/client/lib/atmosphere.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { calendarDay } from '../../src/shared/protocol.js'
import { api, timeZone } from '../../src/client/lib/session.js'
import { messageOf, useForegroundPoll } from '../../src/client/lib/ui.js'
import { mountSky } from './sky.js'
import invitations from './invitations.json'

type Sky = { day:string; mine:boolean; theirs:boolean }
const sky = ref<Sky>()
const night = ref<HTMLCanvasElement>()
const busy = ref(false)
const error = ref('')
const choice = ref(0)
const together = computed(() => sky.value?.mine && sky.value.theirs)
const text = computed(() => together.value ? '看，我们点亮了同一片天。' :
  sky.value?.theirs ? '另一颗星已经亮了。' : sky.value?.mine ? '你的星星，今晚一直在这里。' :
    invitations[choice.value % invitations.length])
let version = 0
let pending = false
async function read() {
  if (busy.value) { pending = true; return }
  const serial = ++version
  try {
    const next = await api<Sky>('/api/aurora/')
    if (version===serial) { sky.value=next; error.value='' }
  } catch { if (version===serial) error.value='连上小屋后，再看看这片天。' }
}
async function toggle() {
  if (busy.value || !sky.value) return
  ++version
  error.value=''
  busy.value=true
  const previous=sky.value
  try {
    sky.value = await api<Sky>('/api/aurora/', 'PUT', {day:previous.day, lit:!previous.mine})
  } catch (issue) {
    error.value=messageOf(issue)
    pending=true
  } finally {
    busy.value=false
    if (pending) { pending=false; void read() }
  }
}
let stop: (()=>void) | undefined
useLiveRefresh('aurora',read,25)
useForegroundPoll(() => { if (sky.value && sky.value.day !== calendarDay(new Date(), timeZone.value)) void read() }, 20)
onMounted(()=>{
  if (night.value) stop=mountSky(night.value,()=>[!!sky.value?.mine,!!sky.value?.theirs],()=>still.value)
})
onBeforeUnmount(()=>{stop?.(); ++version})
</script>

<template>
  <section class="aurora-room" aria-label="双人极光" :data-lights="sky?.mine ? 'mine' : 'other'" :data-phase="together?'both':sky?.mine || sky?.theirs?'one':'empty'">
    <canvas ref="night" aria-hidden="true"></canvas>
    <div class="sky-head"><span><Sparkles :size="16" /> 双人极光</span>
      <button v-if="!sky?.mine && !sky?.theirs && invitations.length>1" aria-label="换一句邀请" type="button" @click="choice++"><Shuffle :size="17" /></button>
    </div>
    <div class="sky-foot">
      <h2 aria-live="polite">{{ text }}</h2>
      <p v-if="error" role="status">{{ error }}</p>
      <p v-else>{{ together?'这片光会留到午夜。':'一人一颗星，相遇就有极光。' }}</p>
      <button v-if="error" class="sky-light" @click="read" type="button">再看一次</button>
      <button v-else class="sky-light" type="button" :disabled="!sky || busy" :aria-pressed="!!sky?.mine" @click="toggle">
        <component :is="sky?.mine?RotateCcw:Sparkles" :size="15" />{{ sky?.mine?'收回我的星星':'点亮我的星星' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.aurora-room{position:relative;isolation:isolate;min-height:308px;border-radius:var(--curve,24px);overflow:hidden;background:radial-gradient(ellipse at 65% 42%,#314b85,#0c1435 66%);color:#fff;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 8px 24px #0712351a}
.aurora-room canvas,.aurora-room::after{position:absolute;inset:0;z-index:-1;width:100%;height:100%}
.aurora-room::after{content:'';background:linear-gradient(0deg,#070f2def,#07122f99 32%,transparent 66%,#05102c63)}
.sky-head,.sky-head span,.aurora-room button{display:flex;align-items:center;gap:8px;color:inherit}
.sky-head{padding:10px 12px 0 21px;height:56px;justify-content:space-between;font-size:14px;font-weight:650}
.aurora-room button{border:none;min-height:44px;min-width:44px;justify-content:center;background:none}
.sky-foot{padding:32px 21px 21px}
.aurora-room .sky-foot h2{font:700 clamp(18px,5vw,23px)/1.4 var(--system-font);letter-spacing:0;color:white;margin:0}
.sky-foot p{font-size:13px;line-height:1.6;color:#d9e7ff;margin:4px 0 14px}
.aurora-room .sky-light{border-radius:100px;background:#f9fbff;color:#10234b;padding:0 19px;font-size:14px;font-weight:650;transition:transform .2s}
.aurora-room .sky-light[aria-pressed=true]{background:#eaf9ff1f;border:1px solid #d4ecff70;color:#fff}
.aurora-room .sky-light:active{transform:scale(.96)}
</style>
