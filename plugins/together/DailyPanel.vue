<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MealChoice from './MealChoice.vue'
import { BookOpen, Check, Lamp, MoonStar } from '@lucide/vue'
import { api, timeZone } from '../../src/client/lib/session.js'
import { inAndroidApp, sendToAndroid } from '../../src/client/lib/android.js'
import { messageOf } from '../../src/client/lib/ui.js'
import { useTogetherRefresh } from './refresh.js'
import type { DailyRoutine } from './types.js'

const data = ref<DailyRoutine>()
const route = useRoute()
const mealSection = ref<HTMLElement>()
const busy = ref(false)
const error = ref('')
const editedTime = ref<string>()
const reminderTime = computed({
  get: () => editedTime.value ?? data.value?.reminderTime ?? '20:30',
  set: value => { editedTime.value = value },
})
const bothOff = computed(() => Boolean(data.value?.lights.mine && data.value.lights.partner))
const reminderPresets = ['07:30', '19:30', '21:00']
let revision = 0

async function refresh() {
  if (busy.value) return
  const request = ++revision
  try {
    const result = await api<DailyRoutine>('/api/together/daily')
    if (request === revision) {
      if (!data.value) error.value = ''
      data.value = result
    }
  } catch (issue) {
    if (!data.value) error.value = messageOf(issue)
  }
}

async function save(path: string, body: object) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  ++revision
  try {
    data.value = await api<DailyRoutine>('/api/together/daily/' + path, 'PUT', body)
    if (path === 'reminder') editedTime.value = undefined
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = false; await refresh() }
}

function toggle(activity: 'lights' | 'study') {
  if (data.value) void save(activity, { day: data.value.day, checked: !data.value[activity].mine })
}

watch([() => route.query.meal, () => data.value?.day], async ([open, day]) => {
  if (open !== '1' || !day) return
  await nextTick()
  mealSection.value?.scrollIntoView({ block: 'center' })
}, { immediate: true })
useTogetherRefresh(refresh)
</script>

<template>
  <div class="daily-routine">
    <p v-if="error" class="form-error" role="alert">{{ error }} <button v-if="!data" class="button outline" type="button" @click="refresh">重试</button></p>
    <p v-if="!data && !error" class="panel" role="status">正在打开日常…</p>
    <template v-if="data">
      <section class="panel daily-lights" :class="{ 'lights-out': bothOff }">
        <span class="daily-icon" aria-hidden="true"><MoonStar v-if="bothOff" class="daily-moon" :size="23" /><Lamp v-else :size="23" /></span>
        <div class="daily-copy">
          <h2>一起熄灯</h2>
          <p aria-live="polite">{{ bothOff ? '灯熄了，今晚好梦。' : data.lights.mine ? '你先说了晚安，等对方来一起熄灯。' : data.lights.partner ? '对方已经说晚安了，等你关上最后一盏灯。' : '睡前各点一次，小屋就会熄灯。' }}</p>
        </div>
        <button class="button outline" type="button" :aria-pressed="data.lights.mine" :disabled="busy" @click="toggle('lights')">
          {{ data.lights.mine ? '收回晚安' : '说声晚安' }}
        </button>
      </section>
      <div v-if="data.meal" ref="mealSection">
        <MealChoice :key="data.day" :meal="data.meal" :busy="busy" @select="choice => save('meal', { day: data!.day, choice })" />
      </div>
      <section class="panel daily-study">
        <div class="daily-study-head">
          <span class="daily-icon" aria-hidden="true"><BookOpen :size="22" /></span>
          <div class="daily-copy">
            <h2>一起学习</h2>
            <p aria-live="polite">{{ data.study.mine && data.study.partner ? '今天你们都学过了。' : data.study.partner ? '对方今天已经打卡。' : data.study.mine ? '你的学习打卡已记下。' : '学完就打个卡，给今天留个记号。' }}</p>
          </div>
          <button class="button outline" type="button" :disabled="busy" :aria-pressed="data.study.mine" @click="toggle('study')">
            <Check v-if="data.study.mine" :size="15" aria-hidden="true" />{{ data.study.mine ? '撤销打卡' : '今天学过了' }}
          </button>
        </div>
        <details class="study-reminder">
          <summary>{{ data.reminderTime ? '每日提醒 · ' + data.reminderTime : '设置我的每日提醒' }}</summary>
          <p>提醒只发到自己的手机。当天已打卡会跳过提醒。</p>
          <button v-if="inAndroidApp" type="button" class="button text" @click="sendToAndroid('notifications')">手机通知设置</button>
          <form @submit.prevent="save('reminder', { time: reminderTime })">
            <label for="study-time">提醒时间{{ timeZone === 'Asia/Shanghai' ? '（北京时间）' : '（小屋时区）' }}</label>
            <div class="room-filters" role="group" aria-label="常用提醒时间">
              <button v-for="time in reminderPresets" :key="time" type="button" class="button outline" :aria-pressed="time === reminderTime" :disabled="busy" @click="reminderTime = time">{{ time }}</button>
            </div>
            <div class="study-time-row">
              <input id="study-time" v-model="reminderTime" type="time" required :disabled="busy" />
              <button class="button primary" type="submit" :disabled="busy || !reminderTime">{{ data.reminderTime ? '保存时间' : '开启提醒' }}</button>
              <button v-if="data.reminderTime" class="button outline" type="button" :disabled="busy" @click="save('reminder', { time: null })">关闭</button>
            </div>
          </form>
        </details>
      </section>
    </template>
  </div>
