import { api, ApiError, isConnectionError, profile } from './session.js'

// Only for idempotent sends. A relay can lose the receipt route while the
// write endpoint still works. A failed read must not strand the whole queue.
export async function receiptBeforeRetry<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const check = new AbortController()
  const abort = () => check.abort()
  const timeout = window.setTimeout(abort, 2_500)
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  try {
    return (await api<{ item: T | null }>(path, 'GET', undefined, check.signal)).item
  } catch (issue) {
    if (!signal.aborted && issue instanceof ApiError && (isConnectionError(issue) || issue.status >= 500)) return null
    throw issue
  } finally {
    window.clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

// The same client ID is used for the write and its read-only confirmation.
export function withWriteReceipt<T>(
  path: string,
  write: (signal: AbortSignal, confirm: () => void) => Promise<T>,
  signal: AbortSignal,
  matches: (item: T) => boolean = () => true,
  confirmationMs = 22_000,
): Promise<T> {
  const account = profile.value?.id
  const request = new AbortController()
  return new Promise((resolve, reject) => {
    let settled = false
    let lostResponse = false
    let poll: number | undefined
    let deadline: number | undefined
    const unconfirmed = () => new ApiError(408, '暂未收到小屋确认')
    function cleanup() {
      settled = true
      window.clearTimeout(poll)
      window.clearTimeout(deadline)
      signal.removeEventListener('abort', cancelled)
      request.abort()
    }
    function succeed(item: T) {
      if (settled) return
      if (profile.value?.id !== account) { cancelled(); return }
      cleanup()
      resolve(item)
    }
    function fail(issue: unknown) {
      if (settled) return
      cleanup()
      reject(issue)
    }
    function cancelled() { fail(new DOMException('Request cancelled', 'AbortError')) }
    async function check() {
      if (settled) return
      if (profile.value?.id !== account) { cancelled(); return }
      try {
        const { item } = await api<{ item: T | null }>(path, 'GET', undefined, request.signal)
        if (item != null && matches(item)) { succeed(item); return }
      } catch (issue) {
        if (settled) return
        if (issue instanceof ApiError && issue.status === 401) { fail(issue); return }
      }
      if (!settled && !lostResponse) poll = window.setTimeout(check, deadline === undefined ? 4000 : 1800)
    }
    function confirm() {
      if (settled || deadline !== undefined) return
      deadline = window.setTimeout(() => fail(unconfirmed()), confirmationMs)
    }
    if (signal.aborted) { cancelled(); return }
    signal.addEventListener('abort', cancelled, { once: true })
    // Some mobile WebViews omit upload progress events even after the server has saved the file.
    poll = window.setTimeout(check, 1600)
    Promise.resolve().then(() => write(request.signal, confirm)).then(succeed, issue => {
      if (settled) return
      if (!isConnectionError(issue) && !(issue instanceof ApiError && issue.status >= 500)) { fail(issue); return }
      // Do not submit twice on a socket reset. First resolve the original ID,
      // then let the durable queue handle backoff if this check is inconclusive.
      lostResponse = true
      window.clearTimeout(poll)
      confirm()
      void receiptBeforeRetry<T>(path, request.signal).then(item => {
        if (item != null && matches(item)) succeed(item)
        else fail(issue)
      }, fail)
    })
  })
}
