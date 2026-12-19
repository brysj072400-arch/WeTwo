import { calendarDay } from '../../src/shared/protocol.js'
import { useLiveRefresh } from '../../src/client/lib/live-updates.js'
import { timeZone } from '../../src/client/lib/session.js'
import { useForegroundPoll } from '../../src/client/lib/ui.js'

export function useTogetherRefresh(refresh: (force?: boolean) => void | Promise<void>) {
  let observedDay = calendarDay(new Date(), timeZone.value)
  useLiveRefresh('together', refresh, 30)
  useForegroundPoll(() => {
    const now = calendarDay(new Date(), timeZone.value)
    if (now === observedDay) return
    observedDay = now
    void refresh(true)
  }, 30)
}
