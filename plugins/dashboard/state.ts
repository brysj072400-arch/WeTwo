import { ref, watch } from 'vue'
import { api, profile } from '../../src/client/lib/session.js'
import { messageOf } from '../../src/client/lib/ui.js'
import { readCachedPage, writeCachedPage } from '../../src/client/lib/offline-cache.js'
import { onLiveChange } from '../../src/client/lib/live-updates.js'
import type { DashboardData } from './types.js'

export const dashboard = ref<DashboardData | null>(null)
export const dashboardError = ref('')
let reuseUntil = 0
let generation = 0
let loading: Promise<void> | undefined
let refreshAgain = false
onLiveChange('dashboard', () => { reuseUntil = 0 })
watch(() => profile.value?.id, () => {
  generation++
  dashboard.value = null
  dashboardError.value = ''
  reuseUntil = 0
  loading = undefined
  refreshAgain = false
}, { flush: 'sync' })
export function setDashboard(data: DashboardData): void {
  generation++
  dashboard.value = data
  reuseUntil = Date.now() + 15_000
  const user = profile.value?.id
  if (user) writeCachedPage(user, '/api/dashboard/', data)
}
export async function changeCover(photoId: string | null) {
  const id = profile.value?.id
  const data = await api<DashboardData>('/api/dashboard/cover', 'PUT', { photoId })
  if (profile.value?.id === id) setDashboard(data)
}
export function refreshDashboard(force = false): Promise<void> {
  if (loading) {
    if (force) refreshAgain = true
    return loading
  }
  const task = loadDashboard(force).finally(() => {
    if (loading !== task) return
    loading = undefined
    if (refreshAgain) {
      refreshAgain = false
      void refreshDashboard(true)
    }
  })
  loading = task
  return task
}
async function loadDashboard(force: boolean) {
  const revision = generation
  const user = profile.value?.id
  if (!force && dashboard.value && reuseUntil > Date.now()) return
  if (!dashboard.value && user) {
    const cached = await readCachedPage<DashboardData>(user, '/api/dashboard/')
    if (revision !== generation) return
    if (user === profile.value?.id && cached) {
      dashboard.value = cached
      dashboardError.value = ''
      reuseUntil = Date.now() + 8_000
      if (!navigator.onLine) return
    }
  }
  if (!navigator.onLine) return
  try {
    const data = await api<DashboardData>('/api/dashboard/')
    if (revision === generation && user === profile.value?.id) {
      setDashboard(data)
      dashboardError.value = ''
    }
  } catch (error) {
    if (user === profile.value?.id && !dashboard.value) dashboardError.value = messageOf(error)
  }
}
