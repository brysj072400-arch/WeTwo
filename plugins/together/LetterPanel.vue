<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { LockKeyhole, Mail, MailOpen, PenLine, Trash2 } from '@lucide/vue'
import Modal from '../../src/client/components/Modal.vue'
import { api, profile, session } from '../../src/client/lib/session.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import type { Collection, Letter, LetterDraft, OpenLetter } from './types.js'

const props = defineProps<{ today: string; letters: Collection<Letter>; busy: boolean }>()
const emit = defineEmits<{ changed: []; more: [] }>()
const partner = computed(() => session.value?.partner?.name ?? '对方')
const editing = ref(false)
const draft = ref<LetterDraft>({ title: '', text: '', openDay: '' })
const draftId = ref('')
const letter = ref<OpenLetter>()
const action = ref('')
const error = ref('')
const formError = ref('')
const openedNow = ref(false)
const owner = profile.value?.id
const draftKey = 'letter'
const letterFilter = ref<'all' | 'ready' | 'sent'>('all')
const isMine = (entry: Letter) => entry.authorId === profile.value?.id
const canOpen = (entry: Letter) => !isMine(entry) && entry.openDay <= props.today && entry.openedAt === null
const visibleLetters = computed(() => props.letters.items.filter(entry =>
  letterFilter.value === 'all' || (letterFilter.value === 'ready' ? canOpen(entry) : isMine(entry))))
watch(draft, value => {
  if (editing.value) writeDraft(owner, draftKey, value.title || value.text ? { ...value, id: draftId.value } : undefined)
}, { deep: true })

function compose() {
  const tomorrow = new Date(`${props.today}T00:00:00Z`)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  const saved = readDraft<LetterDraft & { id: string }>(owner, draftKey)
  const { id, ...local } = saved ?? { id: crypto.randomUUID(), title: '', text: '', openDay: tomorrow.toISOString().slice(0, 10) }
  draft.value = { ...local, openDay: local.openDay < props.today ? props.today : local.openDay }
  draftId.value = id
  formError.value = ''
  editing.value = true
}
async function send() {
  if (action.value) return
  action.value = 'send'
  formError.value = ''
  try {
    await api('/api/together/letters', 'POST', { ...draft.value, id: draftId.value })
    writeDraft(owner, draftKey)
    editing.value = false
    emit('changed')
  } catch (issue) { formError.value = messageOf(issue) }
  finally { action.value = '' }
}
async function read(entry: Letter, unseal = false) {
  if (action.value) return
  action.value = entry.id
  error.value = ''
  try {
    const path = `/api/together/letters/${entry.id}`
    letter.value = unseal ? await api<OpenLetter>(`${path}/open`, 'POST') : await api<OpenLetter>(path)
    openedNow.value = unseal
    if (unseal) emit('changed')
  } catch (issue) { error.value = messageOf(issue); emit('changed') }
  finally { action.value = '' }
}
async function withdraw(entry: Letter) {
  if (action.value || !window.confirm('撤回这封信？信封会从两个人的信箱里移除。')) return
  action.value = entry.id
  error.value = ''
  try { await api(`/api/together/letters/${entry.id}`, 'DELETE'); emit('changed') }
  catch (issue) { error.value = messageOf(issue) }
  finally { action.value = '' }
}
</script>

