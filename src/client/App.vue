<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { House, SlidersHorizontal, WifiOff } from '@lucide/vue'
import { liveTopics, type AndroidRelease, type Bootstrap } from '../shared/protocol.js'
import PrimaryDock from './components/PrimaryDock.vue'
import { provideSeason } from './seasons/season.js'
import SeasonSwitch from './seasons/SeasonSwitch.vue'
import { daylight, still } from './lib/atmosphere.js'
import Login from './Login.vue'
import { api, isConnectionError, pluginOptions, profile, readApi, session, unread } from './lib/session.js'
import { clearPlugins, loadPlugins, pages, router } from './lib/plugins.js'
import { useLiveConnection, useLiveRefresh } from './lib/live-updates.js'
import { canSend, retryTime, routeChanged } from './lib/recovery.js'
import { messageOf, useConnection, useForegroundPoll } from './lib/ui.js'
import { settingsRefreshEvent } from '../../plugins/settings/types.js'
import { inAndroidApp, installedAndroidCode, isAndroidUpdate, onAndroid, notifyShell, sendToAndroid, type AndroidUpdateStatus } from './lib/android.js'
import { clearLastOfflineAccount, readOfflineBootstrap, saveOfflineBootstrap } from './lib/offline-cache.js'

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
const Account = defineAsyncComponent(() => import('./components/Account.vue'))
const accountOpen = ref(false)
const androidRelease = ref<AndroidRelease | null>(null)
const updateStatus = ref<AndroidUpdateStatus>('idle')
let updateRequest: AbortController | undefined
let lastUpdateCheck = 0
const loading = ref(true)
const error = ref('')
const slowStart = ref(false)
let slowTimer: number | undefined
function retryStartup() {
  if (!slowStart.value && loading.value) return
  error.value = ''
  void refreshSession(true)
}
const offlineSession = ref(false)
const welcomeLines = [
  '平常的一天，也值得一起记住。',
  '想说的话，可以慢慢说。',
  '给今天留一点一起发呆的时间。',
  '你分享的小事，我也想好好听。',
]
const welcomeLine = welcomeLines[(new Date().getDate() - 1) % welcomeLines.length]
const prompt = ref<InstallPrompt | null>(null)
const installed = ref(inAndroidApp || window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
const online = useConnection()
const { active: season, hidden: resting } = provideSeason()
const seasonNight = computed(() => !!season.value?.night && (!profile.value || (!daylight.value && router.currentRoute.value.path === '/')))
const updateAvailable = computed(() => online.value && isAndroidUpdate(androidRelease.value))
const runningEntry = document.querySelector('script[type="module"][src^="/assets/index-"]')?.getAttribute('src')
const worker = navigator.serviceWorker
const webReleaseChanged = ref(false)
// A locally installed APK may be ahead of the hosted release. Its older web
// bundle would be a downgrade, even though the entry fingerprints differ.
const canRefreshPage = computed(() => installedAndroidCode < 10 ||
  Boolean(androidRelease.value && androidRelease.value.versionCode >= installedAndroidCode))
const pageUpdateAvailable = computed(() => canRefreshPage.value && webReleaseChanged.value)
let lastPageCheck = 0
const nav = computed(() => {
  const order = ['/messages', '/gallery', '/together', '/pet']
  const available = pages.value.filter(page => !page.secondary && (page.path !== '/pet' || !pluginOptions('together')))
  return [{ path: '/', label: '首页', icon: House }, ...available.sort((a, b) => order.indexOf(a.path) - order.indexOf(b.path))]
})
const bootstrapTheme = computed(() => {
  const current = session.value?.theme
  if (!current) return {}
  return {
    '--background': current.background, '--surface': current.surface, '--ink': current.ink, '--muted': current.muted,
    '--accent': current.accent, '--soft': current.soft, '--border': current.border,
    '--radius': `${current.radius}px`, '--touch': `${current.touchSize}px`,
    '--body-font': current.font === 'serif' ? 'var(--display-font)' : 'var(--system-font)',
    ...Object.fromEntries(Object.entries(session.value?.backgrounds ?? {}).map(([section, color]) => ['--section-' + section, color])),
    '--shadow': current.shadow === 'flat' ? 'none' : '0 10px 36px #5f30230a',
  }
})

let refreshingSession: Promise<void> | undefined
let sessionRequest: AbortController | undefined
let reconnectTimer: number | undefined
let failures = 0
let transient = false

function refreshSession(force = false): Promise<void> {
  if (refreshingSession && !force) return refreshingSession
  window.clearTimeout(reconnectTimer)
  sessionRequest?.abort()
  const request = new AbortController()
  sessionRequest = request
  refreshingSession = updateSession(request.signal).finally(() => {
    if (request.signal.aborted) return
    sessionRequest = refreshingSession = undefined
    if (transient && canSend()) {
      reconnectTimer = window.setTimeout(() => { if (canSend()) void refreshSession() }, retryTime(++failures) - Date.now())
    }
  })
  return refreshingSession
}

async function updateSession(signal: AbortSignal) {
  const hadSession = Boolean(profile.value)
  const network = readApi<Bootstrap>('/api/bootstrap', signal).then(data => ({ data }), issue => ({ issue }))
  window.clearTimeout(slowTimer)
  slowStart.value = false
  if (!hadSession) {
    loading.value = true
    if (!error.value) slowTimer = window.setTimeout(() => { slowStart.value = true }, 5200)
  }
  const cache = hadSession ? undefined : readOfflineBootstrap()
  let cachedPlugins: Promise<boolean> | undefined
  function showCached(cached: Bootstrap | undefined) {
    if (cached && !signal.aborted) {
      session.value = cached
      error.value = ''
      window.clearTimeout(slowTimer)
      offlineSession.value = true
      document.title = '我们俩'
      loading.value = false
      cachedPlugins = loadPlugins(cached.plugins.map(plugin => plugin.id)).then(() => true, () => false)
    }
  }
  try {
    if (cache) showCached(await Promise.race([cache, network.then(() => undefined)]))
    const discovery = await network
    if (signal.aborted) return
    if ('issue' in discovery) {
      if (!profile.value && cache && isConnectionError(discovery.issue)) showCached(await cache)
      throw discovery.issue
    }
    const data = discovery.data
    transient = false
    failures = 0
    const previousPlugins = JSON.stringify(session.value?.plugins ?? [])
    const nextPlugins = data.plugins.map(plugin => plugin.id)
    const nextPluginOptions = JSON.stringify(data.plugins)
    session.value = data
    offlineSession.value = false
    error.value = ''
    document.title = '我们俩'
    loading.value = false
    if (data.user) saveOfflineBootstrap(data)
    else void clearLastOfflineAccount()
    if (data.user) sendToAndroid('signed-in')
    if (data.user) {
      if (previousPlugins !== nextPluginOptions || (cachedPlugins && !(await cachedPlugins))) await loadPlugins(nextPlugins)
    } else clearPlugins()
    void refreshUnread()
  } catch (issue) {
    if (signal.aborted) return
    transient = isConnectionError(issue)
    if (transient) {
      if (profile.value) {
        offlineSession.value = true
        error.value = ''
      } else error.value = '暂时连不上小屋，网络恢复后会自动重连。'
    } else error.value = messageOf(issue)
  } finally {
    if (!signal.aborted) {
      window.clearTimeout(slowTimer)
      slowStart.value = false
      loading.value = false
    }
  }
}
let syncingSettings = false
let queuedSettings = false
async function syncSettings() {
  const current = session.value
  if (loading.value || !current?.user || !current.csrf || !pluginOptions('settings')) return
  if (syncingSettings) { queuedSettings = true; return }
  syncingSettings = true
  try {
    const updated = await api<Bootstrap>('/api/bootstrap')
    if (session.value !== current || !updated.user) return
    const nextIds = updated.plugins.map(plugin => plugin.id)
    const changed = nextIds.join(',') !== current.plugins.map(plugin => plugin.id).join(',')
    if (changed) {
      session.value = updated
      saveOfflineBootstrap(updated)
      await loadPlugins(nextIds)
      if (!pluginOptions('messages')) unread.value = 0
      else void refreshUnread()
    } else {
      current.backgrounds = updated.backgrounds
      current.hiddenModules = updated.hiddenModules
      saveOfflineBootstrap(updated)
    }
  } catch { /* On reconnect the settings sync will run again. */ }
  finally {
    syncingSettings = false
    if (queuedSettings) { queuedSettings = false; void syncSettings() }
  }
}
async function refreshUnread() {
  if (!profile.value || !pluginOptions('messages')) return
  const user = profile.value.id
  try {
    const data = await api<{ unread: number }>('/api/messages/unread')
    if (profile.value?.id === user) unread.value = data.unread
  }
  catch { /* The messages page shows its own connection status. */ }
}
async function offerInstall() {
  const event = prompt.value
  if (!event) return
  prompt.value = null
  await event.prompt()
  if ((await event.userChoice).outcome === 'accepted') installed.value = true
}
const installPrompt = (event: Event) => { event.preventDefault(); prompt.value = event as InstallPrompt }
const didInstall = () => { installed.value = true; prompt.value = null }
const openMessages = () => { void router.push('/messages') }
const openHome = () => { void router.push('/') }
async function checkAndroidUpdate() {
  if (!onAndroid || !navigator.onLine || !profile.value || updateRequest) return
  const request = new AbortController()
  updateRequest = request
  updateStatus.value = 'checking'
  try {
    const data = await api<{ release: AndroidRelease | null }>('/api/downloads/android/release', 'GET', undefined, request.signal)
    if (updateRequest !== request) return
    androidRelease.value = data.release
    updateStatus.value = 'ready'
    if (installedAndroidCode >= 10) checkPageUpdate()
  } catch {
    if (updateRequest !== request) return
    androidRelease.value = null
    updateStatus.value = 'error'
  } finally {
    if (updateRequest === request) {
      updateRequest = undefined
      lastUpdateCheck = Date.now()
    }
  }
}
function checkVisibleAndroidUpdate() {
  if (inAndroidApp && document.visibilityState === 'visible') void checkAndroidUpdate()
}
function checkPageUpdate() {
  if (!canRefreshPage.value || !runningEntry || !worker?.controller || !navigator.onLine || Date.now() - lastPageCheck < 60_000) return
  lastPageCheck = Date.now()
  worker.controller.postMessage({ type: 'check-app-shell' })
}
function checkNewWorker() {
  lastPageCheck = 0
  checkPageUpdate()
}
function receivePageUpdate(event: MessageEvent) {
  if (!worker?.controller || event.source !== worker.controller || event.data?.type !== 'app-shell-ready') return
  // An older server can offer a new APK before its browser UI catches up.
  if (installedAndroidCode >= 12 && !(Number(event.data.androidVersion) >= installedAndroidCode)) {
    webReleaseChanged.value = false
    return
  }
  const entry = event.data.entry
  if (typeof entry === 'string' && /^\/assets\/index-[\w-]+\.js$/.test(entry)) webReleaseChanged.value = entry !== runningEntry
}
function refreshPage() { if (pageUpdateAvailable.value) window.location.reload() }
function openAccount() {
  accountOpen.value = true
  checkPageUpdate()
  if (updateStatus.value !== 'ready' || Date.now() - lastUpdateCheck >= 30_000) void checkAndroidUpdate()
}
function reconnectSession(event: Event) {
  if (!canSend() || !(transient || offlineSession.value || loading.value)) return
  // A DNS or cellular connection can stall without firing an offline event.
  void refreshSession(event.type === routeChanged || event.type === 'online')
}
function primaryIndex(path: string) {
  const direct = nav.value.findIndex(entry => entry.path === path)
  if (direct < 0 && (path === '/pet' || path === '/journal')) return nav.value.findIndex(entry => entry.path === '/together')
  return direct
}
const selectedTab = computed(() => primaryIndex(router.currentRoute.value.path))
const travel = ref(0)
watch(() => router.currentRoute.value.path, (path, previous) => {
  const from = primaryIndex(previous), to = primaryIndex(path)
  travel.value = from < 0 || to < 0 ? 0 : Math.sign(to - from)
})
const hideSensitive = (event: PageTransitionEvent) => { if (event.persisted) document.documentElement.setAttribute('data-hut-paused', '') }
const showVerified = async (event: PageTransitionEvent) => {
  if (event.persisted) await refreshSession()
  document.documentElement.removeAttribute('data-hut-paused')
}
const chromeMode = computed(() => {
  if (!profile.value || loading.value || error.value) return 'chrome-night'
  return daylight.value ? 'chrome-day' : router.currentRoute.value.path === '/' ? 'chrome-night' : 'chrome-light'
})
watch(chromeMode, value => {
  const colors = { 'chrome-day':'#f8f3ec', 'chrome-night':'#11162e', 'chrome-light':'#f3f4fb' }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',colors[value])
  notifyShell(value)
}, { immediate:true })
watch(() => profile.value?.id, userId => {
  updateRequest?.abort()
  updateRequest = undefined
  androidRelease.value = null
  webReleaseChanged.value = false
  lastPageCheck = 0
  updateStatus.value = 'idle'
  lastUpdateCheck = 0
  if (!userId) {
    accountOpen.value = false
    clearPlugins()
  }
  else checkVisibleAndroidUpdate()
})
onMounted(() => {
  worker?.addEventListener('message', receivePageUpdate)
  worker?.addEventListener('controllerchange', checkNewWorker)
  window.addEventListener('beforeinstallprompt', installPrompt)
  window.addEventListener('appinstalled', didInstall)
  if (inAndroidApp) {
    window.addEventListener('xiaowu:open-messages', openMessages)
    window.addEventListener('xiaowu:open-home', openHome)
  }
  window.addEventListener('pagehide', hideSensitive)
  window.addEventListener(settingsRefreshEvent, syncSettings)
  window.addEventListener('pageshow', showVerified)
  window.addEventListener('online', reconnectSession)
  window.addEventListener(routeChanged, reconnectSession)
  document.addEventListener('visibilitychange', reconnectSession)
  window.addEventListener('online', checkVisibleAndroidUpdate)
  document.addEventListener('visibilitychange', checkVisibleAndroidUpdate)
  void refreshSession()
})
onBeforeUnmount(() => {
  worker?.removeEventListener('message', receivePageUpdate)
  worker?.removeEventListener('controllerchange', checkNewWorker)
  window.removeEventListener('beforeinstallprompt', installPrompt)
  window.removeEventListener('appinstalled', didInstall)
  window.removeEventListener('xiaowu:open-messages', openMessages)
  window.removeEventListener('xiaowu:open-home', openHome)
  window.removeEventListener('pagehide', hideSensitive)
  window.removeEventListener(settingsRefreshEvent, syncSettings)
  window.removeEventListener('pageshow', showVerified)
  window.removeEventListener('online', reconnectSession)
  window.removeEventListener(routeChanged, reconnectSession)
  document.removeEventListener('visibilitychange', reconnectSession)
  window.clearTimeout(reconnectTimer)
  window.clearTimeout(slowTimer)
  sessionRequest?.abort()
  window.removeEventListener('online', checkVisibleAndroidUpdate)
  document.removeEventListener('visibilitychange', checkVisibleAndroidUpdate)
  updateRequest?.abort()
})
useLiveConnection(() => Boolean(!loading.value && profile.value && session.value?.csrf && liveTopics.some(topic => pluginOptions(topic))))
useLiveRefresh('messages', refreshUnread, 18)
useLiveRefresh('settings', syncSettings, 45)
useForegroundPoll(checkPageUpdate, 120, () => Boolean(profile.value))
</script>

<template>
  <div class="site" :style="bootstrapTheme" :data-sky="daylight ? 'linen' : 'dusk'" :data-motion="still ? 'quiet' : 'full'"
    :data-season="season?.id" :data-season-tone="season ? (seasonNight ? 'night' : 'light') : undefined"
    :data-season-paused="season && resting || undefined"
    :data-view="router.currentRoute.value.path.slice(1) || 'home'">
    <component v-if="season" :is="season.overlay" :night="seasonNight" :still="still" :paused="resting" />
    <div v-if="loading || error" class="startup-screen">
      <div class="startup-postcard">
        <div class="startup-art" aria-hidden="true"></div>
        <div class="startup-caption"><strong>我们俩</strong>
          <span v-if="error" role="alert">{{ error }}</span>
          <span v-else-if="slowStart" role="status">网络有点慢，可以再等一下或重新连接。</span>
          <span v-else>{{ welcomeLine }}</span>
        </div>
      </div>
      <span v-if="!error && !slowStart" class="startup-announcement" role="status">正在打开我们俩</span>
      <button v-if="error || slowStart" class="startup-connect" type="button" @click="retryStartup"
        :disabled="loading && !slowStart">{{ loading && !slowStart ? '正在重连…' : '重新连接' }}</button>
    </div>
    <Login v-else-if="!profile" @logged-in="refreshSession()" />
    <template v-else>
      <header class="site-header">
        <div class="header-inner">
          <RouterLink class="brand pair-brand" to="/" :title="session?.app.name"><svg class="pair-symbol" aria-hidden="true" width="34" height="34" viewBox="22 22 64 64" fill="none">
            <path fill="currentColor" d="M54 79C41 71 25 61 25 46C25 31 43 24 54 38L62 48C66 53 70 52 74 49C71 60 61 60 55 53L48 45C41 36 32 41 34 50C36 59 47 68 54 73C63 67 75 57 81 46C83 59 66 73 54 79Z"/>
            <path class="pair-star" fill="currentColor" d="M68 24Q69.8 35 80 37Q69.8 38.4 68 50Q66.2 38.4 56 37Q66.2 35 68 24Z"/>
          </svg><span>我们俩</span></RouterLink>
          <PrimaryDock :items="nav" :selected="selectedTab" :unread="pluginOptions('messages') ? unread : 0" />
          <div class="header-tools">
          <span v-if="!online" class="offline-indicator" role="img" aria-label="当前离线" title="当前离线"><WifiOff :size="16" aria-hidden="true" /></span>
          <SeasonSwitch />
          <RouterLink v-if="pluginOptions('settings')" class="icon-button hut-settings-link" to="/settings" aria-label="小屋设置" title="小屋设置"><SlidersHorizontal :size="20" /></RouterLink>
          <button type="button" class="profile-button" aria-label="我的账号与设备" :aria-describedby="updateAvailable ? 'android-update-dot' : pageUpdateAvailable ? 'page-update-dot' : undefined" @click="openAccount">
            <span class="avatar profile-avatar">{{ Array.from(profile.name)[0] }}<span v-if="updateAvailable" id="android-update-dot" class="profile-update-dot" role="img" aria-label="有安卓新版本"></span><span v-else-if="pageUpdateAvailable" id="page-update-dot" class="profile-update-dot" role="img" aria-label="小屋页面有更新"></span></span>
            <span class="profile-name">{{ profile.name }}</span>
          </button>
          </div>
        </div>
      </header>
      <main class="page-frame" :class="{ 'messages-frame': router.currentRoute.value.path === '/messages' }">
        <RouterView v-slot="{ Component, route }">
          <div :key="profile.id + ':' + route.path" class="route-page" :data-travel="travel"><component :is="Component" /></div>
        </RouterView>
      </main>
      <Account v-if="accountOpen" :installed="installed" :install-available="!!prompt" :release="online ? androidRelease : null"
        :update-status="online ? updateStatus : 'error'" :page-update-available="pageUpdateAvailable"
        @check-update="checkAndroidUpdate" @refresh-page="refreshPage" @close="accountOpen = false" @install="offerInstall" />
    </template>
  </div>
</template>
