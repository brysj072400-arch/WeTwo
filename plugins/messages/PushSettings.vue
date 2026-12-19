<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Bell, BellOff } from '@lucide/vue'
import { api } from '../../src/client/lib/session.js'
import { messageOf } from '../../src/client/lib/ui.js'

type PushState = { publicKey: string | null; enabled: boolean; secureOrigin: string | null }
const secureContext = window.isSecureContext
const hasServiceWorker = 'serviceWorker' in navigator
const hasPushManager = 'PushManager' in window
const hasNotifications = 'Notification' in window
const isAndroid = /Android/i.test(navigator.userAgent)
const androidChromium = isAndroid && /\b(?:Chrome|Chromium)\//.test(navigator.userAgent)
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true
const supported = secureContext && hasServiceWorker && hasPushManager && hasNotifications && (!isIOS || isStandalone)
const permission = ref<NotificationPermission>(hasNotifications ? Notification.permission : 'default')
const permissionHelp = androidChromium
  ? '在 Chrome 地址栏左侧打开站点权限，允许小屋通知。也请在手机的「设置 → 应用 → Chrome → 通知」允许 Chrome 通知。完成后重新打开这个窗口。'
  : '请在系统或浏览器设置里允许小屋通知，再重新打开这个窗口。'
const currentOrigin = window.location.origin
const secureOrigin = ref<string | null>(null)
const supportReason = computed(() => {
  if (!secureContext) return '当前打开的小屋不是 HTTPS 安全入口，浏览器因此关闭了后台推送。'
  if (isIOS && !isStandalone) return 'iPhone 或 iPad 请先将小屋添加到主屏幕，再从主屏幕图标打开。'
  if (!hasServiceWorker) return '当前浏览器不支持小屋所需的后台服务组件。'
  if (!hasPushManager) return '当前浏览器不支持 Web Push，请使用最新版 Chrome 打开小屋。'
  if (!hasNotifications) return '当前浏览器没有系统通知接口，请改用最新版 Chrome 打开小屋。'
  return '当前浏览器环境暂不支持留言通知。'
})
const capabilities = [
  { name: 'HTTPS 安全连接', available: secureContext },
  { name: 'Service Worker', available: hasServiceWorker },
  { name: 'Push API', available: hasPushManager },
  { name: '系统通知 API', available: hasNotifications },
]
const ready = ref(false)
const enabled = ref(false)
const busy = ref(false)
const status = ref('')
const error = ref('')
let registration: ServiceWorkerRegistration | undefined
let publicKey: string | null = null
let active = true
let workerTimer: number | undefined

async function readSettings() {
  const state = await api<PushState>('/api/message-push/')
  publicKey = state.publicKey
  enabled.value = state.enabled
  secureOrigin.value = state.secureOrigin
}

async function load() {
  if (!supported) {
    try { await readSettings() }
    catch (issue) { if (active) error.value = messageOf(issue) }
    return
  }
  ready.value = false
  error.value = ''
  try {
    const timeout = new Promise<never>((_, reject) => {
      workerTimer = window.setTimeout(() => reject(new Error('小屋组件还没启动，请刷新页面后重试。')), 6000)
    })
    const [worker] = await Promise.all([Promise.race([navigator.serviceWorker.ready, timeout]), readSettings()])
    if (!active) return
    registration = worker
    permission.value = Notification.permission
    if (enabled.value && !(await worker.pushManager.getSubscription())) {
      await api('/api/message-push/', 'DELETE')
      enabled.value = false
    }
    if (!publicKey) error.value = '小屋还未配置推送所需的 HTTPS 入口。'
    ready.value = Boolean(publicKey)
  } catch (issue) {
    if (active) error.value = messageOf(issue)
  } finally { window.clearTimeout(workerTimer) }
}

function keyBytes(key: string) {
  const base64 = key.replaceAll('-', '+').replaceAll('_', '/')
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), letter => letter.charCodeAt(0))
}

function subscriptionError(issue: unknown) {
  if (!(issue instanceof DOMException)) return messageOf(issue)
  if (issue.name === 'NotAllowedError') return `浏览器拒绝了这次推送请求。${permissionHelp}`
  if (/push service not available/i.test(issue.message)) {
    return isAndroid
      ? '手机的浏览器推送服务不可用。请检查 Google Play 服务是否已启用，再重试。'
      : '当前浏览器的推送服务不可用。请退出无痕模式，重新打开小屋。'
  }
  if (/could not connect to push server|push service error/i.test(issue.message)) {
    if (androidChromium) {
      return '安卓 Chrome 无法连接 Google 推送服务（FCM）。请确认 Google Play 服务已启用，并使用能访问 Google 推送服务的 Wi‑Fi、移动数据或手机 VPN。手机没有 Google Play 服务时，请改用 Firefox Android 打开同一个 HTTPS 地址。'
    }
    return '浏览器未能向推送服务注册。请切换 Wi‑Fi 或移动数据，在还能打开小屋的网络上重试。'
  }
  if (issue.name === 'InvalidStateError' || /no Service Worker/i.test(issue.message)) {
    return '浏览器的推送订阅状态异常。请重新打开小屋后再试。'
  }
  return `浏览器未能创建推送订阅（${issue.name}）。请重新打开小屋后再试。`
}

