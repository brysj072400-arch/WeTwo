<template>
  <RouterLink class="panel journal-home-card" to="/journal">
    <span class="journal-home-icon" aria-hidden="true"><BookHeart :size="21" /></span>
    <span class="journal-home-copy"><strong>我们的小本子</strong><span>一起记事，也给自己留一页日记。</span></span>
    <ArrowUpRight class="journal-home-arrow" :size="19" aria-hidden="true" />
  </RouterLink>
</template>

<script setup lang="ts">
import { ArrowUpRight, BookHeart } from '@lucide/vue'
</script>

<style scoped>
.journal-home-card { display:flex; align-items:center; gap:12px; min-height:108px; color:var(--ink); text-decoration:none; }
.journal-home-icon { display:grid; flex:none; place-items:center; width:46px; height:46px; border-radius:15px; background:var(--soft); color:var(--accent); }
.journal-home-copy { display:grid; min-width:0; gap:4px; }
.journal-home-copy strong { font-size:16px; }
.journal-home-copy span { color:var(--muted); font-size:13px; line-height:1.45; }
.journal-home-arrow { flex:none; margin-inline-start:auto; color:var(--accent); }
</style>
