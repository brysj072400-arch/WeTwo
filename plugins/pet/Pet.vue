<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { Heart, PawPrint, Pencil, Sparkles, Cookie, Music2, Check, MoonStar, Shirt } from '@lucide/vue'
import Modal from '../../src/client/components/Modal.vue'
import { api, pluginOptions, profile } from '../../src/client/lib/session.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import { readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import PetSprite from './PetSprite.vue'
import './pet.css'
import type { CareKind, PetOutfit, PetSnapshot, Species } from './types.js'

const kinds = [
  { id: 'cat', label: '小猫', icon: '🐈', note: '安静地蹭蹭你的手心' },
  { id: 'rabbit', label: '兔兔', icon: '🐇', note: '把小小的快乐分给你们' },
  { id: 'fox', label: '小狐狸', icon: '🦊', note: '陪你们探索每个明天' },
] as const
const actions = [
  { id: 'treat', label: '喂点心', past: '喂了一颗点心', icon: Cookie },
  { id: 'cuddle', label: '抱一抱', past: '给了一个抱抱', icon: Heart },
  { id: 'story', label: '唱首歌', past: '唱了一首歌', icon: Music2 },
] as const
const outfits = [
  { id: 'plain', label: '原来的模样' },
  { id: 'bandana', label: '薄荷方巾' },
  { id: 'bow', label: '莓果领结' },
  { id: 'flower', label: '小雏菊' },
] as const
const state = ref<PetSnapshot>()
const editing = ref(false)
const wardrobeOpen = ref(false)
const selectedOutfit = ref<PetOutfit>('plain')
const currentOutfit = computed(() => state.value?.pet?.outfit ?? 'plain')
const name = ref('团团')
const species = ref<Species>('cat')
const pending = ref(false)
const error = ref('')
const feedback = ref('')
const reaction = ref<{ kind: 'pet' | 'play'; count: number; text: string }>()
let reactionTimer: number | undefined
let reactionCount = 0
const partnerCare = computed(() => state.value?.todayCare.filter(event => event.authorId !== profile.value?.id).length ?? 0)
const myCare = computed(() => state.value?.todayCare.filter(event => event.authorId === profile.value?.id).length ?? 0)
const careDays = computed(() => {
  const days = new Map<string, PetSnapshot['recentCare']>()
  for (const event of state.value?.recentCare ?? []) {
    const events = days.get(event.day) ?? []
    events.push(event)
    days.set(event.day, events)
  }
  return [...days].map(([day, events]) => ({ day, events }))
})
let revision = 0
let refreshRequest = 0
async function refresh() {
  const current = revision
  const request = ++refreshRequest
  const accountId = profile.value?.id
  if (!state.value && accountId) {
    const cached = await readCachedPage<PetSnapshot>(accountId, '/api/pet')
    if (current === revision && request === refreshRequest && accountId === profile.value?.id && cached) state.value = cached
  }
  try {
    const result = await api<PetSnapshot>('/api/pet')
    if (current === revision && request === refreshRequest && profile.value?.id === accountId) {
      state.value = result
      error.value = ''
      if (accountId) writeCachedPage(accountId, '/api/pet', result)
    }
  } catch (issue) { if (!state.value) error.value = messageOf(issue) }
}
function edit() {
  name.value = state.value?.pet?.name ?? '团团'
  species.value = state.value?.pet?.species ?? 'cat'
  error.value = ''
  editing.value = true
}
function openWardrobe() {
  selectedOutfit.value = currentOutfit.value
  error.value = ''
  wardrobeOpen.value = true
}
async function perform(path: string, method: string, body: object, success: string) {
  if (pending.value) return
  pending.value = true
  error.value = ''
  feedback.value = ''
  revision++
  try {
    const accountId = profile.value?.id
    const result = await api<PetSnapshot>(path, method, body)
    if (profile.value?.id !== accountId) return
    state.value = result
    if (accountId) writeCachedPage(accountId, '/api/pet', state.value)
    feedback.value = success
    editing.value = false
    wardrobeOpen.value = false
  } catch (issue) { error.value = messageOf(issue) }
  finally {
    revision++
    pending.value = false
    void refresh()
  }
}
function save() {
  if (!name.value.trim()) return
  void perform(state.value?.pet ? '/api/pet' : '/api/pet/adopt', state.value?.pet ? 'PATCH' : 'POST',
    { name: name.value.trim(), species: species.value }, '小伙伴已经准备好了。')
}
function saveOutfit() {
  if (selectedOutfit.value === currentOutfit.value) return
  void perform('/api/pet/outfit', 'PUT', { outfit: selectedOutfit.value }, '换好啦，对方打开也能看到。')
}
function cared(action: CareKind) {
  return state.value?.todayCare.some(event => event.authorId === profile.value?.id && event.action === action)
}
function react(kind: 'pet' | 'play') {
  const pet = state.value?.pet
  if (!pet) return
  const replies = kind === 'pet'
    ? ['眯起眼睛，轻轻蹭了蹭。', '往你手边靠了靠。']
    : ['扑过去拨了一下小球。', '把小球推回了你手边。']
  reaction.value = { kind, count: ++reactionCount, text: pet.name + ' ' + replies[reactionCount % replies.length] }
  window.clearTimeout(reactionTimer)
  reactionTimer = window.setTimeout(() => { reaction.value = undefined }, 2400)
}
useLiveRefresh('pet', refresh, 35)
onUnmounted(() => { revision++; window.clearTimeout(reactionTimer) })
</script>

