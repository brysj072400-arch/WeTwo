<script setup lang="ts">
import { ref } from 'vue'
import Modal from '../../src/client/components/Modal.vue'
import { api } from '../../src/client/lib/session.js'
import { messageOf } from '../../src/client/lib/ui.js'
import { dashboard, setDashboard } from './state.js'
import type { DashboardData } from './types.js'

const props = defineProps<{ field: 'togetherSince' | 'nextVisit' }>()
const emit = defineEmits<{ close: [] }>()
const current = ref(dashboard.value?.[props.field] ?? '')
const busy = ref(false)
const error = ref('')
const title = props.field === 'togetherSince' ? '相恋日期' : '下次见面的日期'
async function save() {
  if (busy.value) return
  busy.value = true
  try {
    setDashboard(await api<DashboardData>('/api/dashboard/dates', 'PATCH', {
      [props.field]: current.value || null,
    }))
    emit('close')
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = false }
}
</script>

<template>
  <Modal :title="title" @close="!busy && emit('close')">
    <form class="form-stack" @submit.prevent="save">
      <label>日期<input v-model="current" type="date" min="1900-01-01" :max="field === 'togetherSince' ? dashboard?.today : '2199-12-31'" /></label>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="form-actions"><button v-if="dashboard?.[field]" type="button" class="button text" :disabled="busy" @click="current = ''; save()">清除日期</button><button type="submit" class="button primary" :disabled="busy">保存日期</button></div>
    </form>
  </Modal>
</template>
