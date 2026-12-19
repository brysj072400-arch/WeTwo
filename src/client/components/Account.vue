<script setup lang="ts">
import { canInstallAndroidRelease, inAndroidApp, installedAndroidCode, installedAndroidName, isAndroidUpdate, onAndroid, sendToAndroid, type AndroidUpdateStatus } from '../lib/android.js'
import { computed, onMounted, ref } from 'vue'
import { Bell, Download, LogOut, RefreshCw, Smartphone } from '@lucide/vue'
import type { AndroidRelease } from '../../shared/protocol.js'
import Modal from './Modal.vue'
import { api, clearProfile, profile } from '../lib/session.js'
import { displayTime, notify } from '../lib/ui.js'

type Device = { id: string; device: string; createdAt: number; current: boolean }
const props = defineProps<{ installed: boolean; installAvailable: boolean; release: AndroidRelease | null; updateStatus: AndroidUpdateStatus; pageUpdateAvailable: boolean }>()
const emit = defineEmits<{ close: []; install: []; 'check-update': []; 'refresh-page': [] }>()
const devices = ref<Device[]>([])
const busy = ref(false)
const installHelp = ref(false)
const incompatible = computed(() => !!props.release && !canInstallAndroidRelease(props.release))
const updateAvailable = computed(() => isAndroidUpdate(props.release))
const downloadPath = computed(() => '/api/downloads/android' + (props.release ? `?version=${props.release.versionCode}` : ''))

async function load() {
  try { devices.value = await api('/api/auth/devices') }
  catch (error) { notify(error) }
}
async function revoke(device: Device) {
  if (busy.value) return
  busy.value = true
  try {
    await api(`/api/auth/devices/${device.id}`, 'DELETE')
    if (device.current) clearProfile()
    else await load()
  } catch (error) { notify(error) }
  finally { busy.value = false }
}
async function logout(everywhere: boolean) {
  if (busy.value) return
  if (everywhere && !window.confirm('退出这个账号在所有设备上的登录？')) return
  busy.value = true
  try {
    await api(everywhere ? '/api/auth/logout-all' : '/api/auth/logout', 'POST')
    sendToAndroid('signed-out')
    clearProfile()
  } catch (error) { notify(error) }
  finally { busy.value = false }
}
function install() {
  if (props.installAvailable) emit('install')
  else installHelp.value = !installHelp.value
}
onMounted(load)
</script>

<template>
  <Modal :title="profile?.name ?? '我的账号'" @close="emit('close')">
    <section class="account-area">
      <section v-if="pageUpdateAvailable" class="account-update" aria-label="小屋页面更新">
        <button type="button" class="button outline full-button" @click="emit('refresh-page')"><RefreshCw :size="18" aria-hidden="true" /> 刷新小屋页面</button>
        <p>有新内容可用。保存正在编辑的内容后，可以刷新。</p>
      </section>
      <section v-if="onAndroid" class="account-update" aria-label="安卓 App 版本">
        <h3>安卓 App <span v-if="inAndroidApp && installedAndroidName">· 当前 {{ installedAndroidName }}</span><span v-else-if="release">· {{ release.versionName }}</span></h3>
        <p v-if="updateAvailable && release?.notes">{{ release.notes }}</p>
        <a v-if="updateAvailable" class="button primary full-button" :href="downloadPath" download><Download :size="18" /> 下载新版本 {{ release?.versionName }}</a>
        <p v-else-if="incompatible" role="status">此手机的 Android 版本低于新版要求。</p>
        <p v-else-if="inAndroidApp && release && installedAndroidCode > 0" role="status">{{ installedAndroidCode === release.versionCode ? '已是最新版本' : '此手机已安装较新的版本' }}</p>
        <p v-else-if="inAndroidApp && updateStatus === 'error'" role="status">暂时无法检查更新。</p>
        <p v-else-if="inAndroidApp && updateStatus === 'ready'" role="status">暂未取得可用的版本信息。</p>
        <a v-if="!inAndroidApp || (!incompatible && updateStatus === 'ready' && (!release || !installedAndroidCode))"
          class="button outline full-button" :href="downloadPath" download><Download :size="18" /> 下载安卓 App</a>
        <button v-if="inAndroidApp && !updateAvailable" type="button" class="button text" :disabled="updateStatus === 'checking'" @click="emit('check-update')">
          {{ updateStatus === 'checking' ? '正在检查…' : '重新检查' }}
        </button>
      </section>
      <button v-if="inAndroidApp" type="button" class="button outline full-button" @click="sendToAndroid('notifications')"><Bell :size="18" /> 手机通知设置</button>
      <h3>已登录设备</h3>
      <ul class="simple-list device-list">
        <li v-for="device in devices" :key="device.id"><Smartphone :size="20" /><span><strong>{{ device.device }}</strong><small>{{ device.current ? '当前设备' : displayTime(device.createdAt, true) }}</small></span>
          <button v-if="!device.current" type="button" class="button text" :disabled="busy" @click="revoke(device)">退出设备</button></li>
      </ul>
      <button v-if="!installed" type="button" class="button outline full-button" @click="install"><Download :size="18" /> 添加到主屏幕</button>
      <p v-if="installHelp" class="install-help">在 iPhone 的 Safari 中，打开分享菜单并选择「添加到主屏幕」。在 Android 的 Chrome 中，打开浏览器菜单并选择「添加到主屏幕」或「安装」。</p>
      <button class="button outline full-button" type="button" :disabled="busy" @click="logout(false)"><LogOut :size="18" /> 退出登录</button>
      <button class="button text full-button" type="button" :disabled="busy" @click="logout(true)">退出我的所有设备</button>
    </section>
  </Modal>
</template>

<style scoped>
.account-update { display: grid; gap: 8px; padding: 12px; border-radius: 14px; background: var(--soft); }
.account-update h3 span, .account-update p { color: var(--muted); font-size: 13px; }
.account-update .button.text { justify-self: start; }
</style>