<template>
  <section class="pet-page">
    <header class="pet-heading"><div><h1>我们的小伙伴</h1><p>两个人的陪伴，养大一个小小的家。</p></div>
      <button v-if="state?.pet" type="button" class="icon-button outline" aria-label="编辑小伙伴" @click="edit"><Pencil :size="19" /></button>
    </header>
    <p v-if="error && !editing && !wardrobeOpen" class="form-error" role="alert">{{ error }} <button v-if="!state" class="button outline" @click="refresh">重试</button></p>
    <p v-if="!state && !error" class="panel muted" role="status">正在打开小窝…</p>
    <section v-if="state" class="pet-room">
      <div class="pet-room-info">
        <span class="pet-stage-label"><PawPrint :size="15" />{{ state.pet ? state.growth.stageName : '等待领养' }}</span>
        <h2>{{ state.pet?.name ?? '小窝有个空位' }}</h2>
        <p>{{ state.pet ? '摸摸它，或者陪它玩一会儿。' : '选一只小猫、兔兔或小狐狸，一起给它取名。' }}</p>
        <template v-if="state.pet">
          <div class="pet-progress"><strong>{{ state.growth.points }} 次陪伴</strong>
            <progress :value="state.growth.progress" max="1" aria-label="成长进度"></progress>
            <small>{{ state.growth.remaining ? '再陪伴 ' + state.growth.remaining + ' 次就会长大一点' : '已经长成小屋家人' }}</small>
          </div>
        </template>
        <button v-else class="button primary" type="button" @click="edit">一起领养</button>
      </div>
      <div class="pet-portrait">
        <button v-if="state.pet" class="pet-touch" type="button" :aria-label="'摸摸' + state.pet.name" @click="react('pet')">
          <span v-if="reaction" :key="reaction.count" class="pet-reaction" :class="'pet-reaction-' + reaction.kind" aria-hidden="true">{{ reaction.kind === 'pet' ? '♡' : '●' }}</span>
          <PetSprite :key="reaction?.count ?? 0" :species="state.pet.species" :stage="state.growth.stage" :outfit="currentOutfit" :reaction="reaction?.kind" />
        </button>
        <PetSprite v-else species="cat" :stage="state.growth.stage" sleeping />
      </div>
      <div v-if="state.pet" class="pet-companionship">
        <button class="button outline" type="button" @click="react('play')">陪它玩球</button>
        <button class="button outline" type="button" @click="openWardrobe"><Shirt :size="17" aria-hidden="true" /> 换装</button>
        <p class="pet-reply" role="status">{{ reaction?.text || feedback }}</p>
      </div>
    </section>

    <template v-if="state?.pet">
      <section class="panel pet-panel">
        <header><h2>今天陪它做什么？</h2></header>
        <div class="pet-actions">
          <button v-for="action in actions" :key="action.id" type="button" class="pet-action"
            :disabled="pending || cared(action.id)" @click="perform('/api/pet/care', 'POST', { action: action.id }, '小伙伴收到啦。')">
            <Check v-if="cared(action.id)" :size="21" aria-hidden="true" /><component v-else :is="action.icon" :size="21" aria-hidden="true" />
            {{ action.label }}<small v-if="cared(action.id)">今天做过了</small>
          </button>
        </div>
        <p class="pet-today"><Heart :size="15" aria-hidden="true" /> {{ myCare && partnerCare ? '今天你们都来陪过它了。' : myCare ? '今天你来陪过它了。' : partnerCare ? '今天对方来陪过它了。' : '挑一件想和它做的小事。' }}</p>
        <RouterLink v-if="pluginOptions('together')" class="button outline pet-bedtime" to="/together?tab=daily"><MoonStar :size="16" aria-hidden="true" /> 一起跟它说晚安</RouterLink>
      </section>
      <section class="panel pet-panel">
        <header><h2><Sparkles :size="19" aria-hidden="true" /> 陪伴日记</h2></header>
        <p v-if="!state.recentCare.length" class="muted">第一次陪伴会记在这里。</p>
        <section v-for="group in careDays" :key="group.day" class="pet-care-day">
          <h3><time :datetime="group.day">{{ group.day === state.today ? '今天' : displayDay(group.day, false) }}</time></h3>
          <ol class="pet-log"><li v-for="moment in group.events" :key="moment.authorId + '-' + moment.action">
            <span><strong>{{ moment.authorName }}</strong>{{ actions.find(action => action.id === moment.action)?.past }}</span>
          </li></ol>
        </section>
      </section>
    </template>
    <Modal v-if="editing" :title="state?.pet ? '编辑小伙伴' : '一起迎接小伙伴'" @close="!pending && (editing = false, error = '')">
      <form class="form-stack" @submit.prevent="save">
        <label>小伙伴的名字<input v-model="name" maxlength="24" required :disabled="pending" /></label>
        <fieldset class="pet-species-picker"><legend>一起选一个模样</legend>
          <button v-for="kind in kinds" :key="kind.id" class="pet-species-choice" type="button" :aria-pressed="species === kind.id" :disabled="pending" @click="species = kind.id">
            <span aria-hidden="true">{{ kind.icon }}</span><strong>{{ kind.label }}</strong><small>{{ kind.note }}</small>
          </button>
        </fieldset>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div class="form-actions"><button class="button primary" :disabled="pending || !name.trim()">{{ state?.pet ? '保存' : '带它回家' }}</button></div>
      </form>
    </Modal>
    <Modal v-if="wardrobeOpen && state?.pet" title="小伙伴的衣柜" @close="!pending && (wardrobeOpen = false, error = '')">
      <form class="form-stack" @submit.prevent="saveOutfit">
        <div class="pet-outfit-preview">
          <PetSprite :species="state.pet.species" :stage="0" :outfit="selectedOutfit" />
        </div>
        <fieldset class="pet-outfit-options">
          <legend>选一件试穿</legend>
          <button v-for="option in outfits" :key="option.id" class="pet-outfit-choice" type="button"
            :aria-pressed="selectedOutfit === option.id" :disabled="pending" @click="selectedOutfit = option.id">
            {{ option.label }}
          </button>
        </fieldset>
        <p class="muted pet-outfit-hint">试穿只有你看得到，保存后两人都能看到。</p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div class="form-actions">
          <button class="button primary" type="submit" :disabled="pending || selectedOutfit === currentOutfit">就穿这件</button>
        </div>
      </form>
    </Modal>
  </section>
</template>
