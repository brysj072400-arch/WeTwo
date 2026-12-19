<script setup lang="ts">
import { computed, ref } from 'vue'
import { CakeSlice, Plus, Pencil, Trash2 } from '@lucide/vue'
import Modal from '../../src/client/components/Modal.vue'
import { api } from '../../src/client/lib/session.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import { dashboard, setDashboard } from './state.js'
import type { DashboardData, Milestone } from './types.js'
const open = ref(false)
const busy = ref(false)
const error = ref('')
const editing = ref<number | null>(null)
const name = ref('')
const day = ref('')
const yearly = ref(true)
const soon = computed(() => (dashboard.value?.milestones ?? []).filter(item => item.daysUntil >= 0).slice(0, 3))
function form(milestone?: Milestone) {
  editing.value = milestone?.id ?? null
  name.value = milestone?.title ?? ''
  day.value = milestone?.day ?? dashboard.value?.today ?? ''
  yearly.value = milestone?.yearly ?? true
  error.value = ''
  open.value = true
}
async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const id = editing.value
    setDashboard(await api<DashboardData>(`/api/dashboard/milestones${id ? `/${id}` : ''}`, id ? 'PUT' : 'POST', { title: name.value, day: day.value, yearly: yearly.value }))
    open.value = false
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = false }
}
async function remove(id: number) {
  if (busy.value || !window.confirm('移除这个纪念日？')) return
  busy.value = true
  try {
    setDashboard(await api<DashboardData>(`/api/dashboard/milestones/${id}`, 'DELETE'))
    form()
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = false }
}
</script>

<template>
  <section class="panel dashboard-surface">
    <div class="panel-head"><div class="panel-title"><span class="panel-icon"><CakeSlice :size="21" /></span><h2>纪念日</h2></div>
      <button class="button text" type="button" :disabled="!dashboard" @click="form()">管理日期</button></div>
    <ul v-if="soon.length" class="simple-list">
      <li v-for="item in soon" :key="item.id"><span><strong>{{ item.title }}</strong><small>{{ displayDay(item.nextDay, false) }}</small></span>
        <span class="end" :class="item.remind ? 'date-chip' : 'muted'">{{ item.daysUntil === 0 ? '今天' : `${item.daysUntil} 天后` }}</span></li>
    </ul>
    <p v-else class="muted">{{ dashboard?.milestones.length ? '暂时没有即将到来的纪念日。' : '记下想一起庆祝的日子。' }}</p>
    <Modal v-if="open" title="管理纪念日" @close="!busy && (open = false)">
      <ul v-if="dashboard?.milestones.length" class="simple-list milestone-manage">
        <li v-for="item in dashboard.milestones" :key="item.id"><span><strong>{{ item.title }}</strong><small>{{ displayDay(item.day) }}{{ item.yearly ? ' · 每年' : '' }}</small></span>
          <div class="end"><button class="icon-button" type="button" :aria-label="`编辑${item.title}`" :disabled="busy" @click="form(item)"><Pencil :size="16" /></button><button class="icon-button" type="button" :aria-label="`移除${item.title}`" :disabled="busy" @click="remove(item.id)"><Trash2 :size="17" /></button></div></li>
      </ul>
      <form class="form-stack" @submit.prevent="save">
        <label>名称<input v-model="name" required maxlength="40" placeholder="例如 第一次旅行" /></label>
        <label>日期<input v-model="day" type="date" required min="1900-01-01" max="2199-12-31" /></label>
        <label class="check-row"><input v-model="yearly" type="checkbox" /> 每年提醒</label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <div class="form-actions"><button v-if="editing" class="button text" type="button" :disabled="busy" @click="form()">新建</button><button class="button primary" type="submit" :disabled="busy"><Plus v-if="!editing" :size="18" /> {{ editing ? '保存修改' : '添加纪念日' }}</button></div>
      </form>
    </Modal>
  </section>
</template>
<style scoped>
.date-chip { color: var(--accent); background: var(--soft); border-radius: 99px; padding: 5px 9px; font-size: 12px; }
.milestone-manage { max-height: 210px; overflow: auto; margin-bottom: 16px; border-bottom: 1px solid var(--border); }
.milestone-manage li { padding-block: 3px; }
.milestone-manage strong { overflow-wrap: anywhere; }
</style>
