<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Camera, Check, Pencil, RotateCcw } from '@lucide/vue'
import Shoreline from './Shoreline.vue'
import { useSeason } from '../../src/client/seasons/season.js'
import { flash, lights } from '../interactions/sky-state.js'
import { daylight } from '../../src/client/lib/atmosphere.js'
import EditDate from './EditDate.vue'
import { dashboard, dashboardError, refreshDashboard, changeCover } from './state.js'
import Modal from '../../src/client/components/Modal.vue'
import { displayDay, messageOf, weekday } from '../../src/client/lib/ui.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { api, pluginOptions, profile, session } from '../../src/client/lib/session.js'
import type { Photo, PhotoList } from '../gallery/types.js'
import { firstPhotos } from '../gallery/first-page.js'

const editing = ref(false)
const { active: season, greeting } = useSeason()
const picking = ref(false)
const saving = ref(false)
const loading = ref(false)
const error = ref('')
const selected = ref<string | null>(null)
const photos = ref<Photo[]>([])
const more = ref<number | null>(null)
const fallback = '/assets/startup-postcard.webp'
const failed = ref('')
const canPick = computed(() => Boolean(pluginOptions('gallery')))
const current = computed(() => canPick.value && session.value?.csrf ? dashboard.value?.coverId ?? null : null)
const imageUrl = (id: string | null) => id ? '/api/gallery/media/' + id + '/thumb?cacheUser=' + profile.value?.id : fallback
const cover = computed(() => current.value && failed.value !== current.value ? imageUrl(current.value) : fallback)
watch(current, () => { failed.value = '' })
useLiveRefresh('dashboard', refreshDashboard, 45)
let revision = 0
async function loadChoices(append = false) {
  const request = ++revision
  const offset = append ? more.value : 0
  if (offset === null) return
  loading.value = true
  error.value = ''
  try {
    const page = offset ? await api<PhotoList>('/api/gallery/?offset=' + offset) : await firstPhotos.read()
    if (request !== revision) return
    const byId = new Map((append ? photos.value : []).map(photo => [photo.id, photo]))
    for (const item of page.items) byId.set(item.id, item)
    photos.value = Array.from(byId.values())
    more.value = page.nextOffset
  } catch (issue) { if (request === revision) error.value = messageOf(issue) }
  finally { if (request === revision) loading.value = false }
}
function chooseCover() {
  selected.value = current.value
  photos.value = firstPhotos.peek()?.items ?? []
  picking.value = true
  void loadChoices()
}
async function save() {
  if (saving.value || selected.value === current.value) return
  saving.value = true
  error.value = ''
  try {
    await changeCover(selected.value)
    picking.value = false
    failed.value = ''
  } catch (issue) { error.value = messageOf(issue) }
  finally { saving.value = false }
}
</script>

