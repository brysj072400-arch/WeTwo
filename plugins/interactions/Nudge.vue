<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Heart, MapPinCheck, Sparkles } from '@lucide/vue'
import { api, ApiError, companion, isConnectionError, pluginOptions, profile, readApi } from '../../src/client/lib/session.js'
import { readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { lights, syncSky, updateNight, localWish } from './sky-state.js'
import { displayTime, messageOf } from '../../src/client/lib/ui.js'
import type { NudgeData } from './types.js'
const options = pluginOptions<{ allowNudge: boolean; allowHearts: boolean; nudgeCooldownSeconds: number }>('interactions')
const activity = ref<NudgeData | null>(null)
const accountId = profile.value?.id
const path = '/api/interactions/'
if (accountId && options?.allowNudge) {
  void readCachedPage<NudgeData>(accountId, path).then(saved => {
    if (active && profile.value?.id === accountId && !activity.value && saved) { activity.value = saved; syncSky(accountId,saved,false) }
  })
}
const sending = ref(false)
const sendError = ref('')
const burst = ref(0)
const now = ref(Date.now())
let burstTimer: number | undefined
let active = true
let sendingVersion = 0
let refreshing = false
let refreshQueued = false
const cooledDown = computed(() => now.value >= (activity.value?.sentAt ?? 0) + (options?.nudgeCooldownSeconds ?? 60) * 1000)
const tick = window.setInterval(() => {
  if (document.hidden) return
  const next=Date.now()
  if (Math.floor(next/60000)!==Math.floor(now.value/60000)) updateNight()
  now.value=next
}, 1000)
function hearts() {
  burst.value = Date.now()
  window.clearTimeout(burstTimer)
  burstTimer = window.setTimeout(() => { burst.value = 0 }, 800)
}
function refreshIfQueued() {
  if (active && refreshQueued && !refreshing && !sending.value) void refresh()
}

async function refresh() {
  if (!active || !options?.allowNudge) return
  if (refreshing || sending.value) {
    refreshQueued = true
    return
  }
  refreshing = true
  refreshQueued = false
  const version = sendingVersion
  try {
    const data = await readApi<NudgeData>(path)
    if (active && version === sendingVersion) {
      if ((data.sentAt ?? 0) > (activity.value?.sentAt ?? 0) && sendError.value) sendError.value = ''
      syncSky(accountId,data,!!activity.value || sending.value)
      activity.value = data
      if (accountId) writeCachedPage(accountId, path, data)
      now.value = Date.now()
    }
  } catch { /* The next update or foreground check can retry. */ }
  finally {
    refreshing = false
    refreshIfQueued()
  }
}

async function send() {
  now.value = Date.now()
  if (!options?.allowNudge || !cooledDown.value || sending.value) return
  sending.value = true
  sendingVersion++
  sendError.value = ''
  if (options.allowHearts) hearts()
  try {
    const data = await api<NudgeData>('/api/interactions/nudge', 'POST')
    if (active) {
      syncSky(accountId,data,!!activity.value || sending.value)
      activity.value = data
      if (accountId) writeCachedPage(accountId, path, data)
      now.value = Date.now()
    }
  } catch (error) {
    if (active) {
      const uncertain = isConnectionError(error) || (error instanceof ApiError && error.status >= 500)
      sendError.value = uncertain ? '暂未收到送达确认，正在核对小屋记录。' : messageOf(error)
      if (uncertain || (error instanceof ApiError && error.status === 429)) refreshQueued = true
    }
  } finally {
    sending.value = false
    refreshIfQueued()
  }
}
useLiveRefresh('interactions', refresh, 18)
onUnmounted(() => {
  active = false
  window.clearInterval(tick)
  window.clearTimeout(burstTimer)
})
</script>

<template>
  <section v-if="options?.allowNudge || options?.allowHearts" class="panel nudge-panel" :data-linked="lights === 3 ? 'yes' : undefined">
    <div class="panel-head"><div class="panel-title"><span class="panel-icon"><Heart :size="21" /></span><h2>{{ options?.allowNudge ? '想你了' : '一点心动' }}</h2></div>
      <button v-if="options?.allowHearts" type="button" class="icon-button nudge-spark" aria-label="点亮爱心" @click="hearts(); localWish()"><Sparkles :size="20" />
        <span v-if="burst" :key="burst" class="heart-burst" aria-hidden="true"><Heart v-for="index in 5" :key="index" :size="12 + index" :style="{ '--n': index }" fill="currentColor" /></span></button></div>
    <p v-if="options?.allowNudge && activity?.receivedAt" class="muted nudge-text" aria-live="polite">{{ companion?.name }} 在 {{ displayTime(activity.receivedAt, true) }} 送来一份想念。<span v-if="lights === 3 && pluginOptions('dashboard')">两颗星连在一起了。</span></p>
    <div class="nudge-actions">
      <button v-if="options?.allowNudge" class="button primary" type="button" :disabled="sending || !cooledDown" @click="send"><Heart :size="17" /><span aria-live="polite">{{ sending ? '正在送出…' : !cooledDown ? '想念已送达' : '送个想念' }}</span></button>
      <RouterLink v-if="pluginOptions('messages')" class="button outline general-checkin" to="/messages?checkIn=1"><MapPinCheck :size="17" aria-hidden="true" /> 报平安</RouterLink>
    </div>
    <p v-if="sendError" class="form-error nudge-error" role="alert">{{ sendError }}</p>
  </section>
</template>
<style scoped>
.nudge-panel { position:relative; background:linear-gradient(110deg,var(--surface),color-mix(in srgb,var(--surface),var(--soft) 57%)); }
.nudge-panel .panel-head { margin-bottom:8px; }
.nudge-panel .nudge-actions .button { flex:1; min-width:max-content; padding:0 9px; }
@media (max-width:760px) {
  .nudge-panel { display:flex; align-items:center; flex-wrap:wrap; gap:5px 8px; padding:9px 12px; }
  .nudge-panel .panel-head { margin:0; order:2; }
  .nudge-panel .panel-title { position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden; }
  .nudge-panel .nudge-actions { flex:1 1 205px; }
  .nudge-panel .nudge-text { width:100%; margin:3px 2px; font-size:13px; }
  .nudge-panel .nudge-spark { min-width:44px; min-height:44px; }
}
.nudge-text { margin-bottom: 12px; overflow-wrap: anywhere; }
.nudge-actions { display:flex; flex-wrap:wrap; gap:8px; }
.nudge-error { margin-top: 8px; }
.nudge-spark { position: relative; }
.heart-burst { color: var(--accent); position: absolute; inset: 0; pointer-events: none; }
.heart-burst svg { position: absolute; left: 18px; top: 16px; opacity: 0; animation: heart-rise .72s cubic-bezier(.18,.8,.72,1) both; animation-delay: calc(24ms * var(--n)); }
@keyframes heart-rise { 12% { opacity: 1; } 73% { opacity: .8; } to { opacity: 0; transform: translate(calc((var(--n) - 3) * 16px), calc(-16px - var(--n) * 6px)) rotate(calc((var(--n) - 3) * 12deg)); } }
@media (prefers-reduced-motion: reduce) { .heart-burst { display: none; } }
</style>
