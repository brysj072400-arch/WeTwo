<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { BookHeart, CalendarHeart, Heart, Images, Lamp, ListTodo, MailOpen, MessageCircleHeart, Sparkles } from '@lucide/vue'
import { still } from '../../src/client/lib/atmosphere.js'
import { useRoute } from 'vue-router'
import { pluginOptions, readApi } from '../../src/client/lib/session.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { refreshDashboard } from '../dashboard/state.js'
import { homeCards } from '../../src/client/lib/plugins.js'
import { firstTogether, isTogetherOverview } from './first-page.js'
import { useTogetherRefresh } from './refresh.js'
import QuestionPanel from './QuestionPanel.vue'
import LetterPanel from './LetterPanel.vue'
import WishPanel from './WishPanel.vue'
import MemoryPanel from './MemoryPanel.vue'
import { maxSectionSize, sectionSize, type Answer, type TogetherData, type Wish } from './types.js'
import './together.css'

const sections = [
  { id: 'now', text: '此刻', icon: Heart },
  { id: 'question', text: '互答', icon: MessageCircleHeart },
  { id: 'letters', text: '信箱', icon: MailOpen },
  { id: 'wishes', text: '约会', icon: ListTodo },
  { id: 'memories', text: '回忆', icon: Images },
  { id: 'journal', text: '小本子', icon: BookHeart },
  { id: 'daily', text: '日常', icon: Lamp },
  { id: 'wall', text: '许愿', icon: Sparkles },
] as const
const route = useRoute()
const HutWall = defineAsyncComponent(() => import('./HutWall.vue'))
const JournalPanel = defineAsyncComponent(() => import('../journal/Journal.vue'))
const DailyPanel = defineAsyncComponent(() => import('./DailyPanel.vue'))
const MomentsPanel = defineAsyncComponent(() => import('./MomentsPanel.vue'))
const visibleSections = computed(() => sections.filter(section => {
  if (section.id === 'wall') return pluginOptions('wish-wall')
  if (section.id === 'journal') return pluginOptions('journal')
  return section.id !== 'memories' || pluginOptions('gallery')
}))
const tab = computed(() => visibleSections.value.find(section => section.id === route.query.tab)?.id ?? (route.query.memory ? 'now' : 'hub'))
const strip = ref<HTMLElement>()
function revealRoom(animate = false) {
  const rail = strip.value
  const item = rail?.querySelector<HTMLElement>('[aria-current=page]')
  if (!rail || !item || tab.value === 'hub') return
  const bounds = item.getBoundingClientRect()
  const track = rail.getBoundingClientRect()
  // Only move the horizontal strip. The editor or a deep-linked note owns vertical position.
  rail.scrollBy({left: bounds.left + bounds.width / 2 - track.left - track.width / 2,
    behavior: animate && !still.value ? 'smooth' : 'auto'})
}
const resizeStrip = () => revealRoom()
onMounted(() => {
  revealRoom()
  window.addEventListener('resize',resizeStrip)
})
onUnmounted(() => window.removeEventListener('resize',resizeStrip))
watch([tab,visibleSections], (_next,[previous]) => revealRoom(previous !== 'hub'), {flush:'post'})
const tools = computed(() => homeCards.value.filter(card => card.placement === 'together'))
const descriptions: Record<string, string> = {
  now: '小卡片和星光画', question: '看看彼此的答案', letters: '写给以后的我们', wishes: '约时间，定计划',
  memories: '翻一张旧照片', journal: '清单和私密日记', daily: '吃什么，互道晚安', wall: '想给这里加点什么',
}
const hasOverview = computed(() => isTogetherOverview(tab.value))
const data = ref<TogetherData | undefined>(firstTogether.peek())
const error = ref('')
const moreBusy = ref<'history' | 'letters' | 'wishes'>()
const limit = { history: sectionSize, letters: sectionSize, wishes: sectionSize }
let active = true
const pending = ref(false)
let refreshQueued = false
let controller: AbortController | undefined
const stopPageUpdates = firstTogether.subscribe(updated => {
  if (active) {
    data.value = updated
    error.value = ''
  }
}, issue => { if (active) error.value = messageOf(issue) })

