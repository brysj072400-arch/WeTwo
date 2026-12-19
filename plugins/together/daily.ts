import type { PluginContext } from '../../src/server/sdk.js'
import { calendarDay } from '../../src/shared/protocol.js'
import { HttpError } from '../../src/server/sdk.js'
import { migrate } from '../../src/server/storage.js'
import type { DailyRoutine, MealSelection } from './types.js'

const dailyMigration = `
  CREATE TABLE together_daily_checkins (
    day TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES accounts(id),
    activity TEXT NOT NULL CHECK (activity IN ('study', 'lights')),
    PRIMARY KEY (day, activity, user_id)
  ) STRICT;
  CREATE TABLE together_study_reminders (
    user_id INTEGER PRIMARY KEY REFERENCES accounts(id),
    reminder_time TEXT NOT NULL
  ) STRICT;
`

const timePattern = '^([01][0-9]|2[0-3]):[0-5][0-9]$'
const limited = { rateLimit: { max: 30, timeWindow: '1 minute' } }

export function mountDaily({ routes, storage: { db }, actor, timezone, events, capabilities }: PluginContext<object>) {
  // Track these additive tables separately so an older server can still open the same database on rollback.
  migrate(db, 'together-daily', [dailyMigration])
  migrate(db, 'together-meals', [`
    CREATE TABLE together_meals (
      user_id INTEGER PRIMARY KEY REFERENCES accounts(id), day TEXT NOT NULL, choice TEXT NOT NULL
    ) STRICT;
  `])
  const readMeals = db.prepare('SELECT user_id AS userId, choice FROM together_meals WHERE day = ? ORDER BY user_id')
  const writeMeal = db.prepare(`INSERT INTO together_meals(user_id, day, choice) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET day = excluded.day, choice = excluded.choice
    WHERE day <> excluded.day OR choice <> excluded.choice`)
  const clearMeal = db.prepare('DELETE FROM together_meals WHERE user_id = ? AND day = ?')
  function meal(user: number, day: string): MealSelection {
    const rows = readMeals.all(day)
    const mine = rows.find(row => row.userId === user)?.choice as string | undefined
    const other = rows.find(row => row.userId !== user)?.choice as string | undefined
    const partner = mine && other ? other : null
    // A date-based tie break is identical on both devices, including after a reload.
    const index = Math.abs(Math.floor(Date.parse(day + 'T00:00:00Z') / 86_400_000)) % 2
    const pick = partner ? String(rows[index].choice) : null
    return { day, mine: mine ?? null, partnerReady: Boolean(other), partner, pick }
  }
  const timeOfDay = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const activeChecks = db.prepare('SELECT activity, user_id AS userId FROM together_daily_checkins WHERE day = ?')
  const add = db.prepare('INSERT OR IGNORE INTO together_daily_checkins(day, activity, user_id) VALUES (?, ?, ?)')
  const remove = db.prepare('DELETE FROM together_daily_checkins WHERE day = ? AND activity = ? AND user_id = ?')
  const ownStudy = db.prepare("SELECT 1 FROM together_daily_checkins WHERE day = ? AND activity = 'study' AND user_id = ?")
  const setting = db.prepare('SELECT reminder_time AS time FROM together_study_reminders WHERE user_id = ?')
  const allSettings = db.prepare('SELECT user_id AS userId, reminder_time AS time FROM together_study_reminders')
  const saveSetting = db.prepare(`
    INSERT INTO together_study_reminders(user_id, reminder_time) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET reminder_time = excluded.reminder_time
  `)
  const removeSetting = db.prepare('DELETE FROM together_study_reminders WHERE user_id = ?')
  const publish = () => events.publish('together.changed.v1', {})
  const today = () => calendarDay(new Date(), timezone)
  const isVisible = () => capabilities.get<(id: string) => boolean>('settings.module-visible.v1')?.('together') ?? true

  function state(userId: number, day: string): DailyRoutine {
    const checks = activeChecks.all(day)
    const activityState = (activity: string) => ({
      mine: checks.some(check => check.activity === activity && check.userId === userId),
      partner: checks.some(check => check.activity === activity && check.userId !== userId),
    })
    return {
      day, study: activityState('study'), lights: activityState('lights'), meal: meal(userId, day),
      reminderTime: (setting.get(userId)?.time as string | undefined) ?? null,
    }
  }

  function due(userId: number, time: string, now: Date, day: string): boolean {
    const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
    const elapsed = minutes(timeOfDay.format(now)) - minutes(time)
    return elapsed >= 0 && elapsed < 120 && !ownStudy.get(day, userId)
  }

  const unregister = capabilities.provide('together.study-reminder.v1', (userId: number) => {
    if (!isVisible()) return null
    const now = new Date()
    const day = calendarDay(now, timezone)
    const time = setting.get(userId)?.time
    return typeof time === 'string' && due(userId, time, now, day) ? day : null
  })
  let lastDay = ''
  const announced = new Set<number>()
  const timer = setInterval(() => {
    if (!isVisible()) return
    const now = new Date()
    const day = calendarDay(now, timezone)
    if (day !== lastDay) {
      lastDay = day
      announced.clear()
    }
    let changed = false
    for (const { userId, time } of allSettings.all() as { userId: number; time: string }[]) {
      if (announced.has(userId) || !due(userId, time, now, day)) continue
      announced.add(userId)
      changed = true
    }
    if (changed) publish()
  }, 30_000).unref()
  routes.addHook('onClose', async () => { clearInterval(timer); unregister() })

  routes.get('/daily', async request => state(actor(request).id, today()))
  routes.put<{ Body: { day: string; choice: string | null } }>('/daily/meal', {
    config: limited,
    schema: { body: {
      type: 'object', additionalProperties: false, required: ['day', 'choice'],
      properties: {
        day: { type: 'string' },
        choice: { anyOf: [{ type: 'string', minLength: 1, maxLength: 36 }, { type: 'null' }] },
      },
    } },
  }, async request => {
    const user = actor(request).id
    const day = today()
    if (day !== request.body.day) throw new HttpError(409, '新的一天开始了，请重新选一次。')
    const choice = request.body.choice?.trim()
    if (request.body.choice !== null && !choice) throw new HttpError(400, '写下想吃的，再交给对方。')
    const result = choice ? writeMeal.run(user, day, choice) : clearMeal.run(user, day)
    if (result.changes) publish()
    return state(user, day)
  })
  routes.put<{ Params: { activity: 'study' | 'lights' }; Body: { day: string; checked: boolean } }>('/daily/:activity', {
    config: limited,
    schema: {
      params: { type: 'object', properties: { activity: { enum: ['study', 'lights'] } }, required: ['activity'] },
      body: {
        type: 'object', additionalProperties: false, required: ['day', 'checked'],
        properties: { day: { type: 'string' }, checked: { type: 'boolean' } },
      },
    },
  }, async request => {
    const userId = actor(request).id
    const day = today()
    if (request.body.day !== day) throw new HttpError(409, '新的一天开始了，已刷新今天的状态')
    const result = (request.body.checked ? add : remove).run(day, request.params.activity, userId)
    if (result.changes) publish()
    return state(userId, day)
  })
  routes.put<{ Body: { time: string | null } }>('/daily/reminder', {
    config: limited,
    schema: { body: {
      type: 'object', additionalProperties: false, required: ['time'],
      properties: { time: { anyOf: [{ type: 'string', pattern: timePattern }, { type: 'null' }] } },
    } },
  }, async request => {
    const userId = actor(request).id
    const time = request.body.time
    if (time === null) removeSetting.run(userId)
    else saveSetting.run(userId, time)
    publish()
    return state(userId, today())
  })
  return {
    overview(user: number, day: string) {
      const { lights, meal } = state(user, day)
      return { lights, mealReady: Boolean(meal?.partnerReady), mealChosen: Boolean(meal?.mine) }
    },
  }
}
