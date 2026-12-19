import { computed, ref, watch } from 'vue'
import { calendarDay } from '../../src/shared/protocol.js'
import { pluginOptions, profile, timeZone } from '../../src/client/lib/session.js'
import type { NudgeData } from './types.js'

const activity = ref<NudgeData>()
const date = ref('')
const pulse = ref(0)
export const flash = computed(() => pulse.value)
export const lights = computed(() => {
  const item=activity.value
  const today = (time:number|null) => !!time && calendarDay(new Date(time),timeZone.value) === date.value
  return (item && today(item.sentAt) ? 1:0) | (item && today(item.receivedAt) ? 2:0)
})
export function syncSky(account:number | undefined, value:NudgeData, animate:boolean) {
  if (!account || profile.value?.id!==account || !pluginOptions('interactions')) return
  const before = activity.value
  date.value=calendarDay(new Date(),timeZone.value)
  activity.value=value
  if (animate && ((value.sentAt && value.sentAt!==(before?.sentAt ?? null)) ||
    (value.receivedAt && value.receivedAt!==(before?.receivedAt ?? null)))) pulse.value++
}
export function updateNight() {
  date.value = calendarDay(new Date(),timeZone.value)
}
export function localWish() { pulse.value++ }
watch(() => pluginOptions('interactions') ? profile.value?.id : undefined, () => {
  activity.value=undefined
  pulse.value=0
}, {flush:'sync'})
