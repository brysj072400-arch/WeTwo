import type { JourneyRef, JourneyState } from '../../src/shared/journey.js'
import { calendarDay, datePattern, dayNumber } from '../../src/shared/protocol.js'
import { HttpError, type PluginContext } from '../../src/server/sdk.js'
import { migrate } from '../../src/server/storage.js'
import type { PlanReminder, PlanReply, PlanState, Wish } from './types.js'

export const planTimePattern = '^([01][0-9]|2[0-3]):[0-5][0-9]$'
type WishRow = Wish & { time: string | null; scheduleVersion: number }
type Response = { userId: number; response: PlanReply; reminder: PlanReminder | null }
type DuePlans = { day: string; keys: string[] }
const idPattern = '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
const limitedWrite = { rateLimit: { max: 30, timeWindow: '1 minute' } }
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))

export function mountPlans({ routes, storage: { db }, actor, events, timezone, capabilities }: PluginContext<object>) {
  migrate(db, 'together-plans', [`
    ALTER TABLE together_wishes ADD COLUMN plan_time TEXT;
    ALTER TABLE together_wishes ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE together_plan_responses (
      wish_id TEXT NOT NULL REFERENCES together_wishes(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES accounts(id),
      day TEXT NOT NULL,
      version INTEGER NOT NULL,
      response TEXT NOT NULL CHECK (response IN ('yes', 'change', 'pending')),
      reminder INTEGER CHECK (reminder IN (0, 30, 120, 1440)),
      PRIMARY KEY (wish_id, user_id)
    ) STRICT;
    CREATE INDEX together_plan_reminders ON together_plan_responses(user_id, day)
      WHERE reminder IS NOT NULL;
  `])
  const timezoneClock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const find = db.prepare(`SELECT id, title, note, author_id AS authorId, completed_at AS completedAt,
    day, plan_time AS time, schedule_version AS scheduleVersion FROM together_wishes WHERE id = ?`)
  const responses = db.prepare(`SELECT user_id AS userId, response, reminder
    FROM together_plan_responses WHERE wish_id = ? AND day = ? AND version = ?`)
  const storeResponse = db.prepare(`INSERT INTO together_plan_responses(wish_id, user_id, day, version, response)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(wish_id, user_id) DO UPDATE SET day = excluded.day,
    version = excluded.version, response = excluded.response,
    reminder = CASE WHEN day = excluded.day AND version = excluded.version AND excluded.response = 'yes' THEN reminder END`)
  const storeReminder = db.prepare(`UPDATE together_plan_responses SET reminder = ?
    WHERE wish_id = ? AND user_id = ? AND day = ? AND version = ? AND response = 'yes'`)
  const unread = db.prepare(`SELECT w.id, w.title, w.day, w.plan_time AS time
    FROM together_wishes w
    LEFT JOIN together_plan_responses r ON r.wish_id = w.id AND r.user_id = ? AND r.day = w.day AND r.version = w.schedule_version
    WHERE w.completed_at IS NULL AND w.day >= ? AND (r.response IS NULL OR r.response = 'pending')
      AND (w.author_id <> ? OR EXISTS (
        SELECT 1 FROM together_plan_responses confirmed
        WHERE confirmed.wish_id = w.id AND confirmed.user_id <> ? AND confirmed.day = w.day
          AND confirmed.version = w.schedule_version AND confirmed.response = 'yes'
      ))
    ORDER BY w.day, w.plan_time, w.created_at LIMIT 1`)
  const reminderEntries = db.prepare(`SELECT w.id, w.schedule_version AS version, w.day, w.plan_time AS time, mine.reminder AS lead
    FROM together_plan_responses mine JOIN together_wishes w ON w.id = mine.wish_id
    JOIN together_plan_responses peer ON peer.wish_id = w.id AND peer.user_id <> mine.user_id
      AND peer.day = w.day AND peer.version = w.schedule_version AND peer.response = 'yes'
    WHERE mine.user_id = ? AND mine.day = w.day AND mine.version = w.schedule_version AND mine.response = 'yes'
      AND mine.reminder IS NOT NULL AND w.plan_time IS NOT NULL AND w.completed_at IS NULL
      AND w.day BETWEEN ? AND ? ORDER BY w.day, w.plan_time, w.id`)
  const publish = () => events.publish('together.changed.v1', {})

  function details(wish: WishRow, user: number): Wish {
    const { scheduleVersion, ...fields } = wish
    if (!wish.day) return fields
    const entries = responses.all(wish.id, wish.day, scheduleVersion) as unknown as Response[]
    const mine = entries.find(item => item.userId === user)
    const peer = entries.find(item => item.userId !== user)
    const plan: PlanState = {
      version: scheduleVersion, mine: mine?.response ?? 'pending', partner: peer?.response ?? 'pending',
      reminder: mine?.reminder ?? null,
    }
    if (!wish.completedAt && plan.mine === 'yes' && plan.partner === 'yes' &&
        wish.day === calendarDay(new Date(), timezone) &&
        capabilities.get<(id: string) => boolean>('settings.module-visible.v1')?.('messages') !== false) {
      const journey = capabilities.get<(id: string, version: number, day: string, user: number) => JourneyState>('messages.journey.v1')
      if (journey) plan.journey = journey(wish.id, scheduleVersion, wish.day, user)
    }
    return { ...fields, plan }
  }

  function due(user: number, now = new Date()): DuePlans | null {
    if (capabilities.get<(id: string) => boolean>('settings.module-visible.v1')?.('together') === false) return null
    const day = calendarDay(now, timezone)
    const today = dayNumber(day)
    const tomorrow = new Date((today + 1) * 86_400_000).toISOString().slice(0, 10)
    const current = today * 1440 + minutes(timezoneClock.format(now))
    const keys: string[] = []
    for (const row of reminderEntries.all(user, day, tomorrow)) {
      const start = dayNumber(String(row.day)) * 1440 + minutes(String(row.time))
      const lead = Number(row.lead)
      const elapsed = current - (start - lead)
      if (elapsed >= 0 && (lead === 0 ? elapsed < 20 : elapsed < 120 && current < start)) {
        keys.push(`${row.id}:${row.version}:${lead}`)
      }
    }
    return { day, keys }
  }
  const unregister = capabilities.provide('together.plan-reminders.v1', due)
  let previous = ''
  const timer = setInterval(() => {
    const now = new Date()
    const signature = [1, 2].map(user => due(user, now)?.keys.join(',') ?? '').join('|')
    if (signature === previous) return
    previous = signature
    if (signature !== '|') publish()
  }, 30_000).unref()
  routes.addHook('onClose', async () => { clearInterval(timer); unregister() })

  const params = { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: idPattern } } }
  const version = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
  const day = { type: 'string', pattern: datePattern }
  function expected(id: string, day: string, version: number, allowPast = false) {
    const row = find.get(id) as unknown as WishRow | undefined
    if (!row) throw new HttpError(404, '这条约会已移除')
    if (row.completedAt || row.day !== day || row.scheduleVersion !== version) throw new HttpError(409, '约会安排已更新，请查看现在的时间')
    if (!allowPast && day < calendarDay(new Date(), timezone)) throw new HttpError(409, '这个约会日期已过，请先重新选时间')
    return row
  }
  const unregisterJourney = capabilities.provide('together.journey-title.v1', (ref: JourneyRef) => {
    if (capabilities.get<(id: string) => boolean>('settings.module-visible.v1')?.('together') === false) return null
    const row = find.get(ref.id) as unknown as WishRow | undefined
    if (!row || row.completedAt || row.scheduleVersion !== ref.version || row.day !== ref.day ||
        row.day !== calendarDay(new Date(), timezone)) return null
    const agreed = responses.all(ref.id, ref.day, ref.version)
    return agreed.length === 2 && agreed.every(answer => answer.response === 'yes') ? row.title : null
  })
  routes.addHook('onClose', async () => unregisterJourney())

  routes.put<{ Params: { id: string }; Body: { response: PlanReply; version: number; day: string } }>('/wishes/:id/response', {
    config: limitedWrite,
    schema: { params, body: {
      type: 'object', additionalProperties: false, required: ['response', 'version', 'day'],
      properties: { response: { enum: ['yes', 'change', 'pending'] }, version, day },
    } },
  }, async request => {
    const user = actor(request).id
    const { response, version, day } = request.body
    const row = expected(request.params.id, day, version)
    storeResponse.run(row.id, user, day, version, response)
    publish()
    return details(row, user)
  })
  routes.put<{ Params: { id: string }; Body: { reminder: PlanReminder | null; version: number; day: string } }>('/wishes/:id/reminder', {
    config: limitedWrite,
    schema: { params, body: {
      type: 'object', additionalProperties: false, required: ['reminder', 'version', 'day'],
      properties: { reminder: { enum: [null, 0, 30, 120, 1440] }, version, day },
    } },
  }, async request => {
    const user = actor(request).id
    const { reminder, version, day } = request.body
    const row = expected(request.params.id, day, version, reminder === null)
    const state = details(row, user).plan
    if (!row.time || state?.mine !== 'yes' || (reminder !== null && state.partner !== 'yes')) {
      throw new HttpError(409, '两人确认具体时间后，可以设置提醒')
    }
    storeReminder.run(reminder, row.id, user, day, version)
    return details(row, user)
  })

  return {
    details,
    find: (id: string) => find.get(id) as unknown as WishRow | undefined,
    unread: (user: number, today: string) => unread.get(user, today, user, user) as {
      id: string; title: string; day: string; time: string | null
    } | undefined,
  }
}
