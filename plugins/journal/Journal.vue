<script setup lang="ts">
import { sendToAndroid } from '../../src/client/lib/android.js'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { BookHeart, CalendarDays, Check, Download, LockKeyhole, NotebookPen, Pencil, Pin, Plus, Search, Trash2, UsersRound } from '@lucide/vue'
import { calendarDay } from '../../src/shared/protocol.js'
import Modal from '../../src/client/components/Modal.vue'
import { api, ApiError, isConnectionError, profile, timeZone } from '../../src/client/lib/session.js'
import { diaryDraftDays, readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import type { Collection, DiaryEntry, DiaryMood, SharedNote } from './types.js'
import './journal.css'

defineProps<{ standalone?: boolean }>()
const today = computed(() => calendarDay(new Date(), timeZone.value))
const section = ref<'notes' | 'diary'>('notes')
const notes = ref<SharedNote[]>([])
const notesMore = ref(false)
const noteSearch = ref('')
const diaryEntries = ref<DiaryEntry[]>([])
const diaryMore = ref(false)
const diaryDay = ref(today.value)
const selectedEntry = ref<DiaryEntry | null>(null)
const diaryTitle = ref('')
const diaryContent = ref('')
const diaryMood = ref<DiaryMood | null>(null)
const noteEditing = ref<SharedNote | 'new' | null>(null)
const noteTitle = ref('')
const noteContent = ref('')
const noteEditor = ref<HTMLTextAreaElement>()
const noteExpectedUpdatedAt = ref(0)
const noteId = ref('')
const noteFormError = ref('')
const error = ref('')
const busy = ref('')
const toast = ref('')
let searchTimer = 0
let noteRevision = 0
const diaryLoaded = ref(false)
const diaryDraftSaved = ref(false)
const diaryVersion = ref<number | null>(null)
const diaryConflict = ref<DiaryEntry | null>()
const owner = profile.value?.id
let loadingEditor = false
type Draft = Pick<DiaryEntry, 'title' | 'content' | 'mood'> & { version: number | null }
const diaryDraftKey = (day: string) => 'diary:' + day
const draftDays = ref<string[]>([])
const otherDrafts = computed(() => draftDays.value.filter(day => day !== diaryDay.value && day <= today.value))
function listDrafts() {
  draftDays.value = diaryDraftDays(owner)
}

const moods: { id: DiaryMood; emoji: string; label: string }[] = [
  { id: 'sunny', emoji: '😊', label: '轻松' },
  { id: 'warm', emoji: '🥰', label: '温暖' },
  { id: 'calm', emoji: '😌', label: '平静' },
  { id: 'low', emoji: '😔', label: '有点低落' },
  { id: 'tired', emoji: '😮‍💨', label: '很累' },
]
const dirty = computed(() => diaryTitle.value !== (selectedEntry.value?.title ?? '') ||
  diaryContent.value !== (selectedEntry.value?.content ?? '') || diaryMood.value !== (selectedEntry.value?.mood ?? null))
const noteDialogTitle = computed(() => noteEditing.value === 'new' ? '写一条共同记事' : '编辑共同记事')

function moodName(mood: DiaryMood | null): string {
  return moods.find(item => item.id === mood)?.label ?? ''
}

async function loadNotes(append = false) {
  const revision = ++noteRevision
  const offset = append ? notes.value.length : 0
  const query = new URLSearchParams({ limit: '30', offset: String(offset), q: noteSearch.value.trim() })
  const result = await api<Collection<SharedNote>>('/api/journal/notes?' + query)
  if (revision !== noteRevision) return
  notes.value = append ? [...notes.value, ...result.items] : result.items
  notesMore.value = result.more
}

async function loadDiary(append = false) {
  const cursor = append ? diaryEntries.value.at(-1)?.day : undefined
  const query = new URLSearchParams({ limit: '20' })
  if (cursor) query.set('before', cursor)
  const result = await api<Collection<DiaryEntry>>('/api/journal/diary?' + query)
  diaryEntries.value = append ? [...diaryEntries.value, ...result.items] : result.items
  diaryMore.value = result.more
}

async function refresh() {
  if (section.value !== 'notes') return
  try {
    await loadNotes()
    error.value = ''
  } catch (issue) { error.value = messageOf(issue) }
}

async function loadDiaryDay(day: string) {
  let local = readDraft<Draft>(owner, diaryDraftKey(day))
  let entry: DiaryEntry | null = null
  let checked = false
  if (navigator.onLine) {
    try {
      entry = (await api<{ entry: DiaryEntry | null }>('/api/journal/diary/' + day)).entry
      checked = true
    } catch (issue) { if (!isConnectionError(issue)) throw issue }
  }
  if (owner !== profile.value?.id) return
  if (checked && entry && local && entry.title === local.title && entry.content === local.content && entry.mood === local.mood) {
    writeDraft(owner, diaryDraftKey(day))
    local = undefined
  }
  if (!checked) entry = diaryEntries.value.find(item => item.day === day) ?? null
  toast.value = ''
  listDrafts()
  loadingEditor = true
  diaryDay.value = day
  selectedEntry.value = entry
  diaryConflict.value = local && checked && local.version !== (entry?.updatedAt ?? null) ? entry : undefined
  diaryVersion.value = local ? local.version : entry?.updatedAt ?? null
  diaryTitle.value = (local ?? entry)?.title ?? ''
  diaryContent.value = (local ?? entry)?.content ?? ''
  diaryMood.value = (local ?? entry)?.mood ?? null
  diaryDraftSaved.value = Boolean(local)
  loadingEditor = false
}
watch([diaryTitle, diaryContent, diaryMood], ([title, content, mood]) => {
  if (loadingEditor || owner !== profile.value?.id) return
  toast.value = ''
  diaryDraftSaved.value = writeDraft(owner, diaryDraftKey(diaryDay.value),
    dirty.value ? { title, content, mood, version: diaryVersion.value } : undefined) && dirty.value
  if (!dirty.value) {
    diaryConflict.value = undefined
    diaryVersion.value = selectedEntry.value?.updatedAt ?? null
  }
}, { flush: 'sync' })

async function switchSection(next: 'notes' | 'diary') {
  if (busy.value) return
  section.value = next
  error.value = ''
  if (next === 'notes') { await refresh(); return }
  if (diaryLoaded.value) return
  busy.value = 'opening'
  try {
    await loadDiaryDay(diaryDay.value)
    diaryLoaded.value = true
    void loadDiary().catch(() => {})
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = '' }
}

async function chooseDay(day: string, input?: HTMLInputElement) {
  if (busy.value || !day || day > today.value) {
    if (input) input.value = diaryDay.value
    return
  }
  if (dirty.value && !diaryDraftSaved.value && !window.confirm('这页文字还没保存，要先离开吗？')) {
    if (input) input.value = diaryDay.value
    return
  }
  busy.value = 'opening'
  error.value = ''
  try { await loadDiaryDay(day) }
  catch (issue) {
    if (input) input.value = diaryDay.value
    error.value = messageOf(issue)
  } finally { busy.value = '' }
}

function openNote(note?: SharedNote) {
  const local = !note ? readDraft<{ title: string; content: string; id: string }>(owner, 'note') : undefined
  noteEditing.value = note ?? 'new'
  noteTitle.value = note?.title ?? local?.title ?? ''
  noteContent.value = note?.content ?? local?.content ?? ''
  noteId.value = note?.id ?? local?.id ?? crypto.randomUUID()
  noteExpectedUpdatedAt.value = note?.updatedAt ?? 0
  noteFormError.value = ''
}
watch([noteTitle, noteContent], ([title, content]) => {
  if (noteEditing.value === 'new') writeDraft(owner, 'note', title || content ? { title, content, id: noteId.value } : undefined)
})

function closeNote() {
  if (!busy.value) noteEditing.value = null
}

async function saveNote() {
  const editing = noteEditing.value
  if (!editing || busy.value) return
  busy.value = 'note'
  noteFormError.value = ''
  const draft = { title: noteTitle.value, content: noteContent.value }
  try {
    if (editing === 'new') {
      await api('/api/journal/notes', 'POST', { id: noteId.value, ...draft })
      writeDraft(owner, 'note')
    } else {
      await api('/api/journal/notes/' + editing.id, 'PUT', { ...draft, updatedAt: noteExpectedUpdatedAt.value })
    }
    noteEditing.value = null
  } catch (issue) {
    noteFormError.value = messageOf(issue)
    if (editing !== 'new' && issue instanceof ApiError && issue.status === 409) {
      try {
        const current = await api<SharedNote>('/api/journal/notes/' + editing.id)
        noteExpectedUpdatedAt.value = current.updatedAt
        noteFormError.value = '另一台设备刚更新了这条记事。再次保存会用你当前的内容覆盖最新版本。'
      } catch { /* Keep the unsaved text visible when the item has been removed. */ }
    }
  } finally { busy.value = '' }
  if (!noteEditing.value) await refresh()
}

const checkPattern = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.+)$/
const linesOf = (note: SharedNote) => note.content.split('\n')
const remainingOnly = ref(new Set<string>())
const checkedNotes = computed(() => notes.value.map(note => {
  let total = 0, done = 0
  const rows = linesOf(note).flatMap((text, index) => {
    const match = checkPattern.exec(text)
    const checked = Boolean(match && match[2] !== ' ')
    if (match) total++
    if (checked) done++
    return checked && remainingOnly.value.has(note.id) ? [] : [{ index, checked, task: Boolean(match), label: match?.[4] ?? text }]
  })
  return { note, total, done, rows }
}))
function toggleFilter(id: string) {
  if (remainingOnly.value.has(id)) remainingOnly.value.delete(id)
  else remainingOnly.value.add(id)
}
async function insertChecklist() {
  noteContent.value += (noteContent.value && !noteContent.value.endsWith('\n') ? '\n' : '') + '- [ ] '
  noteEditor.value?.focus()
  await nextTick()
  noteEditor.value?.setSelectionRange(noteContent.value.length, noteContent.value.length)
}
async function toggleEntry(note: SharedNote, index: number) {
  if (busy.value) return
  const lines = linesOf(note)
  const match = checkPattern.exec(lines[index] ?? '')
  if (!match) return
  lines[index] = match[1] + (match[2] === ' ' ? 'x' : ' ') + match[3] + match[4]
  const content = lines.join('\n')
  busy.value = note.id
  error.value = ''
  notes.value = notes.value.map(item => item.id === note.id ? { ...item, content } : item)
  try {
    const { updatedAt } = await api<{ updatedAt: number }>('/api/journal/notes/' + note.id, 'PUT', { title: note.title, content, updatedAt: note.updatedAt })
    notes.value = notes.value.map(item => item.id === note.id && item.updatedAt <= updatedAt ? { ...item, content, updatedAt } : item)
  } catch (issue) {
    notes.value = notes.value.map(item => item.id === note.id && item.updatedAt === note.updatedAt ? note : item)
    error.value = messageOf(issue)
    if (issue instanceof ApiError && issue.status === 409) await loadNotes().catch(() => {})
  } finally { busy.value = '' }
}