async function refresh(force = false) {
  if (!active || !hasOverview.value) return
  if (pending.value) { refreshQueued = true; return }
  pending.value = true
  const request = new AbortController()
  controller = request
  try {
    let result: TogetherData
    if (Object.values(limit).every(size => size === sectionSize)) result = await firstTogether.read(force)
    else {
      const query = new URLSearchParams(Object.entries(limit).map(([section, size]) => [section, String(size)]))
      result = await readApi<TogetherData>(`/api/together/?${query}`, request.signal)
    }
    if (!active) return
    data.value = result
    error.value = ''
  } catch (issue) { if (active) error.value = messageOf(issue) }
  finally {
    controller = undefined
    pending.value = false
    if (refreshQueued && active) { refreshQueued = false; void refresh() }
  }
}
function changed(answer?: Answer) {
  if (answer && data.value?.today === answer.day) data.value.question = answer
  firstTogether.invalidate()
  void refresh()
}
function wishChanged(wish?: Wish) {
  const current = data.value
  if (wish && current) {
    const items = current.wishes.items
    current.wishes.items = items.some(item => item.id === wish.id)
      ? items.map(item => item.id === wish.id ? wish : item) : [wish, ...items]
  }
  changed()
}
async function more(section: keyof typeof limit) {
  if (moreBusy.value) return
  moreBusy.value = section
  limit[section] = Math.min(maxSectionSize, limit[section] + sectionSize)
  await refresh()
  moreBusy.value = undefined
}
useTogetherRefresh(refresh)
function refreshDates(force = false) {
  if (tab.value === 'hub' && pluginOptions('dashboard')) void refreshDashboard(force)
}
useLiveRefresh('dashboard', refreshDates, 60)
watch(tab, () => refreshDates(true))
watch(tab, () => { if (hasOverview.value) void refresh() })
onUnmounted(() => { active = false; stopPageUpdates(); controller?.abort() })
</script>

<template>
  <section class="together-page">
    <header class="together-header" :class="{ 'together-hub': tab === 'hub' }">
      <div class="together-intro">
        <h1 v-if="tab === 'hub'">一起</h1>
        <RouterLink v-else class="all-rooms" to="/together">‹ 所有功能</RouterLink>
        <div class="together-mark" aria-hidden="true"><CalendarHeart :size="28" :stroke-width="1.45" /></div>
      </div>
      <nav ref="strip" class="together-tabs" aria-label="双人互动">
        <RouterLink v-for="section in visibleSections" :key="section.id" :to="{ path: '/together', query: { tab: section.id } }"
          custom v-slot="{ href, navigate }">
          <a :href="href" :data-room="section.id" :aria-label="section.text" :aria-current="tab === section.id ? 'page' : undefined" :class="{ 'tab-active': tab === section.id }" @click="navigate">
            <component :is="section.icon" :size="18" :stroke-width="1.8" aria-hidden="true" />
            <span class="room-link-copy">{{ section.text }}<small v-if="tab === 'hub'">{{ descriptions[section.id] }}</small></span><span v-if="section.id === 'letters' && data?.readyLetters" class="letter-badge" :aria-label="`${data.readyLetters} 封可拆`">{{ data.readyLetters }}</span>
          </a>
        </RouterLink>
      </nav>
    </header>
    <div v-if="tab === 'hub'" class="pair-tools">
      <div class="hub-links">
        <RouterLink to="/together?tab=daily&meal=1"><Lamp :size="17" />今天吃什么</RouterLink>
        <RouterLink to="/together?tab=question"><MessageCircleHeart :size="17" />今日一问</RouterLink>
      </div>
      <component :is="card.component" v-for="card in tools" :key="card.key" />
    </div>
    <p v-if="error && hasOverview" class="panel together-alert" role="status">{{ data ? '暂时无法同步，正在显示上次读到的内容。' : error }} <button class="button outline" type="button" :disabled="pending" @click="refresh(true)">{{ pending ? '正在重连…' : '重新连接' }}</button></p>
    <div v-if="tab === 'now'" class="room"><MomentsPanel /></div>
    <div v-if="tab === 'wall'" class="room"><HutWall /></div>
    <div v-if="tab === 'journal'" class="room"><JournalPanel /></div>
    <div v-if="tab === 'memories'" class="room"><MemoryPanel /></div>
    <div v-if="tab === 'daily'" class="room"><DailyPanel /></div>
    <template v-if="data">
      <div v-show="tab === 'question'" class="room"><QuestionPanel :question="data.question" :history="data.history" :busy="moreBusy === 'history'" @changed="changed" @more="more('history')" /></div>
      <div v-show="tab === 'letters'" class="room"><LetterPanel :today="data.today" :letters="data.letters" :busy="moreBusy === 'letters'" @changed="changed()" @more="more('letters')" /></div>
      <div v-show="tab === 'wishes'" class="room"><WishPanel :wishes="data.wishes" :today="data.today" :busy="moreBusy === 'wishes'" @changed="wishChanged" @more="more('wishes')" /></div>
    </template>
    <section v-else-if="!error && hasOverview" class="panel room-loading" role="status">正在打开 {{ visibleSections.find(section => section.id === tab)?.text }}…</section>
    <time v-if="data && tab === 'question'" class="room-date" :datetime="data.today">{{ displayDay(data.today) }}</time>
  </section>
</template>