<template>
  <section class="panel letter-panel">
    <header class="room-heading">
      <div><h2>定时信箱</h2><p>给未来的某一天，悄悄留一句话。</p></div>
      <button class="button primary" type="button" @click="compose"><PenLine :size="16" aria-hidden="true" /> 写封信</button>
    </header>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div v-if="!letters.items.length" class="room-empty letter-empty">
      <div class="paper-envelope" aria-hidden="true"><Mail :size="42" :stroke-width="1.3" /><span>♥</span></div>
      <h3>还没有信</h3><p>可以留在下次见面、生日或一个普通周末拆开。</p>
    </div>
    <div v-else class="room-filters" role="group" aria-label="筛选信件">
      <button v-for="option in [{ id: 'all', label: '全部' }, { id: 'ready', label: '待拆' }, { id: 'sent', label: '我寄出的' }] as const"
        :key="option.id" class="button outline" type="button" :aria-pressed="letterFilter === option.id" @click="letterFilter = option.id">{{ option.label }}</button>
    </div>
    <p v-if="letters.items.length && !visibleLetters.length" class="room-empty">这一栏暂时没有信。</p>
    <ul v-if="visibleLetters.length" class="letter-list">
      <li v-for="entry in visibleLetters" :key="entry.id" class="letter-row" :class="{ 'letter-ready': canOpen(entry) }">
        <span class="room-symbol envelope-symbol" aria-hidden="true"><MailOpen v-if="entry.openedAt" :size="21" /><Mail v-else :size="21" /></span>
        <div class="letter-info">
          <p>{{ isMine(entry) ? `寄给 ${partner}` : `来自 ${partner}` }}</p><h3>{{ entry.title }}</h3>
          <p v-if="entry.openedAt">已经拆开</p><p v-else><time :datetime="entry.openDay">{{ displayDay(entry.openDay) }}</time> 拆封</p>
        </div>
        <div class="letter-actions">
          <button v-if="canOpen(entry)" class="button primary" type="button" :disabled="!!action" @click="read(entry, true)">{{ action === entry.id ? '正在拆开…' : '拆开信封' }}</button>
          <button v-else-if="isMine(entry) || entry.openedAt" class="button outline" type="button" :disabled="!!action" @click="read(entry)">{{ action === entry.id ? '正在取信…' : '看信' }}</button>
          <span v-else class="sealed-status"><LockKeyhole :size="15" aria-hidden="true" /> 封存中</span>
          <button v-if="isMine(entry) && !entry.openedAt" class="icon-button" type="button" :disabled="!!action" :aria-label="`撤回 ${entry.title}`" @click="withdraw(entry)"><Trash2 :size="17" /></button>
        </div>
      </li>
    </ul>
    <button v-if="letters.more" class="button outline room-more" type="button" :disabled="busy" @click="emit('more')">{{ busy ? '正在加载…' : '更多信件' }}</button>
  </section>

  <Modal v-if="editing" title="写一封定时信" @close="!action && (editing = false)">
    <form class="form-stack" @submit.prevent="send">
      <label>信封标题<input v-model="draft.title" required maxlength="60" :disabled="!!action" placeholder="这个标题会先显示给对方" /></label>
      <label>信的正文<textarea v-model="draft.text" rows="5" required maxlength="3000" :disabled="!!action" placeholder="想对那一天的对方说些什么？" /></label>
      <label>拆封日期<input v-model="draft.openDay" type="date" required :min="today" max="2199-12-31" :disabled="!!action" /></label>
      <p class="room-note"><LockKeyhole :size="16" aria-hidden="true" />按小屋时区，在拆封日零点后可以打开。</p>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <div class="form-actions"><button class="button primary" type="submit" :disabled="!!action || !draft.title.trim() || !draft.text.trim() || !draft.openDay">{{ action === 'send' ? '正在封存…' : '收好这封信' }}</button></div>
    </form>
  </Modal>
  <Modal v-if="letter" :title="letter.title" @close="letter = undefined">
    <article class="letter-paper" :class="{ 'paper-just-opened': openedNow }">
      <span v-if="openedNow" class="wax-seal" aria-hidden="true">♥</span>
      <p class="letter-signature"><MailOpen :size="21" aria-hidden="true" /> {{ isMine(letter) ? `写给 ${partner}` : `来自 ${partner}` }}</p>
      <p class="letter-text">{{ letter.text }}</p>
      <time :datetime="letter.openDay">{{ displayDay(letter.openDay) }}</time>
    </article>
  </Modal>
</template>
