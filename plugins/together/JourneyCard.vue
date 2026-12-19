<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Check, Footprints, Heart, Home, MapPinCheck, Route } from '@lucide/vue'
import { journeySteps, type JourneyState, type JourneyStep, type JourneyUpdate } from '../../src/shared/journey.js'
import { companion } from '../../src/client/lib/session.js'
import { displayTime, useConnection } from '../../src/client/lib/ui.js'
import { confirmedMessages, queuedMessages, queueMessage } from '../messages/outbox.js'
import Modal from '../../src/client/components/Modal.vue'

const props = defineProps<{ id: string; title: string; day: string; version: number; journey: JourneyState; showTitle?: boolean; time?: string | null }>()
const open = ref(false)
const error = ref('')
const online = useConnection()
const icons = { leaving: Footprints, travelling: Route, arrived: MapPinCheck, home: Home }
const steps = Object.keys(journeySteps) as JourneyStep[]
const pending = computed(() => queuedMessages.value.filter(entry =>
  entry.journey?.id === props.id && entry.journey.version === props.version && entry.journey.day === props.day && !entry.expired))
const last = computed(() => pending.value.at(-1))
// Keep a confirmed transition visible while the refreshed plan travels back.
const recent = ref<JourneyUpdate>()
let receiptTimer: number | undefined
watch(confirmedMessages, messages => {
  const item = messages.at(-1)
  const ref = item?.journey
  if (!item || !ref || ref.id !== props.id || ref.version !== props.version || ref.day !== props.day ||
      (props.journey.mine?.messageId ?? 0) >= item.id) return
  recent.value = { step: ref.step, messageId: item.id, createdAt: item.createdAt }
  window.clearTimeout(receiptTimer)
  receiptTimer = window.setTimeout(() => { recent.value = undefined }, 15000)
})
watch(() => props.journey, () => { recent.value = undefined })
onUnmounted(() => window.clearTimeout(receiptTimer))
const mine = computed(() => recent.value ?? props.journey.mine)
const current = computed(() => last.value?.journey?.step ?? mine.value?.step)
const suggested = computed<JourneyStep>(() => {
  switch (current.value) {
    case 'leaving': case 'travelling': return 'arrived'
    case 'arrived': return 'home'
    default: return 'leaving'
  }
})
const choices = computed(() => [suggested.value, ...steps.filter(step => step !== suggested.value)])
watch(() => [props.id, props.day, props.version], () => { open.value = false; recent.value = undefined })
function send(step: JourneyStep) {
  if (!open.value || current.value === step) return
  const journey = { id: props.id, version: props.version, day: props.day, step }
  if (!queueMessage(journeySteps[step].text, undefined, journey)) {
    error.value = '这台手机暂时存不下留言，请稍后重试。'
    return
  }
  open.value = false
}
</script>

<template>
  <section class="journey-card" :aria-label="title + '的报平安'">
    <div class="journey-state" aria-live="polite">
      <RouterLink v-if="showTitle" class="journey-plan" :to="{ path: '/together', query: { tab: 'wishes', plan: id } }"><template v-if="time">{{ time }} · </template>{{ title }}</RouterLink>
      <p v-if="journey.partner"><Heart :size="15" aria-hidden="true" />{{ companion?.name }} · {{ journeySteps[journey.partner.step].label }} <time>{{ displayTime(journey.partner.createdAt) }}</time></p>
      <p v-if="last?.needsAttention"><RouterLink to="/messages">报平安需要重试</RouterLink></p>
      <p v-else-if="last?.journey">我 · {{ journeySteps[last.journey.step].label }}<small v-if="!online">联网后发出</small></p>
      <p v-else-if="mine">我 · {{ journeySteps[mine.step].label }} <time>{{ displayTime(mine.createdAt) }}</time></p>
      <p v-else-if="!journey.partner">见面路上，捎句话给对方</p>
    </div>
    <button type="button" class="button secondary" @click="error = ''; open = true"><MapPinCheck :size="16" aria-hidden="true" />报平安</button>
    <Modal v-if="open" title="约会报平安" @close="open = false">
      <p class="journey-title">{{ title }}</p>
      <p class="muted">点一句，发到你们的留言里。</p>
      <div class="journey-choices">
        <button v-for="step in choices" :key="step" type="button" class="button outline" :disabled="current === step" @click="send(step)">
          <component :is="icons[step]" :size="18" aria-hidden="true" />
          {{ journeySteps[step].text }}
          <Check v-if="current === step" :size="16" aria-hidden="true" />
        </button>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <RouterLink class="button text" to="/messages">去留言看看</RouterLink>
    </Modal>
  </section>
</template>

<style scoped>
.journey-card { display:flex; align-items:center; flex-wrap:wrap; gap:6px 10px; padding-block:9px; border-top:1px solid var(--border); }
.journey-state { flex:1 1 118px; min-width:0; font-size:13px; line-height:1.6; color:var(--muted); }
.journey-plan { display:block; font-weight:650; color:var(--ink); overflow-wrap:anywhere; }
.journey-state p { display:flex; align-items:center; gap:4px; flex-wrap:wrap; overflow-wrap:anywhere; }
.journey-state svg, .journey-state a { color:var(--accent); }
.journey-state time,.journey-state small { font-size:12px; font-variant-numeric:tabular-nums; }
.journey-card > .button { min-height:44px; padding-inline:12px; }
.journey-title { font-weight:650; overflow-wrap:anywhere; }
.journey-choices { display:grid; gap:8px; margin-top:14px; }
.journey-choices .button { justify-content:flex-start; text-align:start; padding:10px 12px; border-radius:15px; }
.journey-choices .button:first-child { border-color:var(--accent); color:var(--accent); background:var(--soft); }
.journey-choices svg { flex:none; }
</style>
