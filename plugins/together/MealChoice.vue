<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Utensils } from '@lucide/vue'
import type { MealSelection } from './types.js'
import { companion } from '../../src/client/lib/session.js'

const props = defineProps<{ meal: MealSelection; busy: boolean }>()
const emit = defineEmits<{ select: [value: string | null] }>()
const suggestions = ['火锅', '面条', '家常菜', '烧烤', '寿司', '饺子']
const draft = ref(props.meal.mine ?? '')
const editing = ref(!props.meal.mine)
const matched = computed(() => props.meal.mine && props.meal.mine === props.meal.partner)
watch(() => props.meal.mine, value => {
  draft.value = value ?? ''
  editing.value = !value
})
function cancel() {
  editing.value = false
  draft.value = props.meal.mine ?? ''
}
</script>

<template>
  <section class="panel meals" aria-label="今天吃什么">
    <header><Utensils :size="20" aria-hidden="true" /><h2>今天吃什么</h2></header>
    <form v-if="editing" @submit.prevent="draft.trim() && emit('select', draft.trim())">
      <p class="muted">{{ meal.partnerReady ? (companion?.name || '对方') + ' 已经选好了。' : '各写一个想吃的，选好后一起揭晓。' }}</p>
      <div class="meal-options">
        <button v-for="choice in suggestions" :key="choice" type="button" class="button outline" :aria-pressed="draft === choice"
          :disabled="busy" @click="draft = choice">{{ choice }}</button>
      </div>
      <input v-model="draft" aria-label="想吃的菜" type="text" maxlength="36" placeholder="或者，自己写一道菜" :disabled="busy" />
      <div class="form-actions">
        <button v-if="meal.mine" type="button" class="button text" :disabled="busy" @click="cancel">取消</button>
        <button type="submit" class="button primary" :disabled="busy || !draft.trim() || draft.trim() === meal.mine"><Check :size="17" />就选这个</button>
      </div>
    </form>
    <div v-else class="meal-result" aria-live="polite">
      <p v-if="meal.partner" class="muted">{{ matched ? '你们想吃的一样' : '你选了' + meal.mine + '，对方选了' + meal.partner }}</p>
      <p v-else class="muted">你选好了，等对方也选好再揭晓。</p>
      <strong>{{ meal.pick ? '今天试试' + meal.pick : meal.mine }}</strong>
      <div class="meal-actions">
        <button type="button" class="button text" :disabled="busy" @click="editing = true">换一个</button>
        <button type="button" class="button text" :disabled="busy" @click="emit('select', null)">收回选择</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.meals { background:linear-gradient(115deg,#fffaf2,#f9ebd9); }
.meals header,.meal-actions { display:flex; align-items:center; gap:9px; }
.meals header { color:#834632; margin-bottom:9px; }
.meals h2 { font-size:20px; }
.meal-options { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:7px; margin:12px 0; }
.meal-options button { padding:5px; min-height:44px; }
.meal-options button[aria-pressed=true] { color:#fff; background:var(--accent); }
.meal-result { overflow-wrap:anywhere; }
.meal-result strong { display:block; margin-top:7px; font:700 24px/1.5 var(--display-font); color:#67383c; }
.meals .form-actions { margin-top:10px; }
</style>
