import { calendarDay, datePattern, dayNumber, isCalendarDay } from '../../src/shared/protocol.js'
import { migrate } from '../../src/server/storage.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import type { DashboardData, Milestone } from './types.js'

type Options = { remindWithinDays: number; quotes: string[] }
type Dates = { togetherSince: string | null; nextVisit: string | null }
type Item = { title: string; day: string; yearly: boolean }
const dateOrNull = { anyOf: [{ type: 'string', pattern: datePattern }, { type: 'null' }] }
const itemBody = {
  type: 'object', additionalProperties: false, required: ['title', 'day', 'yearly'],
  properties: { title: { type: 'string', minLength: 1, maxLength: 40 }, day: { type: 'string', pattern: datePattern }, yearly: { type: 'boolean' } },
}

function nextOccurrence(day: string, today: string): string {
  const suffix = day.slice(4)
  let year = Number(today.slice(0, 4))
  const occurrence = () => {
    const candidate = `${year}${suffix}`
    return isCalendarDay(candidate) ? candidate : `${year}-02-28`
  }
  if (occurrence() < today) year++
  return occurrence()
}

function checkDate(day: string | null): void {
  if (day !== null && (!isCalendarDay(day) || day < '1900-01-01' || day > '2199-12-31')) throw new HttpError(400, '请选择有效日期')
}

export default definePlugin<Options>({
  defaults: { remindWithinDays: 14, quotes: [] },
  schema: { type: 'object', additionalProperties: false, required: ['quotes', 'remindWithinDays'], properties: {
    remindWithinDays: { type: 'integer', minimum: 0, maximum: 366 },
    quotes: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 140 } },
  } },
  migrations: [`
    CREATE TABLE dashboard_dates (id INTEGER PRIMARY KEY CHECK (id = 1), together_since TEXT, next_visit TEXT) STRICT;
    INSERT INTO dashboard_dates (id) VALUES (1);
    CREATE TABLE dashboard_milestones (id INTEGER PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, yearly INTEGER NOT NULL) STRICT;
  `],
  mount({ options, routes, storage: { db }, timezone, events, capabilities }) {
    migrate(db, 'dashboard-cover', ['ALTER TABLE dashboard_dates ADD COLUMN cover_id TEXT;'])
    const getCover = db.prepare('SELECT cover_id AS id FROM dashboard_dates WHERE id = 1')
    const setCover = db.prepare('UPDATE dashboard_dates SET cover_id = ? WHERE id = 1 AND cover_id IS NOT ?')
    const clearRemoved = db.prepare('UPDATE dashboard_dates SET cover_id = NULL WHERE id = 1 AND cover_id = ?')
    const visiblePhoto = (id: string) => capabilities.get<(id: string) => boolean>('gallery.photo-visible.v1')?.(id)
    const unsubscribe = events.subscribe<{ id: string }>('gallery.asset.removed.v1', ({ data }) => {
      if (clearRemoved.run(data.id).changes) events.publish('dashboard.changed.v1', {})
    })
    routes.addHook('onClose', async () => unsubscribe())
    const read = (): DashboardData => {
      const today = calendarDay(new Date(), timezone)
      const todayNumber = dayNumber(today)
      const dates = db.prepare('SELECT together_since AS togetherSince, next_visit AS nextVisit FROM dashboard_dates WHERE id = 1').get() as unknown as Dates
      const milestones: Milestone[] = db.prepare('SELECT * FROM dashboard_milestones').all().map(row => {
        const day = String(row.day)
        const yearly = Boolean(row.yearly)
        const nextDay = yearly ? nextOccurrence(day, today) : day
        const daysUntil = dayNumber(nextDay) - todayNumber
        return { id: Number(row.id), title: String(row.title), day, yearly, nextDay, daysUntil, remind: daysUntil >= 0 && daysUntil <= options.remindWithinDays }
      }).sort((left, right) => Number(left.daysUntil < 0) - Number(right.daysUntil < 0) || left.daysUntil - right.daysUntil)
      const { togetherSince, nextVisit } = dates
      const cover = getCover.get()?.id
      return {
        today, togetherSince, nextVisit, milestones,
        coverId: typeof cover === 'string' && visiblePhoto(cover) ? cover : null,
        daysTogether: togetherSince ? todayNumber - dayNumber(togetherSince) + 1 : null,
        visitDays: nextVisit ? dayNumber(nextVisit) - todayNumber : null,
        quote: options.quotes.length ? options.quotes[todayNumber % options.quotes.length] : null,
      }
    }
    routes.get('/', async () => read())
    routes.put<{ Body: { photoId: string | null } }>('/cover', { schema: { body: {
      type: 'object', additionalProperties: false, required: ['photoId'],
      properties: { photoId: { anyOf: [{ type: 'null' }, { type: 'string', pattern: '^[a-f0-9-]{36}$' }] } },
    } } }, async request => {
      const { photoId } = request.body
      if (photoId && !visiblePhoto(photoId)) throw new HttpError(404, '这张照片已不可用，换一张试试。')
      if (setCover.run(photoId, photoId).changes) events.publish('dashboard.changed.v1', {})
      return read()
    })
    routes.patch<{ Body: Partial<Dates> }>('/dates', { schema: { body: {
      type: 'object', additionalProperties: false, minProperties: 1,
      properties: { togetherSince: dateOrNull, nextVisit: dateOrNull },
    } } }, async request => {
      const { togetherSince, nextVisit } = request.body
      if (togetherSince !== undefined) checkDate(togetherSince)
      if (nextVisit !== undefined) checkDate(nextVisit)
      if (togetherSince && togetherSince > calendarDay(new Date(), timezone)) throw new HttpError(400, '相恋日期应是今天或更早')
      db.prepare(`UPDATE dashboard_dates SET together_since = CASE WHEN ? THEN ? ELSE together_since END,
        next_visit = CASE WHEN ? THEN ? ELSE next_visit END WHERE id = 1`)
        .run(Number(togetherSince !== undefined), togetherSince ?? null, Number(nextVisit !== undefined), nextVisit ?? null)
      events.publish('dashboard.changed.v1', {})
      return read()
    })
    routes.post<{ Body: Item }>('/milestones', { schema: { body: itemBody } }, async request => {
      const { title, day, yearly } = request.body
      checkDate(day)
      if (!title.trim()) throw new HttpError(400, '请写下纪念日名称')
      if (Number(db.prepare('SELECT count(*) AS count FROM dashboard_milestones').get()?.count) >= 100) throw new HttpError(409, '纪念日数量已达上限')
      db.prepare('INSERT INTO dashboard_milestones (title, day, yearly) VALUES (?, ?, ?)').run(title.trim(), day, Number(yearly))
      events.publish('dashboard.changed.v1', {})
      return read()
    })
    routes.put<{ Body: Item; Params: { id: string } }>('/milestones/:id', { schema: { body: itemBody } }, async request => {
      const { title, day, yearly } = request.body
      checkDate(day)
      if (!title.trim()) throw new HttpError(400, '请写下纪念日名称')
      const result = db.prepare('UPDATE dashboard_milestones SET title = ?, day = ?, yearly = ? WHERE id = ?').run(title.trim(), day, Number(yearly), request.params.id)
      if (!result.changes) throw new HttpError(404, '纪念日已移除')
      events.publish('dashboard.changed.v1', {})
      return read()
    })
    routes.delete<{ Params: { id: string } }>('/milestones/:id', async request => {
      const result = db.prepare('DELETE FROM dashboard_milestones WHERE id = ?').run(request.params.id)
      if (result.changes) events.publish('dashboard.changed.v1', {})
      return read()
    })
  },
})
