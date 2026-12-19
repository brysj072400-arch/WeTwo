<script setup lang="ts">
import { ref } from 'vue'
import { ArrowRight, MessageCircle } from '@lucide/vue'
import { companion, profile, unread } from '../../src/client/lib/session.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { displayTime } from '../../src/client/lib/ui.js'
import { recentMessages } from './first-page.js'
const items = ref(recentMessages.peek()?.items ?? [])
async function refresh(force = false) {
  try {
    const data = await recentMessages.read(force)
    items.value = data.items
    unread.value = data.unread
  } catch { /* The messages page has its own retry control. */ }
}
useLiveRefresh('messages', refresh, 18)
</script>

<template>
  <section class="panel messages-surface">
    <div class="panel-head"><div class="panel-title"><span class="panel-icon"><MessageCircle :size="21" /></span><h2>最近留言</h2></div>
      <RouterLink class="button text" to="/messages">去留言 <ArrowRight :size="16" /></RouterLink></div>
    <ul v-if="items.length" class="simple-list recent-items">
      <li v-for="item in items" :key="item.id"><span class="avatar">{{ Array.from((item.senderId === profile?.id ? profile?.name : companion?.name) ?? '伴')[0] }}</span><span class="recent-text"><strong>{{ item.text }}</strong><small>{{ displayTime(item.createdAt, true) }}</small></span></li>
    </ul>
    <p v-else class="muted">随手留一句，等对方回来读。</p>
  </section>
</template>
<style scoped>
.recent-text { flex: 1; }
.recent-text strong { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
</style>
