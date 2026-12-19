import { onMounted, onUnmounted, watch } from 'vue'
import { liveTopics, type LiveTopic } from '../../shared/protocol.js'
import { routeChanged, serviceRestored } from './recovery.js'
import { useForegroundPoll } from './ui.js'

const updates = new EventTarget()
let lastFrame = 0
const hasFreshStream = () => lastFrame > 0 && Date.now() - lastFrame < 35_000
const announce = (topic: LiveTopic) => updates.dispatchEvent(new Event(topic))

export function onLiveChange(topic: LiveTopic, callback: () => void): void {
  updates.addEventListener(topic, callback)
}

export function useLiveConnection(enabled: () => boolean): void {
  let source: EventSource | undefined
  let retry: number | undefined
  let stale: number | undefined
  let failures = 0
  function close() {
    window.clearTimeout(retry)
    window.clearTimeout(stale)
    source?.close()
    source = undefined
    lastFrame = 0
  }
  function restart() {
    close()
    sync()
  }
  function interrupted() {
    close()
    if (enabled() && navigator.onLine && document.visibilityState === 'visible') {
      retry = window.setTimeout(sync, Math.min(45_000, 2000 * 2 ** Math.min(failures++, 5)) + Math.random() * 600)
    }
  }
  function armWatchdog() {
    window.clearTimeout(stale)
    stale = window.setTimeout(interrupted, 40_000)
  }
  function sync() {
    if (!enabled() || document.visibilityState !== 'visible' || !navigator.onLine) {
      close()
      return
    }
    if (source || typeof EventSource === 'undefined') return
    const stream = new EventSource('/api/updates')
    source = stream
    armWatchdog()
    function received(topic?: LiveTopic) {
      if (stream !== source) return
      const needsSync = !hasFreshStream()
      lastFrame = Date.now()
      armWatchdog()
      failures = 0
      if (needsSync) {
        window.dispatchEvent(new Event(serviceRestored))
        liveTopics.forEach(announce)
      }
      else if (topic) announce(topic)
    }
    stream.addEventListener('ready', () => { if (stream === source) { lastFrame = 0; received() } })
    stream.addEventListener('heartbeat', () => received())
    for (const topic of liveTopics) stream.addEventListener(topic, () => received(topic))
    stream.onerror = () => {
      if (stream !== source) return
      interrupted()
    }
  }
  watch(enabled, sync, { flush: 'post' })
  onMounted(() => {
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', restart)
    window.addEventListener(routeChanged, restart)
    window.addEventListener('offline', close)
    window.addEventListener('pageshow', sync)
    window.addEventListener('pagehide', close)
    sync()
  })
  onUnmounted(() => {
    document.removeEventListener('visibilitychange', sync)
    window.removeEventListener('online', restart)
    window.removeEventListener(routeChanged, restart)
    window.removeEventListener('offline', close)
    window.removeEventListener('pageshow', sync)
    window.removeEventListener('pagehide', close)
    close()
  })
}

export function useLiveRefresh(topic: LiveTopic, refresh: (force?: boolean) => void | Promise<void>, seconds: number): void {
  const onChange = () => { if (document.visibilityState === 'visible' && navigator.onLine) void refresh(true) }
  onMounted(() => updates.addEventListener(topic, onChange))
  onUnmounted(() => updates.removeEventListener(topic, onChange))
  useForegroundPoll(() => refresh(false), seconds, () => !hasFreshStream())
}
