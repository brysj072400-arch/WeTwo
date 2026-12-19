const draftKey = (account: number, name: string) => 'xiaowu:draft:' + account + ':' + name

export function readDraft<T>(account: number | undefined, name: string): T | undefined {
  if (!account) return
  try { return JSON.parse(localStorage.getItem(draftKey(account, name)) ?? 'null') ?? undefined }
  catch { return undefined }
}

export function writeDraft(account: number | undefined, name: string, value?: unknown): boolean {
  if (!account) return false
  const key = draftKey(account, name)
  try {
    if (value === undefined) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch { return false }
}

export function diaryDraftDays(account: number | undefined): string[] {
  if (!account) return []
  const prefix = draftKey(account, 'diary:')
  const days: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      const day = key.slice(prefix.length)
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) days.push(day)
    }
  } catch { return [] }
  return days.sort().reverse()
}
