<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { ArrowUpRight, CalendarHeart, MailOpen, MoonStar, Utensils } from '@lucide/vue'
import PostcardFeed from './PostcardFeed.vue'
import { calendarDay } from '../../src/shared/protocol.js'
import JourneyCard from './JourneyCard.vue'
import { api, pluginOptions, session, timeZone } from '../../src/client/lib/session.js'
import { readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { displayDay, useForegroundPoll } from '../../src/client/lib/ui.js'
import { useTogetherRefresh } from './refresh.js'
import type { TogetherSummary } from './types.js'

const data = ref<TogetherSummary>()
const failed = ref(false)
const partner = computed(() => session.value?.partner?.name ?? '对方')
const today = ref(calendarDay(new Date(), timeZone.value))
const plan = computed(() => journey.value ?? data.value?.planToAnswer ?? data.value?.nextPlan)
const journey = computed(() => {
  const next = data.value?.nextPlan
  return next?.confirmed && next.day === today.value && next.day === data.value?.today && next.journey && next.id &&
    next.version !== undefined && pluginOptions('messages') ? next : undefined
})
const clock = computed(() => new Intl.DateTimeFormat('en-GB', { timeZone: timeZone.value, hour: '2-digit', hourCycle: 'h23' }))
const hour = ref(Number(clock.value.format(new Date())))
useForegroundPoll(() => {
  hour.value = Number(clock.value.format(new Date()))
  today.value = calendarDay(new Date(), timeZone.value)
}, 30)
const evening = computed(() => hour.value >= 21 || hour.value < 4)
const attention = computed(() => {
  const info = data.value
  if (info?.readyLetters) return { text: '有信可以拆了', tab: 'letters' }
  if (info?.question.partnerAnswered && !info.question.ownAnswer) return { text: partner.value + ' 回答了今天的问题', tab: 'question' }
  if (evening.value && info?.lights?.partner && !info.lights.mine) return { text: partner.value + ' 说了晚安', tab: 'daily' }
  return undefined
})
let request: AbortController | undefined
let timeout: number | undefined
async function load() {
  request?.abort()
  const current = new AbortController()
  request = current
  const timer = window.setTimeout(() => current.abort(), 10_000)
  timeout = timer
  const accountId = session.value?.user?.id
  if (!data.value && accountId) {
    const cached = await readCachedPage<TogetherSummary>(accountId, '/api/together/summary')
    if (request === current && accountId === session.value?.user?.id && cached) data.value = cached
  }
  try {
    const result = await api<TogetherSummary>('/api/together/summary', 'GET', undefined, current.signal)
    if (request === current && accountId === session.value?.user?.id) {
      data.value = result
      failed.value = false
      if (accountId) writeCachedPage(accountId, '/api/together/summary', result)
    }
  } catch { if (request === current) failed.value = !data.value }
  finally { window.clearTimeout(timer); if (request === current) request = undefined }
}
useTogetherRefresh(load)
onUnmounted(() => { const current = request; request = undefined; current?.abort(); window.clearTimeout(timeout) })
</script>

<template>
  <section class="today-feature">
    <PostcardFeed />
    <div class="context-strip">
      <RouterLink v-if="data?.moments?.newReplies" to="/together?tab=now">读回应 <ArrowUpRight :size="15" /></RouterLink>
      <RouterLink v-else-if="data?.moments?.incoming" to="/together?tab=now">看看卡片 <ArrowUpRight :size="15" /></RouterLink>
      <RouterLink v-else to="/together?tab=now">全部分享 <ArrowUpRight :size="15" /></RouterLink>
      <RouterLink v-if="attention" :to="{ path: '/together', query: { tab: attention.tab } }">
        <component :is="attention.tab === 'daily' ? MoonStar : MailOpen" :size="15" />{{ attention.text }}
      </RouterLink>
      <RouterLink v-else-if="data?.mealReady && !data.mealChosen" to="/together?tab=daily&meal=1"><Utensils :size="15" />等你选餐</RouterLink>
    </div>
    <JourneyCard v-if="journey?.id && journey.journey && journey.version !== undefined"
      class="home-journey" show-title :time="journey.time" :id="journey.id" :title="journey.title" :day="journey.day" :version="journey.version" :journey="journey.journey" />
    <RouterLink v-if="!journey && plan" :to="{ path: '/together', query: { tab: 'wishes', plan: plan.id } }" class="today-plan">
      <CalendarHeart :size="19" aria-hidden="true" />
      <span v-if="data?.planToAnswer">待你确认 · {{ data.planToAnswer.title }}</span>
      <span v-else>{{ displayDay(plan.day, false) }} {{ plan.time }} · {{ plan.title }}</span>
      <ArrowUpRight :size="16" />
    </RouterLink>
    <button v-if="failed && !data" type="button" class="today-retry" @click="load">重新打开今天的安排</button>
  </section>
</template>

<style scoped>
.today-feature { display:flex; flex-direction:column; min-width:0; }
.context-strip { display:flex; align-items:center; justify-content:space-between; gap:7px; padding-inline:5px; }
.context-strip a,.today-plan { display:flex; align-items:center; gap:5px; color:var(--accent); min-height:44px; font-size:14px; overflow-wrap:anywhere; }
.context-strip a:first-child { flex:none; }
.context-strip a:last-child:not(:first-child) { font-size:13px; }
.today-plan { padding:12px 16px; gap:10px; border-radius:17px; background:var(--surface); }
.today-plan span { flex:1; min-width:0; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.home-journey { background:var(--surface); border:0; padding:10px 14px; border-radius:18px; }
.today-retry { color:var(--muted); font-size:14px; background:none; min-height:44px; border:0; }
</style>
