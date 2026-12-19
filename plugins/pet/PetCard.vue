<script setup lang="ts">
import { ArrowUpRight, PawPrint } from '@lucide/vue'
import { computed, onUnmounted, shallowRef } from 'vue'
import { api, profile, timeZone } from '../../src/client/lib/session.js'
import { calendarDay } from '../../src/shared/protocol.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import PetSprite from './PetSprite.vue'
import type { PetSnapshot } from './types.js'

const state = shallowRef<PetSnapshot>()
const pet = computed(() => state.value?.pet)
const owner = profile.value?.id
const moment = computed(() => {
  const snapshot = state.value
  const latest = snapshot?.recentCare[0]
  if (!snapshot || !latest || latest.day !== calendarDay(new Date(), timeZone.value)) return '来和它玩一会儿吧。'
  const actions = { treat: '喂了点心', cuddle: '给了一个抱抱', story: '唱了首歌' }
  return (latest.authorId === owner ? '你' : latest.authorName) + '今天' + actions[latest.action] + '。'
})
let revision = 0
async function load() {
  if (!owner || profile.value?.id !== owner) return
  const request = ++revision
  const current = () => revision === request && profile.value?.id === owner
  if (!state.value) {
    const cached = await readCachedPage<PetSnapshot>(owner, '/api/pet')
    if (!current()) return
    if (cached) state.value = cached
  }
  if (!navigator.onLine) return
  try {
    const snapshot = await api<PetSnapshot>('/api/pet')
    if (!current()) return
    state.value = snapshot
    writeCachedPage(owner, '/api/pet', snapshot)
  } catch { /* A cached pet is still useful when reconnecting. */ }
}
useLiveRefresh('pet', load, 90)
onUnmounted(() => { revision++ })
</script>
<template>
  <RouterLink class="panel pet-home-card" to="/pet" aria-label="宠物">
    <template v-if="pet && state">
      <PetSprite class="home-pet" :species="pet.species" :stage="state.growth.stage" :outfit="pet.outfit" />
      <span><strong>{{ pet.name }} · {{ state.growth.stageName }}</strong><small>{{ moment }}</small></span>
    </template>
    <template v-else>
    <span class="panel-icon"><PawPrint :size="21" aria-hidden="true" /></span>
    <span><strong>我们的小伙伴</strong><small>一起养大住在小屋里的新家人。</small></span>
    </template>
    <ArrowUpRight :size="18" class="pet-home-arrow" aria-hidden="true" />
  </RouterLink>
</template>
<style scoped>
.pet-home-card { display:flex; align-items:center; gap:11px; min-height:100px; }
.pet-home-card .home-pet { width:70px; height:64px; flex:none; margin-left:-8px; }
.pet-home-card strong,.pet-home-card small { display:block; overflow-wrap:anywhere; }
.pet-home-card > span { min-width:0; }
.pet-home-arrow { flex:none; }
.pet-home-card small { margin-top:5px; color:var(--muted); }
.pet-home-arrow { color:var(--accent); margin-inline-start:auto; }
</style>
