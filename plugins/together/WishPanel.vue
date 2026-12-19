<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Bell, CalendarDays, Check, Circle, Pencil, Plus, RotateCcw, Shuffle, Sparkles, Trash2 } from '@lucide/vue'
import { useRoute } from 'vue-router'
import Modal from '../../src/client/components/Modal.vue'
import JourneyCard from './JourneyCard.vue'
import { api, ApiError, pluginOptions, profile } from '../../src/client/lib/session.js'
import { inAndroidApp, installedAndroidCode, sendToAndroid } from '../../src/client/lib/android.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { displayDay, messageOf, weekday } from '../../src/client/lib/ui.js'
import type { Collection, PlanReminder, PlanReply, Wish, WishDraft } from './types.js'
import { dateIdeas, dateModes, type DateMode } from './date-ideas.js'

const props = defineProps<{ wishes: Collection<Wish>; busy: boolean; today: string }>()
const emit = defineEmits<{ changed: [wish?: Wish]; more: [] }>()
const route = useRoute()
const selectedWish = ref<Wish>()
const listRoot = ref<HTMLElement>()
const focusedId = computed(() => route.query.tab === 'wishes' && typeof route.query.plan === 'string' &&
  /^[a-f0-9-]{36}$/.test(route.query.plan) ? route.query.plan : undefined)
const displayedWishes = computed(() => {
  const wish = selectedWish.value
  return wish && !props.wishes.items.some(item => item.id === wish.id) ? [wish, ...props.wishes.items] : props.wishes.items
})
const mode = ref<DateMode>('remote')
const ideaIndex = ref(0)
const idea = computed(() => dateIdeas[mode.value][ideaIndex.value])
const pending = computed(() => displayedWishes.value.filter(wish => wish.completedAt === null))
const visited = computed(() => displayedWishes.value.filter(wish => wish.completedAt !== null))
const upcoming = computed(() => pending.value.filter(wish => wish.day && wish.day >= props.today).sort((a, b) =>
  (a.day ?? '').localeCompare(b.day ?? '') || (a.time ?? '99:00').localeCompare(b.time ?? '99:00')))
const groups = computed(() => [
  { label: '接下来的约会', items: upcoming.value },
  { label: '待定日期', items: pending.value.filter(wish => !wish.day) },
  { label: '过期计划', items: pending.value.filter(wish => wish.day && wish.day < props.today) },
  { label: '已实现', items: visited.value },
])
const drafts = ref<WishDraft>({ title: '', note: '', day: null, time: null })
const draftId = ref('')
const editing = ref<Wish | 'new'>()
const accountId = profile.value?.id
const draftKey = 'together:new-wish'
const newDraft = ref(readDraft<{ id: string; fields: WishDraft }>(accountId, draftKey))
const draftStored = ref(true)
const editingDraft = computed(() => editing.value === 'new' || newDraft.value?.id === draftId.value)
const action = ref('')
const error = ref('')
const formError = ref('')
const planError = ref<{ id: string; text: string }>()
const reminders: { value: PlanReminder; label: string }[] = [
  { value: 30, label: '提前 30 分钟' }, { value: 120, label: '提前 2 小时' },
  { value: 1440, label: '提前 1 天' }, { value: 0, label: '到点提醒' },
]
const replyLabels: Record<PlanReply, string> = { pending: '待回复', yes: '时间可以', change: '想换时间' }
const confirmed = (wish: Wish) => wish.plan?.mine === 'yes' && wish.plan.partner === 'yes'
const canReply = (wish: Wish) => Boolean(wish.plan && wish.day && wish.day >= props.today && !wish.completedAt)

function storeDraft() {
  if (!editing.value || !editingDraft.value || profile.value?.id !== accountId) return
  const fields = { ...drafts.value }
  const hasContent = fields.title.trim() || fields.note.trim() || fields.day
  newDraft.value = hasContent ? { id: draftId.value, fields } : undefined
  draftStored.value = writeDraft(accountId, draftKey, newDraft.value)
}
watch(drafts, storeDraft, { deep: true, flush: 'sync' })