async function togglePin(note: SharedNote) {
  busy.value = note.id
  error.value = ''
  try {
    await api('/api/journal/notes/' + note.id + '/pin', 'PATCH', { pinned: !note.pinned })
    await loadNotes()
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = '' }
}

async function removeNote(note: SharedNote) {
  if (!window.confirm(`移除「${note.title}」这条共同记事吗？`)) return
  busy.value = note.id
  error.value = ''
  try {
    await api('/api/journal/notes/' + note.id, 'DELETE')
    await loadNotes()
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = '' }
}

async function saveDiary(useLatest = false) {
  if (busy.value || !diaryContent.value.trim() || profile.value?.id !== owner) return
  if (!navigator.onLine) {
    error.value = diaryDraftSaved.value ? '草稿已留在这台手机，联网后再点保存。' : '请联网后再保存。'
    return
  }
  busy.value = 'diary'
  error.value = ''
  try {
    const result = await api<DiaryEntry>('/api/journal/diary/' + diaryDay.value, 'PUT', {
      title: diaryTitle.value,
      content: diaryContent.value,
      mood: diaryMood.value,
      expectedUpdatedAt: useLatest ? diaryConflict.value?.updatedAt ?? null : diaryVersion.value,
    })
    if (profile.value?.id !== owner) return
    loadingEditor = true
    selectedEntry.value = result
    diaryVersion.value = result.updatedAt
    diaryConflict.value = undefined
    diaryTitle.value = result.title
    diaryContent.value = result.content
    diaryMood.value = result.mood
    loadingEditor = false
    writeDraft(owner, diaryDraftKey(diaryDay.value))
    diaryDraftSaved.value = false
    listDrafts()
    void loadDiary().catch(() => {})
    toast.value = '这页已经收好。'
    window.setTimeout(() => { toast.value = '' }, 2200)
  } catch (issue) {
    error.value = isConnectionError(issue) && diaryDraftSaved.value ? '草稿已留在这台手机，联网后再点保存。' : messageOf(issue)
    if (issue instanceof ApiError && issue.status === 409) {
      try { diaryConflict.value = (await api<{ entry: DiaryEntry | null }>('/api/journal/diary/' + diaryDay.value)).entry }
      catch { /* Keep the draft visible and allow retry. */ }
    }
  }
  finally { busy.value = '' }
}

