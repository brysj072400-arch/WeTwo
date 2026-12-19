<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, Check, ChevronDown, LockKeyhole, Quote } from '@lucide/vue'
import { api, profile, session } from '../../src/client/lib/session.js'
import { readDraft, writeDraft } from '../../src/client/lib/local-draft.js'
import { displayDay, messageOf } from '../../src/client/lib/ui.js'
import type { Answer, Collection } from './types.js'

const props = defineProps<{ question: Answer; history: Collection<Answer>; busy: boolean }>()
const emit = defineEmits<{ changed: [answer?: Answer]; more: [] }>()
const account = profile.value?.id
const questionKey = (day: string) => 'answer:' + day
const draft = ref(readDraft<string>(account, questionKey(props.question.day)) ?? '')
let draftDay = props.question.day
watch(draft, text => { writeDraft(account, questionKey(draftDay), text || undefined) }, { flush: 'sync' })
const error = ref('')
const saving = ref(false)
const replyDraft = ref('')
const replying = ref(false)
const replySaving = ref(false)
const replyError = ref('')
const partner = computed(() => session.value?.partner?.name ?? '对方')
watch(() => props.question.day, day => {
  draftDay = day
  draft.value = readDraft<string>(account, questionKey(day)) ?? ''
  error.value = ''
  replying.value = false
  replyDraft.value = ''
  replyError.value = ''
})
async function answer() {
  const text = draft.value.trim()
  if (!text || saving.value) return
  saving.value = true
  const day = props.question.day
  error.value = ''
  try {
    const saved = await api<Answer>(`/api/together/answer/${day}`, 'PUT', { answer: text })
    writeDraft(account, questionKey(day))
    if (props.question.day === day) draft.value = ''
    emit('changed', saved)
  } catch (issue) { error.value = messageOf(issue); emit('changed') }
  finally { saving.value = false }
}
function startReply() {
  replyDraft.value = props.question.ownReply ?? ''
  replyError.value = ''
  replying.value = true
}
async function saveReply() {
  if (!replyDraft.value.trim() || replySaving.value) return
  replySaving.value = true
  replyError.value = ''
  const day = props.question.day
  try {
    const updated = await api<Answer>('/api/together/answer/' + day + '/reply', 'PUT', { reply: replyDraft.value })
    if (props.question.day === day) { replying.value = false; emit('changed', updated) }
  } catch (issue) { if (props.question.day === day) replyError.value = messageOf(issue) }
  finally { replySaving.value = false }
}
</script>

<template>
  <section class="panel question-panel">
    <div class="question-prompt">
      <div class="room-kicker"><Quote :size="17" aria-hidden="true" /> 今日一问</div>
      <h2>{{ question.prompt }}</h2>
    </div>
    <form v-if="!question.ownAnswer" class="form-stack question-body" @submit.prevent="answer">
      <p class="room-note"><LockKeyhole :size="16" aria-hidden="true" />{{ question.partnerAnswered ? `${partner} 已经写好了。你也写好后，就能看到彼此的回答。` : '两个人都写好后，才会看到彼此的回答。' }}</p>
      <label>你的回答<textarea v-model="draft" rows="3" required maxlength="600" :disabled="saving" placeholder="像平时聊天那样写就好" /></label>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <div class="form-actions"><button class="button primary" type="submit" :disabled="saving || !draft.trim()">{{ saving ? '正在收好…' : '存下我的回答' }} <ArrowRight :size="16" aria-hidden="true" /></button></div>
    </form>
    <div v-else class="question-body">
      <p class="room-note answer-status" role="status"><Check :size="17" aria-hidden="true" />{{ question.partnerAnswer ? '你们都写好了' : '你的回答已收好，等对方也写完就会揭晓。' }}</p>
      <div class="answer-pair">
        <article class="answer-note"><h3>你的回答</h3><p>{{ question.ownAnswer }}</p></article>
        <article v-if="question.partnerAnswer" class="answer-note partner-note"><h3>{{ partner }}的回答</h3><p>{{ question.partnerAnswer }}</p></article>
      </div>
      <section v-if="question.partnerAnswer" class="answer-next">
        <h3>读完以后，想回一句吗？</h3>
        <p class="room-note">可以说说哪一句让你有感触，或问一个想继续了解的小问题。</p>
        <div v-if="question.ownReply || question.partnerReply" class="answer-pair">
          <article v-if="question.ownReply" class="answer-note"><h3>你的回应</h3><p>{{ question.ownReply }}</p></article>
          <article v-if="question.partnerReply" class="answer-note partner-note"><h3>{{ partner }}的回应</h3><p>{{ question.partnerReply }}</p></article>
        </div>
        <button v-if="!replying" type="button" class="button outline" @click="startReply">{{ question.ownReply ? '编辑回应' : '回应这份回答' }}</button>
        <form v-else class="form-stack" @submit.prevent="saveReply">
          <label>你的回应<textarea v-model="replyDraft" rows="3" maxlength="400" required :disabled="replySaving" /></label>
          <p v-if="replyError" class="form-error" role="alert">{{ replyError }}</p>
          <div class="form-actions"><button type="button" class="button outline" :disabled="replySaving" @click="replying = false">稍后再写</button><button type="submit" class="button primary" :disabled="replySaving || !replyDraft.trim()">保存回应</button></div>
        </form>
      </section>
    </div>
  </section>
  <section v-if="history.items.length" class="panel">
    <header class="panel-head"><h2>之前的回答</h2></header>
    <details v-for="item in history.items" :key="item.day" class="answer-history">
      <summary><span><time :datetime="item.day">{{ displayDay(item.day) }}</time><strong>{{ item.prompt }}</strong></span><ChevronDown :size="17" aria-hidden="true" /></summary>
      <div class="answer-pair">
        <article class="answer-note"><h3>你的回答</h3><p>{{ item.ownAnswer }}</p></article>
        <article v-if="item.partnerAnswer" class="answer-note partner-note"><h3>{{ partner }}的回答</h3><p>{{ item.partnerAnswer }}</p></article>
        <article v-if="item.ownReply" class="answer-note"><h3>你的回应</h3><p>{{ item.ownReply }}</p></article>
        <article v-if="item.partnerReply" class="answer-note partner-note"><h3>{{ partner }}的回应</h3><p>{{ item.partnerReply }}</p></article>
      </div>
    </details>
    <button v-if="history.more" class="button outline room-more" type="button" :disabled="busy" @click="emit('more')">{{ busy ? '正在加载…' : '更早的回答' }}</button>
  </section>
</template>
