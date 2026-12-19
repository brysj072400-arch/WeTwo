<script setup lang="ts">
import { computed } from 'vue'
import { homeCards } from './lib/plugins.js'
import { pluginOptions } from './lib/session.js'
const cards = computed(() => homeCards.value.filter(card =>
  card.area === 'feature' || card.area === 'hero' || card.placement === 'home' ||
  (!pluginOptions('together') && card.area !== 'footer')))
</script>

<template>
  <div class="pair-home">
    <component :is="card.component" v-for="card in cards" :key="card.key" />
    <p v-if="!cards.length" class="muted">可以在设置里选择想用的功能。</p>
  </div>
</template>

<style scoped>
.pair-home { max-width:620px; margin-inline:auto; display:flex; flex-direction:column; gap:13px; }
.pair-home > * { min-width:0; }
.pair-home :deep(.hero) { order:-2; }
.pair-home :deep(.today-feature) { order:-1; }
.pair-home:has(.home-journey) :deep(.general-checkin) { display:none; }
.pair-home :deep(.nudge-panel) { padding:0; border:none; background:none; box-shadow:none; display:flex; align-items:center; flex-wrap:wrap; gap:4px 9px; }
.pair-home :deep(.nudge-panel .panel-head) { order:2; margin:0; }
.pair-home :deep(.nudge-panel .panel-title) { display:none; }
.pair-home :deep(.nudge-actions) { flex:1; gap:10px; }
.pair-home :deep(.nudge-actions .button) { min-height:48px; padding-inline:8px; border:1px solid var(--border); color:var(--accent); font-size:14px; background:var(--surface); }
.pair-home :deep(.nudge-text),.pair-home :deep(.nudge-error) { line-height:1.6; width:100%; margin:0; padding:5px 4px; font-size:13px; }
.pair-home :deep(.nudge-spark) { min-width:44px; min-height:44px; background:var(--soft); }
@media(min-width:970px) {
 .pair-home:has(.hero):has(.today-feature) { max-width:1050px; display:grid; grid-template-columns:minmax(0,1.12fr) minmax(0,1fr); grid-template-rows:auto auto 1fr; align-items:start; gap:18px 26px; }
 .pair-home :deep(.hero) { grid-column:1; grid-row:1; }
 .pair-home :deep(.nudge-panel) { grid-column:1; grid-row:2; }
 .pair-home :deep(.today-feature) { grid-column:2; grid-row:1/4; }
}
@media(max-width:345px) {
 .pair-home :deep(.nudge-actions) { gap:6px; }
 .pair-home :deep(.nudge-actions .button) { font-size:13px; gap:5px; padding-inline:6px; }
}
</style>