async function discardDiaryDraft() {
  if (busy.value || diaryConflict.value === undefined || !window.confirm('放弃这台手机的草稿，使用另一台设备的版本？')) return
  const latest = diaryConflict.value
  if (!writeDraft(owner, diaryDraftKey(diaryDay.value))) {
    error.value = '暂时无法清除本机草稿。'
    return
  }
  loadingEditor = true
  selectedEntry.value = latest
  diaryVersion.value = latest?.updatedAt ?? null
  diaryTitle.value = latest?.title ?? ''
  diaryContent.value = latest?.content ?? ''
  diaryMood.value = latest?.mood ?? null
  diaryDraftSaved.value = false
  diaryConflict.value = undefined
  error.value = ''
  loadingEditor = false
  listDrafts()
}

async function removeDiary() {
  if (!selectedEntry.value || !window.confirm('移除这一天的日记吗？')) return
  busy.value = 'diary'
  try {
    await api('/api/journal/diary/' + diaryDay.value + '?version=' + selectedEntry.value.updatedAt, 'DELETE')
    selectedEntry.value = null
    diaryVersion.value = null
    diaryConflict.value = undefined
    diaryTitle.value = ''
    diaryContent.value = ''
    diaryMood.value = null
    writeDraft(owner, diaryDraftKey(diaryDay.value))
    diaryDraftSaved.value = false
    listDrafts()
    await loadDiary()
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = '' }
}

