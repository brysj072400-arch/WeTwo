import { computed, ref, watch } from 'vue'
import { profile } from './session.js'

const system = window.matchMedia('(prefers-reduced-motion: reduce)')
const prefersStill = ref(system.matches)
const sync = () => { prefersStill.value = system.matches }
if (system.addEventListener) system.addEventListener('change',sync)
else system.addListener(sync)
export const theatreOpen = ref(false)
const quiet = ref(false)
const day = ref(false)
const key = (account: number) => 'xiaowu:appearance:' + account
export const still = computed(() => quiet.value || prefersStill.value)
export const daylight = computed(() => day.value)
export const motionPreference = computed(() => quiet.value)
export const systemStill = computed(() => prefersStill.value)
watch(() => profile.value?.id, id => {
  let choice = ''
  try { if (id) choice = localStorage.getItem(key(id)) ?? '' } catch { /* optional preference */ }
  quiet.value = choice.includes('still')
  day.value = choice.includes('day')
}, { immediate: true, flush: 'sync' })
export function changeAtmosphere(option:'day'|'still') {
  const id = profile.value?.id
  if (!id) return
  if (option === 'day') day.value = !day.value
  else quiet.value = !quiet.value
  try { localStorage.setItem(key(id), (day.value?'day':'night') + (quiet.value?' still':'')) } catch { /* current window only */ }
}
