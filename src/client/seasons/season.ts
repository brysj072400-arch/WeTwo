import { computed, inject, onBeforeUnmount, onMounted, provide, ref, type Component, type InjectionKey } from 'vue'
import { calendar } from './settings.js'

export interface Season {
  id: string
  label: string
  icon: Component
  night: boolean
  scene: Component
  overlay: Component
  matches: (month: number, day: number) => boolean
  greeting: (month: number, day: number) => string
}
const themes = Object.values(import.meta.glob<Season>('./*/theme.ts', { eager:true, import:'default' }))

// The event uses the same civil day on both phones, even when travelling.
const dayMs = 86_400_000
const beijing = 8 * 3_600_000
const preference = (id:string) => 'wetwo:season:' + id + ':disabled'

function seasonState() {
  const today = ref(new Date(Date.now() + beijing))
  const hidden = ref(document.hidden)
  const month = computed(() => today.value.getUTCMonth() + 1)
  const day = computed(() => today.value.getUTCDate())
  const offered = computed(() => {
    for (const entry of calendar) {
      const theme = themes.find(item => item.id === entry.id)
      if (theme && (entry.mode === 'on' || (entry.mode === 'auto' && theme.matches(month.value, day.value)))) return theme
    }
  })
  const choices = ref<Record<string, boolean>>({})
  const active = computed(() => offered.value && !choices.value[offered.value.id] ? offered.value : undefined)
  const greeting = computed(() => active.value?.greeting(month.value, day.value))
  function toggle() {
    if (!offered.value) return
    const id = offered.value.id
    choices.value[id] = !choices.value[id]
    try {
      if (choices.value[id]) localStorage.setItem(preference(id), '1')
      else localStorage.removeItem(preference(id))
    } catch { /* Storage is optional; keep the in-memory choice. */ }
  }
  function syncChoice() {
    try {
      for (const { id } of calendar) choices.value[id] = localStorage.getItem(preference(id)) === '1'
    } catch { /* Unavailable. */ }
  }
  function storageChanged(event: StorageEvent) {
    if (!event.key || event.key.startsWith('wetwo:season:')) syncChoice()
  }
  let midnight: number | undefined
  function pause() {
    window.clearTimeout(midnight)
    hidden.value = true
  }
  function refresh() {
    pause()
    const now = Date.now()
    today.value = new Date(now + beijing)
    hidden.value = document.hidden
    if (!hidden.value) midnight = window.setTimeout(refresh, dayMs - ((now + beijing) % dayMs))
  }
  syncChoice()
  onMounted(() => {
    refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('pagehide', pause)
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', storageChanged)
  })
  onBeforeUnmount(() => {
    pause()
    document.removeEventListener('visibilitychange', refresh)
    window.removeEventListener('pageshow', refresh)
    window.removeEventListener('pagehide', pause)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('storage', storageChanged)
  })
  return { offered, hidden, active, greeting, toggle }
}

const key: InjectionKey<ReturnType<typeof seasonState>> = Symbol('season')
export function provideSeason() {
  const season = seasonState()
  provide(key, season)
  return season
}
export function useSeason() { return inject(key)! }