<template>
  <section class="hero night-cover" :data-lights="lights">
    <img v-if="current && !failed || daylight" class="cover-art" :src="cover" alt="" fetchpriority="high" decoding="async" @error="failed = current ?? ''" />
    <component v-if="season" :is="season.scene" :photo="!!(current && !failed) || daylight" />
    <Shoreline :photo="!!(current && !failed) || daylight || !!season" :lights="lights" :pulse="flash" />
    <div class="hero-content">
      <p v-if="season" class="season-greeting">{{ greeting }}</p>
      <p v-if="dashboard" class="hero-date">{{ displayDay(dashboard.today, false) }} · {{ weekday(dashboard.today) }}</p>
      <template v-if="dashboard?.togetherSince && dashboard.daysTogether !== null">
        <h1 class="hero-kicker">我们在一起</h1>
        <p class="day-count" :aria-label="`在一起第 ${dashboard.daysTogether} 天`">{{ dashboard.daysTogether.toLocaleString('zh-CN') }} <small>天</small></p>
        <button type="button" class="hero-since" aria-label="编辑相恋日期" @click="editing = true">从 {{ displayDay(dashboard.togetherSince) }} 开始 <Pencil :size="12" aria-hidden="true" /></button>
      </template>
      <template v-else>
        <h1>属于我们的日子</h1>
        <p v-if="dashboardError" class="hero-subline" role="alert">{{ dashboardError }}</p>
        <button v-if="dashboard" type="button" class="button" @click="editing = true"><Pencil :size="16" /> 设置相恋日期</button>
        <button v-else-if="dashboardError" type="button" class="button" @click="refreshDashboard(true)">重试</button>
      </template>
    </div>
    <button v-if="canPick && dashboard" type="button" class="icon-button cover-switch" aria-label="更换首页封面" @click="chooseCover"><Camera :size="19" /></button>
    <EditDate v-if="editing" field="togetherSince" @close="editing = false" />
    <Modal v-if="picking" title="我们的封面" @close="!saving && (picking = false)">
      <div class="cover-preview"><img v-if="selected || daylight" :src="imageUrl(selected)" alt="封面预览" /><Shoreline v-else static-art /></div>
      <p class="muted">选一张喜欢的照片，保存后两个人都能看到。</p>
      <div class="cover-choices">
        <button v-for="photo in photos" :key="photo.id" type="button" :disabled="saving"
          :aria-pressed="photo.id === selected" :aria-label="'选作封面 ' + (photo.caption || displayDay(photo.day))" @click="selected = photo.id">
          <img :src="imageUrl(photo.id)" alt="" loading="lazy" decoding="async" />
          <Check v-if="photo.id === selected" :size="22" aria-hidden="true" />
        </button>
      </div>
      <button v-if="more !== null" type="button" class="button text" :disabled="loading" @click="loadChoices(true)">更早的照片</button>
      <RouterLink v-if="!photos.length && !loading && !error" class="button text" to="/gallery">去相册添加照片</RouterLink>
      <p v-if="error" role="alert" class="form-error">{{ error }}</p>
      <div class="form-actions">
        <button type="button" class="button text" :disabled="saving || !selected" @click="selected = null"><RotateCcw :size="15" />默认封面</button>
        <button type="button" class="button primary" :disabled="saving || selected === current" @click="save">保存封面</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.hero.night-cover { isolation:isolate; position:relative; width:100%; min-height:0; height:clamp(194px, 58vw, 342px); overflow:hidden; border:1px solid #ffffff26; background:linear-gradient(#171e55,#704f8e 50%,#e49099 65%,#172346); border-radius:27px; align-items:center; color:white; box-shadow:0 18px 42px #060b2421; }
.hero.night-cover .cover-art { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:0; }
.hero.night-cover::after { content:''; position:absolute; inset:0; z-index:1; background:linear-gradient(90deg,#090f32cc 0%,#10153c72 37%,transparent 61%),linear-gradient(0deg,#0c143362, transparent 23%); pointer-events:none; }
.hero.night-cover .seascape { z-index:1; }
.hero.night-cover .hero-content { position:relative; z-index:2; width:65%; padding:8px 0 12px clamp(18px,5.2vw,34px); text-shadow:0 2px 11px #060b2b65; pointer-events:none; }
.hero.night-cover button { pointer-events:auto; }
.hero .hero-date { color:#efe8fc; font:500 12px/1.5 var(--system-font); letter-spacing:.06em; margin:0 0 19px; }
.hero.night-cover h1 { max-width:none; color:#fff5eb; font:600 clamp(20px,5.4vw,33px)/1.35 var(--display-font); letter-spacing:.07em; }
.hero.night-cover .hero-kicker { font:500 15px/1.5 var(--body-font); letter-spacing:.19em; }
.hero.night-cover .day-count { color:#fff9ee; font:400 clamp(52px,14.5vw,80px)/1.02 Georgia,'Noto Serif',serif; letter-spacing:-.04em; margin:2px 0 9px; }
.hero.night-cover .day-count small { font:500 16px/1 var(--body-font); letter-spacing:0; }
.hero .hero-subline { font-size:12px; letter-spacing:.05em; color:#fff3df; }
.hero.night-cover .button { margin-top:13px; min-height:44px; color:#fff6e7; border:1px solid #fff5ea73; font-size:13px; font-weight:500; background:#141a3e4d; padding-inline:14px; }
.cover-switch { position:absolute; z-index:3; color:#fff6e9; top:5px; right:6px; min-height:44px; min-width:44px; border:none; background:radial-gradient(circle,#0b103878 48%,transparent 52%); }
.hero.night-cover .hero-since { cursor:pointer; display:inline-flex; align-items:center; gap:6px; padding:0 6px; margin:-10px 0 -10px -6px; min-height:44px; border-radius:12px; border:0; background:none; font:500 12px/1.5 var(--body-font); white-space:nowrap; text-shadow:0 1px 6px #030818; color:#fff1e4; }
.hero-since:active,.hero-since:focus-visible { background:#17122966; }
.hero-since svg { opacity:.82; }
.hero.night-cover .hero-content { padding-bottom:7px; }
@media(max-width:350px) { .hero.night-cover .hero-since { font-size:11px; gap:4px; } }
.hero.night-cover button:focus-visible { outline-color:#fff; outline-offset:-4px; }
.cover-preview { position:relative; }
.hero.night-cover .cover-choice-note { margin-top:4px; }
@media(min-width:760px) {
  .hero.night-cover { height:auto; min-height:244px; aspect-ratio:800/470; }
}
@media(max-width:760px) {
  .pair-home:has(.postcard) .hero.night-cover { height:clamp(154px,47vw,287px); }
  .pair-home:has(.postcard) .hero .hero-date { margin-bottom:6px; }
  .pair-home:has(.postcard) .hero.night-cover .day-count { font-size:clamp(42px,12.5vw,60px); margin-bottom:4px; }
}
@media(max-width:355px) {
  .hero.night-cover .hero-content { padding-left:14px; }
  .hero.night-cover h1 { font-size:18px; }
  .hero.night-cover .hero-subline { font-size:11px; }
  .hero.night-cover .hero-kicker { font-size:14px; }
  .hero.night-cover .hero-date { font-size:11px; margin-bottom:10px; }
  .hero.night-cover .button { padding-inline:10px; margin-top:9px; }
}
.cover-preview img,.cover-choices img { display:block; object-fit:cover; width:100%; height:100%; }
.cover-preview { border-radius:17px; overflow:hidden; aspect-ratio:1.86; margin-bottom:10px; }
.cover-choices { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:5px; max-height:min(32dvh,300px); overflow:auto; margin:12px 0; }
.cover-choices button { aspect-ratio:1; min-width:0; position:relative; border:0; border-radius:10px; overflow:hidden; padding:0; background:var(--soft); cursor:pointer; }
.cover-choices button[aria-pressed=true]::after { content:''; position:absolute; inset:0; border:3px solid var(--accent); border-radius:inherit; }
.cover-choices svg { position:absolute; right:4px; bottom:4px; background:var(--accent); color:white; border-radius:50%; padding:3px; }
</style>