</template>

<style scoped>
.daily-routine { display:grid; gap:12px; }
.daily-lights,.daily-study-head { display:flex; align-items:center; flex-wrap:wrap; gap:12px; }
.daily-copy { flex:1 1 170px; min-width:0; }
.daily-copy h2 { margin:0 0 4px; font-size:clamp(18px,3vw,23px); }
.daily-copy p,.study-reminder p { margin:0; font-size:14px; line-height:1.55; color:var(--muted); }
.daily-icon { width:44px; height:44px; display:grid; place-items:center; border-radius:13px; background:#f0e1d0; color:#67472c; }
.daily-lights { isolation:isolate; position:relative; background:#fff7eb; transition:color var(--motion-state), border-color var(--motion-state); }
.daily-lights::before { content:''; position:absolute; inset:0; z-index:-1; border-radius:inherit; opacity:0; background:radial-gradient(ellipse at 12% 20%,#54516b,#302d43 66%); transition:opacity var(--motion-moment) var(--motion-out); }
.lights-out { color:#fff8ec; border-color:#333147; }
.lights-out::before { opacity:1; }
.lights-out .daily-icon { background:#514c64; color:#fbe7b5; }
.daily-moon { animation: moon-arrive var(--motion-moment) var(--motion-out); }
@keyframes moon-arrive { from { opacity:.4; transform:translateY(4px) scale(.86); } }
.lights-out .daily-copy p { color:#eee2f0; }
.lights-out button { color:#fff8ec; background:#514c64; border-color:#8b8195; }
.daily-study .daily-icon { background:var(--soft); color:var(--accent); }
.study-reminder { border-top:1px solid var(--border); margin-top:14px; padding-top:3px; }
.study-reminder summary { cursor:pointer; min-height:var(--touch); align-content:center; font-weight:650; }
.study-reminder form { display:grid; gap:5px; margin-top:12px; }
.study-time-row { display:flex; flex-wrap:wrap; gap:8px; }
.study-time-row input { min-height:var(--touch); border:1px solid var(--border); border-radius:10px; padding-inline:8px; background:var(--surface); color:var(--ink); font:inherit; }
@media (prefers-reduced-motion:reduce) { .daily-moon { animation:none; } }
</style>
