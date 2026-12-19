import { computed, ref } from 'vue'
import type { Bootstrap } from '../../shared/protocol.js'
import { inAndroidApp, sendToAndroid } from './android.js'
import { clearOfflineAccount } from './offline-cache.js'

export const session = ref<Bootstrap | null>(null)
export const profile = computed(() => session.value?.user ?? null)
export const companion = computed(() => session.value?.partner ?? null)
export const timeZone = computed(() => session.value?.app.timezone ?? 'Asia/Shanghai')
export const unread = ref(0)

export function clearProfile(): void {
  const accountId = session.value?.user?.id
  if (inAndroidApp) sendToAndroid('signed-out')
  if (session.value) session.value = { ...session.value, user: null, partner: null, csrf: null, plugins: [] }
  unread.value = 0
  if (accountId) void clearOfflineAccount(accountId)
}

export function pluginOptions<T>(id: string): T | undefined {
  return session.value?.plugins.find(item => item.id === id)?.options as T | undefined
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function requestError(path: string, status: number, payload: { error?: string } | null, context: Bootstrap | null): ApiError {
  if (status === 401 && path !== '/api/auth/login' && session.value === context) clearProfile()
  return new ApiError(status, payload?.error ?? '请求暂时失败，请稍后重试')
}

export async function api<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const context = session.value
  if (method !== 'GET' && context?.user && !context.csrf) throw new ApiError(0, '正在连接小屋，连上后就可以继续操作')
  const headers = new Headers()
  if (context?.csrf && method !== 'GET') headers.set('X-CSRF-Token', context.csrf)
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const request = new AbortController()
  const cancel = () => request.abort()
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  const timeout = window.setTimeout(cancel, 15_000)
  try {
    const response = await fetch(path, {
      method, headers, signal: request.signal, cache: 'no-store', credentials: 'same-origin',
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: string } | null
      throw requestError(path, response.status, payload, context)
    }
    return await response.json() as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (request.signal.aborted && !signal?.aborted) throw new ApiError(408, '连接小屋超时，请重试')
    if (error instanceof SyntaxError) throw new ApiError(502, '小屋返回了异常响应，请重试')
    throw new ApiError(0, '连接暂时断开，请稍后重试')
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort', cancel)
  }
}

export function isConnectionError(error: unknown): boolean {
  return error instanceof ApiError && [0, 408, 502, 503, 504].includes(error.status)
}

// Use for reads and writes whose server-side request ID makes retries safe.
export async function retryConnection<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const started = performance.now()
  const context = session.value
  try { return await run() }
  catch (error) {
    if (!isConnectionError(error) || !navigator.onLine || signal?.aborted || performance.now() - started > 2500) throw error
    await new Promise(resolve => window.setTimeout(resolve, 450))
    if (!navigator.onLine || signal?.aborted || session.value !== context) throw error
    return run()
  }
}

export function readApi<T>(path: string, signal?: AbortSignal): Promise<T> {
  return retryConnection(() => api<T>(path, 'GET', undefined, signal), signal)
}

export function uploadForm<T>(path: string, body: FormData, onProgress: (percent: number) => void, signal?: AbortSignal): Promise<T> {
  const context = session.value
  if (context?.user && !context.csrf) return Promise.reject(new ApiError(0, '正在连接小屋，连上后就可以继续操作'))
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    let idle: number | undefined
    const cancel = () => request.abort()
    function watchProgress() {
      window.clearTimeout(idle)
      idle = window.setTimeout(cancel, 35_000)
    }
    if (signal?.aborted) { reject(new DOMException('Request cancelled', 'AbortError')); return }
    signal?.addEventListener('abort', cancel, { once: true })
    request.upload.addEventListener('progress', event => {
      watchProgress()
      if (event.lengthComputable && event.total > 0) onProgress(Math.floor(event.loaded / event.total * 100))
    })
    request.upload.addEventListener('load', () => onProgress(100))
    request.open('POST', path)
    request.responseType = 'json'
    request.timeout = 300_000
    if (context?.csrf) request.setRequestHeader('X-CSRF-Token', context.csrf)
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300 && request.response !== null) resolve(request.response as T)
      else if (request.status >= 200 && request.status < 300) reject(new ApiError(502, '小屋返回了异常上传回执'))
      else reject(requestError(path, request.status, request.response as { error?: string } | null, context))
    })
    const disconnected = () => reject(new ApiError(0, '上传连接暂时断开，请重试'))
    request.addEventListener('error', disconnected)
    request.addEventListener('timeout', disconnected)
    request.addEventListener('abort', disconnected)
    const cleanup = () => {
      window.clearTimeout(idle)
      signal?.removeEventListener('abort', cancel)
    }
    request.addEventListener('loadend', cleanup, { once: true })
    watchProgress()
    try { request.send(body) } catch (issue) { cleanup(); reject(issue) }
  })
}
