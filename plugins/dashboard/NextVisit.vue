<script setup lang="ts">
import { ref } from 'vue'
import { ArrowUpRight, CalendarDays, Pencil } from '@lucide/vue'
import { displayDay, weekday } from '../../src/client/lib/ui.js'
import { pluginOptions } from '../../src/client/lib/session.js'
import { dashboard } from './state.js'
import EditDate from './EditDate.vue'
const editing = ref(false)
</script>
<template>
  <section class="panel visit-panel dashboard-surface" :class="{ 'visit-empty': !dashboard?.nextVisit }">
    <div class="panel-head"><div class="panel-title"><span class="panel-icon"><CalendarDays :size="21" /></span><h2>下一次见面</h2></div>
      <button type="button" class="icon-button" aria-label="设置见面日期" :disabled="!dashboard" @click="editing = true"><Pencil :size="18" /></button></div>
    <template v-if="dashboard?.nextVisit && dashboard.visitDays !== null">
      <p v-if="dashboard.visitDays > 0" class="visit-count"><span>还有</span><strong>{{ dashboard.visitDays }}</strong><span>天</span></p>
      <p v-else class="visit-count visit-word">{{ dashboard.visitDays === 0 ? '就是今天' : '这一天已经过去' }}</p>
      <p class="muted">{{ displayDay(dashboard.nextVisit) }} · {{ weekday(dashboard.nextVisit) }}</p>
    </template>
    <p v-else class="muted">{{ dashboard ? '约好日子后，这里会开始倒数。' : '正在读取日期…' }}</p>
    <RouterLink v-if="pluginOptions('together')" class="button text" to="/together?tab=wishes">看看我们的约会清单 <ArrowUpRight :size="15" /></RouterLink>
    <EditDate v-if="editing" field="nextVisit" @close="editing = false" />
  </section>
</template>
<style scoped>
.visit-panel { position:relative; }
@media (max-width:760px) {
  .visit-panel { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:0 6px; align-items:center; padding-block:10px; }
  .visit-panel.visit-empty { grid-template-columns:minmax(0,1fr); }
  .visit-panel .panel-head { grid-column:1/-1; margin:0; }
  .visit-panel .visit-count { grid-row:2/4; grid-column:2; justify-self:end; flex-wrap:wrap; }
  .visit-panel .visit-count strong { font-size:38px; }
  .visit-panel .visit-count.visit-word { font-size:16px; }
  .visit-panel .muted { font-size:12px; }
  .visit-panel .button.text { justify-self:start; font-size:13px; padding:0; min-height:44px; }
}
.visit-count { display: flex; align-items: baseline; gap: 9px; margin: 5px 0 2px; color: var(--accent); font-size: 16px; }
.visit-count strong { font: 500 54px/1.05 Georgia, serif; }
.visit-word { font-size: 25px; font-weight: 640; line-height: 1.57; }
</style>
