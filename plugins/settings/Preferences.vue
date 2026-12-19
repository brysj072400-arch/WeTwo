<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Check, Palette, PanelsTopLeft, RotateCcw, Search, Settings2, SlidersHorizontal } from '@lucide/vue'
import { daylight, changeAtmosphere, motionPreference, systemStill } from '../../src/client/lib/atmosphere.js'
import { api, session } from '../../src/client/lib/session.js'
import { messageOf } from '../../src/client/lib/ui.js'
import { settingsRefreshEvent, type BackgroundSection, type Preferences } from './types.js'
import './settings.css'

const choices = [
  { label: '奶油', color: '#FBF3E7' }, { label: '杏桃', color: '#F9EAE0' },
  { label: '玫瑰', color: '#F7E8E8' }, { label: '薰衣草', color: '#F0EBF5' },
  { label: '雾蓝', color: '#E9F0F4' }, { label: '海盐', color: '#E9F2EF' },
  { label: '鼠尾草', color: '#EDF0E4' }, { label: '留白', color: '#FFFDF8' },
]
const surfaces: { id: BackgroundSection; title: string; note: string }[] = [
  { id: 'today', title: '首页分享', note: '照片、文字和星光画的底色' },
  { id: 'question', title: '双人问答', note: '一起 · 今日一问与回答' },
  { id: 'letters', title: '定时信箱', note: '一起 · 留给未来的信' },
  { id: 'wishes', title: '约会清单', note: '一起 · 想做的事情' },
  { id: 'pet', title: '共同宠物', note: '宠物的小窝与互动区' },
  { id: 'gallery', title: '时光相册', note: '相册页标题背景' },
  { id: 'wall', title: '小屋许愿墙', note: '一起 · 记录改进点子' },
  { id: 'journal', title: '小屋记事与日记', note: '一起 · 共同记事与私人日记' },
  { id: 'memory', title: '回忆抽屉', note: '一起 · 随机翻看照片' },
  { id: 'dashboard', title: '纪念日卡片', note: '首页的日期与纪念日' },
  { id: 'messages', title: '留言卡片', note: '留言页对话背景' },
]
const fallback: Preferences = { backgrounds: {}, hiddenModules: [] }
const saved = ref<Preferences>(session.value?.user ? {
  backgrounds: session.value.backgrounds, hiddenModules: session.value.hiddenModules,
} : { ...fallback })
const loading = ref(!session.value?.user)
const busy = ref('')
const error = ref('')
const keyword = ref('')
const preview = ref<{ section: BackgroundSection; color: string | null }>()
const matches = (value: string) => value.toLocaleLowerCase().includes(keyword.value.trim().toLocaleLowerCase())
const visibleSurfaces = computed(() => surfaces.filter(surface => matches(surface.title + ' ' + surface.note)))
const catalog = computed(() => (session.value?.moduleCatalog ?? []).filter(module => module.id !== 'settings' && matches(module.name + ' ' + module.id)))
const displayColor = (section: BackgroundSection) => (preview.value?.section === section ? preview.value.color : saved.value.backgrounds[section]) ?? '#fbf3e7'

async function load() {
  error.value = ''
  try { saved.value = await api<Preferences>('/api/settings') }
  catch (issue) { error.value = messageOf(issue) }
  finally { loading.value = false }
}
async function setBackground(section: BackgroundSection, color: string | null) {
  if (busy.value) return
  busy.value = section
  preview.value = { section, color }
  error.value = ''
  try {
    saved.value = await api<Preferences>(`/api/settings/backgrounds/${section}`, 'PUT', { color })
    window.dispatchEvent(new Event(settingsRefreshEvent))
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = ''; preview.value = undefined }
}
async function setModule(id: string, input: HTMLInputElement) {
  if (busy.value) return
  busy.value = id
  error.value = ''
  try {
    saved.value = await api<Preferences>(`/api/settings/modules/${id}`, 'PUT', { visible: input.checked })
    window.dispatchEvent(new Event(settingsRefreshEvent))
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = ''; input.checked = !saved.value.hiddenModules.includes(id) }
}
watch(() => session.value, value => {
  if (value?.user) saved.value = { backgrounds: value.backgrounds, hiddenModules: value.hiddenModules }
})
watch(() => session.value?.backgrounds, value => { if (value) saved.value.backgrounds = value })
watch(() => session.value?.hiddenModules, value => { if (value) saved.value.hiddenModules = value })
onMounted(() => { void load() })
</script>