async function change(next: boolean) {
  if (busy.value || !registration || !publicKey) return
  busy.value = true
  status.value = ''
  error.value = ''
  try {
    if (next) {
      if (androidChromium && Notification.permission === 'default') {
        const result = await Notification.requestPermission()
        if (!active) return
        if (result !== 'granted') {
          if (result === 'default') error.value = '还没有收到通知授权。请在 Chrome 地址栏左侧的站点权限中允许通知，再点一次「开启留言通知」。'
          return
        }
      }
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: keyBytes(publicKey),
      })
      if (!active) return
      const { endpoint, keys } = subscription.toJSON()
      await api('/api/message-push/', 'PUT', { endpoint, keys })
      enabled.value = true
      status.value = '这台设备已开启留言通知。'
    } else {
      await api('/api/message-push/', 'DELETE')
      enabled.value = false
      status.value = '这台设备已关闭留言通知。'
    }
  } catch (issue) {
    if (!next || Notification.permission !== 'denied') error.value = subscriptionError(issue)
  } finally {
    permission.value = Notification.permission
    busy.value = false
  }
}

async function test() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    await api('/api/message-push/test', 'POST')
    status.value = '已发送测试，请查看系统通知。'
  } catch (issue) {
    error.value = messageOf(issue)
    await readSettings().catch(() => {})
  } finally { busy.value = false }
}

onMounted(load)
onUnmounted(() => { active = false; window.clearTimeout(workerTimer) })
</script>

<template>
  <section class="push-settings">
    <p>每台设备单独开启。锁屏只提示有新留言，点开后可查看正文。</p>
    <template v-if="!supported">
      <p class="form-error" role="status">{{ supportReason }}</p>
      <p v-if="!secureContext">当前地址：{{ currentOrigin }}</p>
      <a v-if="!secureContext && secureOrigin" class="button outline secure-entry" :href="secureOrigin">用 HTTPS 入口打开小屋</a>
      <ul class="push-diagnostics" aria-label="设备通知能力检测">
        <li v-for="item in capabilities" :key="item.name">
          <span>{{ item.name }}</span><strong>{{ item.available ? '可用' : '不可用' }}</strong>
        </li>
      </ul>
      <p v-if="isIOS && !isStandalone">iPhone/iPad 需 iOS 16.4 或更新版本，并从主屏幕小屋图标进入。</p>
      <p v-else-if="!hasPushManager || !hasNotifications">安卓请尝试最新版 Chrome，避免从微信等应用的内置浏览器打开。</p>
    </template>
    <p v-else-if="permission === 'denied'" class="form-error" role="status">通知权限已关闭。{{ permissionHelp }}</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-if="status" role="status">{{ status }}</p>
    <div v-if="supported" class="push-actions">
      <button v-if="enabled" class="button outline" type="button" :disabled="busy || !ready" @click="change(false)">
        <BellOff :size="16" aria-hidden="true" /> 关闭这台设备的通知
      </button>
      <button v-else-if="ready && permission !== 'denied'" class="button primary" type="button" :disabled="busy" @click="change(true)">
        <Bell :size="16" aria-hidden="true" /> 开启留言通知
      </button>
      <button v-if="enabled && permission === 'granted'" class="button outline" type="button" :disabled="busy || !ready" @click="test">发送测试通知</button>
      <button v-if="!ready && error" class="button outline" type="button" @click="load">重试</button>
      <p v-if="!ready && !error" role="status">正在读取通知设置…</p>
    </div>
  </section>
</template>

<style scoped>
.push-settings { display:grid; gap:12px; color:var(--muted); font-size:14px; line-height:1.6; }
.push-actions { display:flex; flex-wrap:wrap; gap:8px; }
.secure-entry { justify-self:start; text-decoration:none; }
.push-diagnostics { display:grid; gap:5px; margin:0; padding:10px 14px; list-style:none; border-radius:12px; background:var(--background); }
.push-diagnostics li { display:flex; justify-content:space-between; gap:12px; }
.push-diagnostics strong { color:var(--ink); }
</style>