watch([focusedId, () => props.wishes], async ([id], previous, onCleanup) => {
  const moved = id !== previous?.[0]
  if (moved) selectedWish.value = undefined
  if (!id) return
  const request = new AbortController()
  onCleanup(() => request.abort())
  try {
    if (!props.wishes.items.some(item => item.id === id)) {
      selectedWish.value = await api<Wish>('/api/together/wishes/' + id, 'GET', undefined, request.signal)
    }
    await nextTick()
    if (moved && !request.signal.aborted) {
      const row = listRoot.value?.querySelector<HTMLElement>('[data-plan-id="' + id + '"]')
      row?.scrollIntoView({ block: 'center' })
      row?.focus({ preventScroll: true })
    }
  } catch (issue) { if (!request.signal.aborted) error.value = messageOf(issue) }
}, { immediate: true, flush: 'post' })

function anotherIdea() { ideaIndex.value = (ideaIndex.value + 1) % dateIdeas[mode.value].length }
function chooseMode(value: DateMode) {
  mode.value = value
  ideaIndex.value = 0
}
function edit(wish?: Wish, template?: Pick<WishDraft, 'title' | 'note'>) {
  if (editing.value || action.value) return
  const local = !wish || wish.id === newDraft.value?.id ? newDraft.value : undefined
  drafts.value = local ? { ...local.fields } : {
    title: wish?.title ?? template?.title ?? '',
    note: wish?.note ?? template?.note ?? '',
    day: wish?.day ?? null,
    time: wish?.time ?? null,
  }
  draftId.value = wish?.id ?? local?.id ?? crypto.randomUUID()
  editing.value = wish ?? 'new'
  formError.value = ''
  if (!local) storeDraft()
}
function clearDraft(id: string) {
  if (newDraft.value?.id !== id || profile.value?.id !== accountId) return
  newDraft.value = undefined
  writeDraft(accountId, draftKey)
}
function discardDraft() {
  if (action.value || !window.confirm('丢弃这份草稿？')) return
  clearDraft(draftId.value)
  editing.value = undefined
}
async function save() {
  const selected = editing.value
  if (action.value || !selected) return
  action.value = 'save'
  formError.value = ''
  const { title, note, day, time } = drafts.value
  const draft = { title: title.trim(), note: note.trim(), day: day || null, time: day ? time || null : null }
  const id = draftId.value
  try {
    const saved = selected === 'new'
      ? await api<Wish>('/api/together/wishes', 'POST', { ...draft, id })
      : await api<Wish>(`/api/together/wishes/${selected.id}`, 'PUT', draft)
    if (selectedWish.value?.id === saved.id) selectedWish.value = saved
    if (selected === 'new' && (saved.title !== draft.title || saved.note !== draft.note || saved.day !== draft.day ||
      (saved.time ?? null) !== draft.time)) {
      editing.value = saved
      formError.value = '这条愿望已经在清单里。你可以继续保存这次修改。'
      emit('changed', saved)
      return
    }
    clearDraft(id)
    editing.value = undefined
    emit('changed', saved)
  } catch (issue) { formError.value = messageOf(issue) }
  finally { action.value = '' }
}
async function toggle(wish: Wish) {
  if (action.value) return
  action.value = wish.id
  error.value = ''
  try {
    const saved = await api<Wish>(`/api/together/wishes/${wish.id}`, 'PATCH', { done: wish.completedAt === null })
    if (selectedWish.value?.id === saved.id) selectedWish.value = saved
    emit('changed', saved)
  }
  catch (issue) { error.value = messageOf(issue) }
  finally { action.value = '' }
}
async function remove(wish: Wish) {
  if (action.value || !window.confirm('从你们的清单里移除这条愿望？')) return
  action.value = 'remove'
  formError.value = ''
  try {
    await api(`/api/together/wishes/${wish.id}`, 'DELETE')
    clearDraft(wish.id)
    if (selectedWish.value?.id === wish.id) selectedWish.value = undefined
    editing.value = undefined
    emit('changed')
  } catch (issue) { formError.value = messageOf(issue) }
  finally { action.value = '' }
}
async function updatePlan(wish: Wish, kind: 'response' | 'reminder', value: PlanReply | PlanReminder | null) {
  if (action.value || !wish.plan || !wish.day) return false
  action.value = wish.id
  planError.value = undefined
  try {
    const saved = await api<Wish>(`/api/together/wishes/${wish.id}/${kind}`, 'PUT', {
      [kind]: value, version: wish.plan.version, day: wish.day,
    })
    if (selectedWish.value?.id === wish.id) selectedWish.value = saved
    emit('changed', saved)
    return true
  } catch (issue) {
    planError.value = { id: wish.id, text: messageOf(issue) }
    if (issue instanceof ApiError && issue.status === 409) {
      if (selectedWish.value?.id === wish.id) {
        try { selectedWish.value = await api<Wish>('/api/together/wishes/' + wish.id) } catch { selectedWish.value = undefined }
      }
      emit('changed')
    }
    return false
  } finally { action.value = '' }
}
async function setReminder(wish: Wish, input: HTMLSelectElement) {
  const value = input.value === '' ? null : Number(input.value) as PlanReminder
  if (!await updatePlan(wish, 'reminder', value)) input.value = String(wish.plan?.reminder ?? '')
}
</script>

