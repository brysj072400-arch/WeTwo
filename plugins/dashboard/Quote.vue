<script setup lang="ts">
import { Quote } from '@lucide/vue'
import { dashboard } from './state.js'
</script>
<template><blockquote v-if="dashboard?.quote" class="daily-quote"><Quote :size="16" /><span>{{ dashboard.quote }}</span></blockquote></template>
<style scoped>
.daily-quote { display: flex; align-items: baseline; justify-content: center; gap: 8px; padding: 17px 10px 3px; color: var(--muted); text-align: center; font: 500 15px/1.6 var(--display-font); }
.daily-quote svg { color: var(--accent); align-self: center; }
</style>
