import type { Router } from 'vue-router'
import { nextTick } from 'vue'
import { pluginOptions, profile } from '../../src/client/lib/session.js'

// Keep private content out of navigation history and URLs.
interface Continuation { account: number; id: string; quote: string }
let opening: Continuation | undefined

export async function continueInMessages(router: Router, id: string, response: string) {
  const account = profile.value?.id
  if (!account || !response || !pluginOptions('messages') || !pluginOptions('together')) return
  const words = Array.from(response.trim().replace(/\s+/gu, ' '))
  const quote = words.slice(0, 60).join('') + (words.length > 60 ? '…' : '')
  const handoff = { account, id, quote }
  opening = handoff
  try {
    await router.push({ path: '/messages', state: { fromShare: id } })
    await nextTick()
  } finally {
    if (opening === handoff) opening = undefined
  }
}

export function takeContinuation(account: number | undefined) {
  const handoff = opening
  if (handoff && account === handoff.account && history.state?.fromShare === handoff.id &&
      pluginOptions('messages') && pluginOptions('together')) {
    opening = undefined
    return handoff
  }
}