<template>
  <section ref="listRoot" class="panel wish-panel">
    <header class="room-heading">
      <div><h2>一起想做的事</h2><p>先记下心愿，找到合适的时候再约日期。</p></div>
      <button class="button primary" type="button" @click="edit()">
        <Pencil v-if="newDraft" :size="17" aria-hidden="true" /><Plus v-else :size="17" aria-hidden="true" />
        {{ newDraft ? '继续写愿望' : '添加愿望' }}
      </button>
    </header>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div v-if="!pending.length && !visited.length" class="room-empty wish-empty"><CalendarDays :size="26" aria-hidden="true" /><p>写下第一个想一起做的小计划。</p></div>
    <template v-for="group in groups" :key="group.label">
      <div v-if="group.items.length" class="wish-group">
        <h3>{{ group.label }}</h3>
        <ul class="wish-list">
          <li v-for="wish in group.items" :key="wish.id" class="wish-row"
            :class="{ 'wish-focused': wish.id === focusedId }" :data-plan-id="wish.id" tabindex="-1">
            <button type="button" class="icon-button wish-check" :disabled="!!action" :aria-pressed="wish.completedAt !== null"
              :aria-label="wish.completedAt ? `恢复 ${wish.title}` : `完成 ${wish.title}`" @click="toggle(wish)">
              <Check v-if="wish.completedAt" :size="20" /><Circle v-else :size="21" :stroke-width="1.6" />
            </button>
            <div class="wish-info"><h4>{{ wish.title }}</h4><p v-if="wish.note">{{ wish.note }}</p><time v-if="wish.day" :datetime="wish.time ? wish.day + 'T' + wish.time : wish.day"><CalendarDays :size="14" aria-hidden="true" />{{ displayDay(wish.day, false) }} · {{ weekday(wish.day) }}<template v-if="wish.time"> · {{ wish.time }}</template></time></div>
            <button type="button" class="icon-button" :disabled="!!action" :aria-label="`编辑 ${wish.title}`" @click="edit(wish)"><Pencil :size="17" /></button>
            <div v-if="canReply(wish) && wish.plan" class="plan-actions">
              <span v-if="confirmed(wish)" class="plan-status plan-confirmed"><Check :size="15" aria-hidden="true" />两人已确认</span>
              <span v-else class="plan-status">你 {{ replyLabels[wish.plan.mine] }} · 对方 {{ replyLabels[wish.plan.partner] }}</span>
              <div class="plan-replies">
                <button class="button outline" type="button" :disabled="!!action" :aria-pressed="wish.plan.mine === 'yes'"
                  @click="updatePlan(wish, 'response', wish.plan.mine === 'yes' ? 'pending' : 'yes')">时间可以</button>
                <button class="button outline" type="button" :disabled="!!action" :aria-pressed="wish.plan.mine === 'change'"
                  @click="updatePlan(wish, 'response', wish.plan.mine === 'change' ? 'pending' : 'change')">想换时间</button>
              </div>
              <label v-if="wish.time && (confirmed(wish) || wish.plan.reminder !== null)" class="plan-reminder">
                <span><Bell :size="16" aria-hidden="true" />提醒我</span>
                <select :value="wish.plan.reminder ?? ''" :disabled="!!action"
                  @change="setReminder(wish, $event.target as HTMLSelectElement)">
                  <option value="">关闭</option>
                  <option v-for="entry in reminders" :key="entry.value" :value="entry.value" :disabled="!confirmed(wish)">{{ entry.label }}</option>
                </select>
              </label>
              <button v-if="inAndroidApp && installedAndroidCode >= 9 && wish.plan.reminder !== null"
                class="button text plan-notifications" type="button" @click="sendToAndroid('notifications')">手机通知设置</button>
              <p v-else-if="wish.plan.reminder !== null" class="muted">系统提醒需要安卓 App 1.0.8 或更新版本。</p>
              <p v-if="wish.plan.reminder !== null && !confirmed(wish)" class="muted">等两人重新确认后，提醒才会生效。</p>
              <JourneyCard v-if="wish.day === today && wish.plan.journey && confirmed(wish) && pluginOptions('messages')"
                :id="wish.id" :title="wish.title" :day="today" :version="wish.plan.version" :journey="wish.plan.journey" />
              <p v-if="planError?.id === wish.id" class="form-error" role="alert">{{ planError.text }}</p>
            </div>
            <div v-if="wish.completedAt !== null && !newDraft" class="plan-actions">
              <div class="plan-replies">
                <button class="button outline" type="button" :disabled="!!action" @click="edit(undefined, wish)">
                  <RotateCcw :size="16" aria-hidden="true" /> 再约一次
                </button>
              </div>
            </div>
          </li>
        </ul>
      </div>
    </template>
    <button v-if="wishes.more" class="button outline room-more" type="button" :disabled="busy" @click="emit('more')">{{ busy ? '正在加载…' : '更多愿望' }}</button>
  </section>
  <section class="panel idea-panel">
    <span class="room-symbol" aria-hidden="true"><Sparkles :size="21" /></span>
    <div class="idea-copy">
      <h2>挑一个现在适合你们的约会</h2>
      <div class="idea-modes" role="group" aria-label="约会场景">
        <button v-for="option in dateModes" :key="option.id" type="button" class="button outline" :aria-pressed="mode === option.id" @click="chooseMode(option.id)">{{ option.label }}</button>
      </div>
      <div aria-live="polite"><h3>{{ idea.title }}</h3><p>{{ idea.note }}</p></div>
    </div>
    <div class="idea-actions">
      <button type="button" class="button outline" @click="anotherIdea"><Shuffle :size="16" aria-hidden="true" /> 换一个</button>
      <button v-if="!newDraft" type="button" class="button outline" @click="edit(undefined, idea)"><Plus :size="16" aria-hidden="true" /> 加进清单</button>
      <button v-else type="button" class="button outline" @click="edit()"><Pencil :size="16" aria-hidden="true" /> 打开草稿</button>
    </div>
  </section>

  <Modal v-if="editing" :title="editing === 'new' ? '添加愿望' : '编辑愿望'" @close="!action && (editing = undefined)">
    <form class="form-stack" @submit.prevent="save">
      <label>想做的事<input v-model="drafts.title" maxlength="60" required :disabled="!!action" placeholder="比如，下次见面一起看日落" /></label>
      <label>备注<textarea v-model="drafts.note" rows="3" maxlength="500" :disabled="!!action" placeholder="还可以记下地点，或者先写个大概" /></label>
      <label>约会日期（选填）<input v-model="drafts.day" type="date" min="1900-01-01" max="2199-12-31" :disabled="!!action" /></label>
      <label v-if="drafts.day">约会时间（选填）<input v-model="drafts.time" type="time" :disabled="!!action" /></label>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <p v-if="editingDraft && newDraft" class="room-note">{{ draftStored ? '草稿留在这台设备，保存后对方可见。' : '这台设备暂时存不了草稿，请先保留这个页面。' }}</p>
      <div class="form-actions">
        <button v-if="editingDraft && newDraft" class="button text" type="button" :disabled="!!action" @click="discardDraft">丢弃草稿</button>
        <button v-if="editing !== 'new' && editing.authorId === profile?.id" class="button text" type="button" :disabled="!!action" @click="remove(editing)"><Trash2 :size="17" /> 移除</button>
        <button class="button primary" type="submit" :disabled="!!action || !drafts.title.trim()">{{ action === 'save' ? '正在保存…' : '保存愿望' }}</button>
      </div>
    </form>
  </Modal>
</template>
