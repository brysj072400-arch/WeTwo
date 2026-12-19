<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Heart, MoonStar, Plus, Sparkles, Trash2 } from '@lucide/vue'
import { calendarDay } from '../../src/shared/protocol.js'
import { api, profile, timeZone } from '../../src/client/lib/session.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import Modal from '../../src/client/components/Modal.vue'
import type { HutWish } from './types.js'

const data = ref<{ items: HutWish[]; workerStatus?: 'started' | 'missed' | 'scheduled' }>()
const editing = ref(false)
const busy = ref(false)
const copied = ref(false)
const error = ref('')
const title = ref('')
const detail = ref('')
let draftId = ''
let revision = 0
const pending = computed(() => data.value?.items.filter(item => item.progress === 'queued') ?? [])
const awaitingPublish = computed(() => data.value?.items.filter(item => item.progress === 'verified').length ?? 0)
const filter = ref<'all' | 'active' | 'published'>('all')
const wishes = computed(() => data.value?.items.filter(item => filter.value === 'all' || (filter.value === 'published' ? item.progress === 'published' : item.progress !== 'published')) ?? [])
const progressLabels = { queued: '已排队 · 待处理', verified: '候选版已验证 · 待发布', published: '已发布' } as const
async function refresh() {
  const current = ++revision
  try {
    const result = await api<NonNullable<typeof data.value>>('/api/wish-wall')
    if (current === revision) data.value = result
  } catch (issue) { if (!data.value) error.value = messageOf(issue) }
}
async function change(path: string, method: string, body?: object) {
  busy.value = true
  error.value = ''
  try {
    await api(path, method, body)
    editing.value = false
    await refresh()
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = false }
}
function open() {
  title.value = ''
  detail.value = ''
  error.value = ''
  draftId = crypto.randomUUID()
  editing.value = true
}
function post() {
  if (!title.value.trim() || !detail.value.trim() || busy.value) return
  void change('/api/wish-wall', 'POST', { id: draftId, title: title.value, detail: detail.value })
}
async function copyReview() {
  if (!pending.value.length) return
  const brief = [
    '我们想一起试试下面这些点子。公开分享前，请把姓名、具体日期和私人细节改成虚构示例。',
    '',
    ...pending.value.flatMap((wish, index) => [(index + 1) + '. ' + wish.title, wish.detail]),
  ].join(String.fromCharCode(10))
  try {
    await navigator.clipboard.writeText(brief)
    copied.value = true
    window.setTimeout(() => { copied.value = false }, 2200)
  } catch { error.value = '复制没有成功，请手动选择并复制双方确认的愿望。' }
}
useLiveRefresh('wish-wall', refresh, 45)
</script>
<template>
  <section class="panel wall-panel">
    <header class="room-heading">
      <div><h2><Sparkles :size="20" aria-hidden="true" /> 小屋许愿墙</h2><p>把你们想添进小屋的东西写下来。</p></div>
      <button class="button primary" type="button" :disabled="busy" @click="open"><Plus :size="17" /> 写个愿望</button>
    </header>
    <p v-if="error && !editing" class="form-error" role="alert">{{ error }} <button v-if="!data" class="button outline" @click="refresh">重试</button></p>
    <p v-if="!data && !error" class="muted" role="status">正在打开许愿墙…</p>
    <div v-if="data" class="wall-review">
      <MoonStar :size="21" aria-hidden="true" />
      <div><h3>夜间改进</h3>
        <p v-if="pending.length || awaitingPublish">{{ pending.length }} 条待处理，{{ awaitingPublish }} 条待发布。</p>
        <p v-else>两人都点「我也想要」的愿望，会在夜间进入改进队列。</p>
        <p v-if="pending.length && data.workerStatus === 'missed'">愿望会保存在这里。你们可以一起把想法写成插件提案。</p>
        <p v-else-if="pending.length && data.workerStatus === 'started'">维护者已查看队列。每条愿望的进度会显示在下方。</p>
      </div>
      <button v-if="pending.length" class="button outline wall-copy" type="button" @click="copyReview"><Check v-if="copied" :size="15" /><span>{{ copied ? '提案已复制' : '复制待处理愿望' }}</span></button>
    </div>
    <p v-if="data && !data.items.length" class="room-empty">还没有愿望。写下你想在小屋里做的第一件事吧。</p>
    <div v-else-if="data" class="room-filters" role="group" aria-label="筛选小屋愿望">
      <button v-for="option in [{ id: 'all', label: '全部' }, { id: 'active', label: '进行中' }, { id: 'published', label: '已上线' }] as const"
        :key="option.id" class="button outline" type="button" :aria-pressed="filter === option.id" @click="filter = option.id">{{ option.label }}</button>
    </div>
    <p v-if="data?.items.length && !wishes.length" class="room-empty">这一栏暂时没有愿望。</p>
    <ul v-if="wishes.length" class="wall-list">
      <li v-for="wish in wishes" :key="wish.id" class="wall-note">
        <p class="wall-note-meta">{{ wish.authorName }} · {{ displayDay(calendarDay(new Date(wish.createdAt), timeZone), false) }}</p>
        <h3>{{ wish.title }}</h3><p class="wall-note-text">{{ wish.detail }}</p>
        <div class="wall-note-actions">
          <button class="button outline" type="button" :aria-pressed="wish.voted" :disabled="busy"
            @click="change('/api/wish-wall/' + wish.id + '/vote', 'PUT', { inspired: !wish.voted })"><Heart :size="16" aria-hidden="true" /> 我也想要 · {{ wish.voteCount }}/2</button>
          <span v-if="wish.progress" class="wall-reviewed">{{ progressLabels[wish.progress] }}</span>
          <span v-else-if="wish.voteCount === 2" class="wall-reviewed">双方已同意 · 等待夜间整理</span>
          <button v-if="wish.authorId === profile?.id" class="icon-button" type="button" :disabled="busy" :aria-label="'收回愿望 ' + wish.title"
            @click="change('/api/wish-wall/' + wish.id, 'DELETE')"><Trash2 :size="17" /></button>
        </div>
      </li>
    </ul>
  </section>
  <Modal v-if="editing" title="写个愿望" @close="!busy && (editing = false, error = '')">
    <form class="form-stack" @submit.prevent="post">
      <label>愿望标题<input v-model="title" maxlength="80" required :disabled="busy" /></label>
      <label>想把小屋变成什么样？<textarea v-model="detail" maxlength="1200" required rows="4" :disabled="busy" /></label>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="form-actions"><button class="button primary" :disabled="busy || !title.trim() || !detail.trim()">贴到墙上</button></div>
    </form>
  </Modal>
</template>
<style scoped>
.wall-review { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:start; gap:10px; padding:12px; background:#f2edf4; color:#66546a; border-radius:13px; }
.wall-copy { grid-column:2; justify-self:start; font-size:12px; }
.wall-review h3 { font-size:14px; }.wall-review p { color:#66546a; font-size:13px; margin-top:4px; line-height:1.55; }
.wall-list { list-style:none; padding:0; margin:12px 0 0; display:grid; gap:9px; }
.wall-note { padding:13px; border:1px solid var(--border); background:#fff9ef; border-radius:13px; }
.wall-note h3 { overflow-wrap:anywhere; font-size:17px; margin:4px 0; }
.wall-note-meta,.wall-reviewed { font-size:12px; color:var(--muted); }
.wall-note-text { font-size:14px; line-height:1.6; white-space:pre-wrap; overflow-wrap:anywhere; }
.wall-note-actions { display:flex; flex-wrap:wrap; align-items:center; gap:5px 10px; margin-top:8px; }
.wall-note-actions button[aria-pressed="true"] { background:#f5e4e6; color:#7c4149; }
.wall-note-actions .icon-button { margin-inline-start:auto; }
</style>

