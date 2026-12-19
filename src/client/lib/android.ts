import type { AndroidRelease } from '../../shared/protocol.js'

export function sendToAndroid(command: 'notifications' | 'signed-in' | 'signed-out' | 'export-diary'): boolean {
  const native = (window as Window & { XiaowuNative?: { postMessage(value: string): void } }).XiaowuNative
  if (typeof native?.postMessage === 'function') {
    native.postMessage(command)
    return true
  }
  if (!inAndroidApp) return false
  window.location.href = 'xiaowu://native/' + command
  return true
}

const appVersion = /\bXiaowuAndroid\/(\d+(?:\.\d+){0,3})(?=\s|$)/.exec(navigator.userAgent)?.[1]
const reportedCode = /\bXiaowuAndroidCode\/(\d+)(?=\s|$)/.exec(navigator.userAgent)?.[1]
const shippedCodes: Record<string, number> = { '1': 1, '1.0.0': 1, '1.0.1': 2, '1.0.2': 3, '1.0.3': 4 }
export const inAndroidApp = Boolean(appVersion)
export const onAndroid = inAndroidApp || /Android/i.test(navigator.userAgent)
export const installedAndroidName = appVersion === '1' ? '1.0.0' : appVersion
export const installedAndroidCode = appVersion ? (reportedCode ? Number(reportedCode) : shippedCodes[appVersion] ?? 0) : 0

// Browser user agents can omit the real Android version.
export const androidSdk = Number(/\bXiaowuAndroidSdk\/(\d+)(?=\s|$)/.exec(navigator.userAgent)?.[1] ?? 0)
export type AndroidUpdateStatus = 'idle' | 'checking' | 'ready' | 'error'

export function canInstallAndroidRelease(release: AndroidRelease): boolean {
  return !androidSdk || androidSdk >= release.minSdk
}

export function isAndroidUpdate(release: AndroidRelease | null): boolean {
  return Boolean(release && installedAndroidCode > 0 && release.versionCode > installedAndroidCode && canInstallAndroidRelease(release))
}

// Cosmetic signals are optional. Never navigate a legacy WebView to deliver one.
export function notifyShell(command:'chrome-night'|'chrome-light'|'chrome-day'|'tab-tick') {
  if (installedAndroidCode < 12) return
  const shell = (window as Window & { XiaowuNative?: {postMessage(value:string):void} }).XiaowuNative
  try { shell?.postMessage(command) } catch { /* the activity can already be closing */ }
}