<template>
  <section class="settings-page">
    <header class="settings-hero">
      <span class="settings-hero-mark" aria-hidden="true"><SlidersHorizontal :size="25" /></span>
      <div><h1>小屋设置</h1><p>背景颜色与共享功能</p></div>
    </header>
    <section v-if="!keyword" class="panel local-appearance">
      <h2>本机外观</h2>
      <div class="appearance-buttons">
        <button class="sky-option sky-night" type="button" :aria-pressed="!daylight" @click="daylight && changeAtmosphere('day')"><span>星海</span><Check v-if="!daylight" :size="17" /></button>
        <button class="sky-option sky-day" type="button" :aria-pressed="daylight" @click="!daylight && changeAtmosphere('day')"><span>暖昼</span><Check v-if="daylight" :size="17" /></button>
      </div>
      <button class="motion-toggle" type="button" role="switch" :aria-checked="motionPreference || systemStill" :disabled="systemStill" @click="changeAtmosphere('still')">
        {{ systemStill ? '已跟随系统减少动态效果' : '减少动态效果' }}<i aria-hidden="true"></i>
      </button>
    </section>
    <label class="settings-search"><Search :size="19" aria-hidden="true" /><input v-model="keyword" type="search" placeholder="搜索功能或背景" aria-label="搜索小屋设置" /></label>
    <p v-if="keyword && !visibleSurfaces.length && !catalog.length" class="muted" role="status">没有找到相关设置</p>

    <p v-if="error" class="form-error settings-error" role="alert">{{ error }}</p>
    <section v-if="visibleSurfaces.length" class="panel settings-panel">
      <header class="settings-section-heading">
        <span class="settings-section-icon"><Palette :size="20" aria-hidden="true" /></span>
        <div><h2>共享背景</h2><p>选好颜色后，两个人都能看到。</p></div>
      </header>
      <p v-if="loading" class="settings-loading" role="status">正在打开小屋设置…</p>
      <div v-else class="surface-list">
        <article v-for="surface in visibleSurfaces" :key="surface.id" class="surface-setting">
          <div class="surface-preview" :style="{ background: displayColor(surface.id) }" aria-hidden="true"><span>我们的小屋</span><i></i><i></i></div>
          <div class="surface-meta"><h3>{{ surface.title }}</h3><p>{{ surface.note }}</p></div>
          <div class="palette-choices" :aria-label="`${surface.title}背景颜色`">
            <button v-for="choice in choices" :key="choice.color" class="palette-dot" type="button"
              :style="{ '--swatch': choice.color }" :aria-label="choice.label" :aria-pressed="saved.backgrounds[surface.id]?.toUpperCase() === choice.color"
              :disabled="!!busy" @click="setBackground(surface.id, choice.color)">
              <Check v-if="saved.backgrounds[surface.id]?.toUpperCase() === choice.color" :size="15" aria-hidden="true" />
            </button>
            <label class="custom-color" :class="{ 'custom-color-active': saved.backgrounds[surface.id] && !choices.some(choice => choice.color === saved.backgrounds[surface.id]?.toUpperCase()) }">
              <input type="color" :value="saved.backgrounds[surface.id] ?? '#fbf3e7'" :aria-label="`自选${surface.title}背景颜色`" :disabled="!!busy"
                @change="setBackground(surface.id, ($event.target as HTMLInputElement).value)" />
            </label>
            <button v-if="saved.backgrounds[surface.id]" class="reset-color" type="button" :disabled="!!busy" :aria-label="`恢复${surface.title}默认背景`" @click="setBackground(surface.id, null)"><RotateCcw :size="14" /></button>
          </div>
        </article>
      </div>
    </section>

    <section v-if="catalog.length" class="panel settings-panel modules-panel">
      <header class="settings-section-heading">
        <span class="settings-section-icon"><PanelsTopLeft :size="20" aria-hidden="true" /></span>
        <div><h2>你们想在小屋里看到什么</h2><p>关闭后两个人都会暂停使用该功能。重新开启会恢复原有内容。</p></div>
      </header>
      <ul class="module-list">
        <li v-for="module in catalog" :key="module.id" class="module-row">
          <span class="module-indicator" aria-hidden="true"><Settings2 :size="17" /></span>
          <div class="module-copy"><h3>{{ module.name }}</h3><p>{{ !module.serviceEnabled ? '需要在电脑上开启' : saved.hiddenModules.includes(module.id) ? '已暂停' : '使用中' }}</p></div>
          <label class="module-switch" :class="{ 'switch-disabled': !module.serviceEnabled }">
            <input type="checkbox" role="switch" :checked="module.serviceEnabled && !saved.hiddenModules.includes(module.id)" :disabled="!module.serviceEnabled || !!busy"
              :aria-label="`${module.name}开关`"
              @change="setModule(module.id, $event.target as HTMLInputElement)" />
            <span aria-hidden="true"></span>
          </label>
        </li>
      </ul>
    </section>
  </section>
</template>
