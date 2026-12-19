import { onMounted, onUnmounted, ref } from 'vue'
import { timeZone } from './session.js'

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '操作暂时失败，请稍后再试'
}
export function notify(error: unknown): void {
  const message = messageOf(error)
  void import('./toast.js').then(({ toast }) => toast(message)).catch(() => window.alert(message))
}

const fullDay = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })
const shortDay = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', month: 'long', day: 'numeric' })
const weekDay = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'long' })

export function displayDay(day: string, year = true): string {
  return (year ? fullDay : shortDay).format(new Date(`${day}T00:00:00Z`))
}
export function weekday(day: string): string {
  return weekDay.format(new Date(`${day}T00:00:00Z`))
}
const timeFormats = new Map<string, Intl.DateTimeFormat>()
export function displayTime(timestamp: number, includeDay = false): string {
  const zone = timeZone.value
  const key = zone + ':' + includeDay
  let format = timeFormats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat('zh-CN', {
      timeZone: zone, month: includeDay ? 'short' : undefined, day: includeDay ? 'numeric' : undefined,
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    timeFormats.set(key, format)
  }
  return format.format(timestamp)
}

export function useForegroundPoll(refresh: () => void | Promise<void>, seconds: number, shouldPoll = () => true): void {
  const onFocus = () => { if (document.visibilityState === 'visible' && navigator.onLine) void refresh() }
  let timer: ReturnType<typeof setInterval>
  onMounted(() => {
    if (document.visibilityState === 'visible') void refresh()
    timer = setInterval(() => { if (shouldPoll()) onFocus() }, seconds * 1000)
    document.addEventListener('visibilitychange', onFocus)
    window.addEventListener('online', onFocus)
  })
  onUnmounted(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onFocus)
    window.removeEventListener('online', onFocus)
  })
}

export function useConnection() {
  const online = ref(navigator.onLine)
  const set = () => { online.value = navigator.onLine }
  onMounted(() => {
    window.addEventListener('online', set)
    window.addEventListener('offline', set)
  })
  onUnmounted(() => {
    window.removeEventListener('online', set)
    window.removeEventListener('offline', set)
  })
  return online
}
