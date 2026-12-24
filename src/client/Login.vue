<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight, Eye, EyeOff, Blend, LockKeyhole } from '@lucide/vue'
import Shoreline from '../../plugins/dashboard/Shoreline.vue'
import { useSeason } from './seasons/season.js'
import SeasonSwitch from './seasons/SeasonSwitch.vue'
import { api, session } from './lib/session.js'
import { messageOf } from './lib/ui.js'

const emit = defineEmits<{ loggedIn: [] }>()
const handle = ref('')
const password = ref('')
const visible = ref(false)
const busy = ref(false)
const error = ref('')
const setupNeeded = computed(() => session.value?.setupNeeded)
const { active: season } = useSeason()

async function login() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api('/api/auth/login', 'POST', { handle: handle.value, password: password.value })
    password.value = ''
    emit('loggedIn')
  } catch (issue) { error.value = messageOf(issue) }
  finally { busy.value = false }
}
</script>

<template>
  <main class="entrance">
    <div class="entrance-art" aria-hidden="true">
      <component v-if="season" :is="season.scene" entrance />
      <Shoreline v-else />
    </div>
    <section class="entrance-card">
      <SeasonSwitch />
      <div class="brand-symbol" aria-hidden="true"><Blend :size="26" :stroke-width="1.7" /></div>
      <h1>我们俩</h1>
      <p class="entrance-welcome">{{ setupNeeded ? '先给两个人各布置一个账号。' : session?.app.welcome }}</p>
      <div v-if="setupNeeded" class="setup-note">
        <LockKeyhole :size="20" />
        <div>在运行小屋的电脑上打开 PowerShell，进入项目目录并运行 <code>npm run setup</code>。设置完成后刷新这里。</div>
      </div>
      <form v-else class="form-stack" @submit.prevent="login">
        <label>账号<input v-model="handle" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="30" placeholder="输入你的账号" /></label>
        <label>密码<span class="password-field"><input v-model="password" name="password" autocomplete="current-password" :type="visible ? 'text' : 'password'" required maxlength="256" placeholder="输入你的密码" />
          <button class="icon-button" type="button" :aria-label="visible ? '隐藏密码' : '显示密码'" @click="visible = !visible"><EyeOff v-if="visible" :size="18" /><Eye v-else :size="18" /></button></span></label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <button type="submit" class="button primary enter-button" :disabled="busy">{{ busy ? '正在开门…' : '进小屋' }} <ArrowRight :size="19" /></button>
      </form>
      <div class="private-note"><LockKeyhole :size="14" /> 双人私密空间</div>
    </section>
  </main>
</template>