async function exportDiary() {
  busy.value = 'export'
  error.value = ''
  try {
    if (sendToAndroid('export-diary')) return
    const response = await fetch('/api/journal/diary/export', { credentials: 'same-origin', cache: 'no-store' })
    if (!response.ok) throw new Error('日记导出暂时失败，请稍后重试')
    const url = URL.createObjectURL(await response.blob())
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'xiaowu-diary.md'
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = '' }
}

watch(noteSearch, () => {
  noteRevision++
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => { void loadNotes().catch(issue => { error.value = messageOf(issue) }) }, 260)
})

function canLeave() {
  return !dirty.value || diaryDraftSaved.value || !diaryLoaded.value || window.confirm('这页日记还没保存，要离开小本子吗？')
}
onBeforeRouteLeave(canLeave)
onBeforeRouteUpdate((to, from) => to.query.tab === from.query.tab || canLeave())
onUnmounted(() => window.clearTimeout(searchTimer))
useLiveRefresh('journal', refresh, 45)
</script>

<template>
  <section class="panel journal-panel">
    <header v-if="!standalone" class="journal-heading">
      <div><h2><BookHeart :size="20" aria-hidden="true" /> 我们的小本子</h2><p>要一起记住的，和只想留给自己的，都有位置。</p></div>
    </header>

    <nav class="journal-switch" aria-label="小本子内容">
      <button type="button" :aria-pressed="section === 'notes'" @click="switchSection('notes')">
        <NotebookPen :size="17" aria-hidden="true" />共同记事
      </button>
      <button type="button" :aria-pressed="section === 'diary'" @click="switchSection('diary')">
        <LockKeyhole :size="16" aria-hidden="true" />我的日记
      </button>
    </nav>

    <p v-if="error" class="journal-error" role="alert">{{ error }}</p>

    <section v-if="section === 'notes'" class="journal-section" aria-label="共同记事">
      <div class="journal-toolbar">
        <label class="journal-search"><Search :size="17" aria-hidden="true" />
          <input v-model="noteSearch" type="search" maxlength="80" aria-label="搜索共同记事" placeholder="搜索记事…" />
        </label>
        <button class="button primary" type="button" :disabled="!!busy" @click="openNote()"><Plus :size="17" />写一条</button>
      </div>
      <p class="journal-context"><UsersRound :size="15" aria-hidden="true" />共同记事会显示在两个人的小屋里。</p>
      <p v-if="!notes.length" class="journal-empty" role="status">{{ noteSearch ? '没有找到这条记事。' : '先记下一件想一起记住的小事吧。' }}</p>
      <ul v-else class="journal-notes">
        <li v-for="{ note, total, done, rows } in checkedNotes" :key="note.id" class="journal-note" :class="{ 'journal-note-pinned': note.pinned }">
          <header class="journal-note-header">
            <div><h3>{{ note.title }}</h3><p>{{ note.authorName }} · {{ displayDay(calendarDay(new Date(note.updatedAt), timeZone), false) }}更新</p></div>
            <button class="journal-icon-action" type="button" :aria-pressed="note.pinned" :aria-label="note.pinned ? '取消置顶 ' + note.title : '置顶 ' + note.title"
              :disabled="!!busy" @click="togglePin(note)"><Pin :size="17" aria-hidden="true" /></button>
          </header>
          <div v-if="total" class="journal-checklist">
            <div class="checklist-summary">
              <div>
                <span>{{ done === total ? '全部完成' : '还剩 ' + (total - done) + ' 项' }} · {{ done }}/{{ total }}</span>
                <progress :max="total" :value="done" aria-label="清单进度" />
              </div>
              <button type="button" class="button text" :aria-pressed="remainingOnly.has(note.id)" @click="toggleFilter(note.id)">
                {{ remainingOnly.has(note.id) ? '显示全部' : '只看未完成' }}
              </button>
            </div>
            <template v-for="row in rows" :key="row.index">
              <label v-if="row.task"><input type="checkbox" :checked="row.checked"
                :disabled="!!busy" @change="toggleEntry(note, row.index)" /><span>{{ row.label }}</span></label>
              <p v-else>{{ row.label }}</p>
            </template>
          </div>
          <p v-else class="journal-note-content">{{ note.content }}</p>
          <footer class="journal-note-actions">
            <button class="button outline" type="button" :disabled="!!busy" @click="openNote(note)"><Pencil :size="15" />编辑</button>
            <button class="journal-remove" type="button" :disabled="!!busy" @click="removeNote(note)"><Trash2 :size="15" />移除</button>
          </footer>
        </li>
      </ul>
      <button v-if="notesMore" class="button outline journal-more" type="button" :disabled="!!busy"
        @click="loadNotes(true).catch(issue => error = messageOf(issue))">再看一些</button>
    </section>

    <section v-else class="journal-section" aria-label="我的日记">
      <p class="journal-context journal-private-context"><LockKeyhole :size="15" aria-hidden="true" />日记和心情只在自己的小屋账号中显示。</p>
      <p v-if="!diaryLoaded && busy === 'opening'" role="status">正在打开日记…</p>
      <button v-else-if="!diaryLoaded" class="button outline" type="button" @click="switchSection('diary')">重新打开日记</button>
      <nav v-if="diaryLoaded && otherDrafts.length" class="diary-drafts" aria-label="本机日记草稿">
        <button v-for="day in otherDrafts" :key="day" class="button outline" type="button" :disabled="!!busy" @click="chooseDay(day)">
          <Pencil :size="15" aria-hidden="true" />继续写 {{ displayDay(day, false) }}
        </button>
      </nav>
      <article v-if="diaryLoaded" class="journal-editor">
        <header class="journal-editor-header">
          <h3>{{ displayDay(diaryDay, false) }}</h3>
          <label class="journal-date"><CalendarDays :size="16" aria-hidden="true" />
            <input type="date" :value="diaryDay" :max="today" min="1900-01-01" :disabled="!!busy" aria-label="选择日记日期"
              @change="chooseDay(($event.target as HTMLInputElement).value, $event.target as HTMLInputElement)" />
          </label>
        </header>
        <label class="journal-title-label">标题（可选）
          <input v-model="diaryTitle" maxlength="120" :disabled="!!busy" placeholder="给今天留个名字" />
        </label>
        <fieldset class="journal-moods">
          <legend>今天的心情（可选）</legend>
          <div class="journal-mood-options">
            <button v-for="mood in moods" :key="mood.id" type="button" :aria-pressed="diaryMood === mood.id" :disabled="!!busy"
              :aria-label="mood.label" @click="diaryMood = diaryMood === mood.id ? null : mood.id">
              <span aria-hidden="true">{{ mood.emoji }}</span><small>{{ mood.label }}</small>
            </button>
          </div>
        </fieldset>
        <label class="journal-body-label"><span class="visually-hidden">日记内容</span>
          <textarea v-model="diaryContent" maxlength="8000" rows="7" :disabled="!!busy" placeholder="记下一件小事、一个感受，或一个想留住的瞬间。" />
        </label>
        <div class="journal-editor-actions">
          <button class="button primary" type="button" :disabled="!!busy || !diaryContent.trim() || diaryConflict !== undefined" @click="saveDiary()">
            <Check :size="16" />{{ busy === 'diary' ? '正在保存…' : selectedEntry ? '保存修改' : '收好这一页' }}
          </button>
          <button v-if="selectedEntry && !dirty && diaryConflict === undefined" class="journal-remove" type="button" :disabled="!!busy" @click="removeDiary">移除这页</button>
          <button class="button outline journal-export" type="button" :disabled="!!busy" @click="exportDiary">
            <Download :size="15" />{{ busy === 'export' ? '正在准备…' : '导出日记' }}
          </button>
        </div>
        <details v-if="diaryConflict !== undefined" class="journal-version" open>
          <summary>查看另一台设备的版本</summary>
          <p v-if="diaryConflict">{{ diaryConflict.title }}<br />{{ diaryConflict.content }}</p>
          <p v-else>另一台设备已移除这一页。</p>
          <button class="button outline" type="button" :disabled="!!busy || !diaryContent.trim()" @click="saveDiary(true)">用这台手机的草稿保存</button>
          <button class="button text" type="button" :disabled="!!busy" @click="discardDiaryDraft">放弃本机草稿</button>
        </details>
        <p v-if="toast" class="journal-saved" role="status">{{ toast }}</p>
        <p v-else-if="diaryDraftSaved" class="journal-context">草稿已留在这台手机</p>
      </article>

      <section v-if="diaryLoaded" class="journal-history" aria-label="以前的日记">
        <header><h3>以前写下的</h3></header>
        <p v-if="!diaryEntries.length" class="journal-empty">写下第一篇后，会按日期收在这里。</p>
        <ul v-else>
          <li v-for="entry in diaryEntries" :key="entry.day">
            <button type="button" :aria-current="entry.day === diaryDay ? 'date' : undefined" @click="chooseDay(entry.day)">
              <span class="journal-history-date"><time :datetime="entry.day">{{ displayDay(entry.day, false) }}</time><small>{{ moodName(entry.mood) }}</small></span>
              <span class="journal-history-copy"><strong>{{ entry.title || '那一天' }}</strong><span>{{ entry.content }}</span></span>
            </button>
          </li>
        </ul>
        <button v-if="diaryMore" class="button outline journal-more" type="button" :disabled="!!busy"
          @click="loadDiary(true).catch(issue => error = messageOf(issue))">再看一些</button>
      </section>
    </section>
  </section>

  <Modal v-if="noteEditing" :title="noteDialogTitle" @close="closeNote">
    <form class="form-stack journal-note-form" @submit.prevent="saveNote">
      <label>标题<input v-model="noteTitle" maxlength="120" required :disabled="!!busy" /></label>
      <label>记下要一起记住的事<textarea ref="noteEditor" v-model="noteContent" maxlength="8000" rows="5" required :disabled="!!busy" /></label>
      <p v-if="noteFormError" class="form-error" role="alert">{{ noteFormError }}</p>
      <div class="form-actions">
        <button type="button" class="button outline" :disabled="!!busy" @click="insertChecklist"><Plus :size="16" /> 添加待办</button>
        <button class="button primary" :disabled="!!busy || !noteTitle.trim() || !noteContent.trim()">{{ busy === 'note' ? '正在保存…' : '保存记事' }}</button>
      </div>
    </form>
  </Modal>
</template>
