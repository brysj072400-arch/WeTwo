// Connectivity on Android may remain "online" through a Wi-Fi/cellular handover
// or while only our relay is unavailable. A fresh authenticated SSE handshake
// is a second, independent signal. Neither signal is a delivery receipt.
export const routeChanged = 'xiaowu:network-changed'
export const serviceRestored = 'xiaowu:service-restored'
export const retryWindow = 24 * 60 * 60 * 1000

export function retryTime(attempt: number, limited = false): number {
  const pause = limited ? 60_000 : Math.min(120_000, 2_000 * 2 ** Math.min(6, Math.max(0, attempt - 1)))
  return Date.now() + pause + Math.floor(Math.random() * Math.min(5_000, pause / 5))
}

export function canSend() {
  return navigator.onLine && document.visibilityState === 'visible'
}

export function onRecovery(resume: () => void): () => void {
  const wake = () => { if (canSend()) resume() }
  const names = ['online', routeChanged, serviceRestored]
  for (const name of names) window.addEventListener(name, wake)
  document.addEventListener('visibilitychange', wake)
  return () => {
    for (const name of names) window.removeEventListener(name, wake)
    document.removeEventListener('visibilitychange', wake)
  }
}
