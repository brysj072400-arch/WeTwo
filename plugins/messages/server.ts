import { journeySteps, type JourneyRef, type JourneyState, type JourneyUpdate } from '../../src/shared/journey.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { migrate } from '../../src/server/storage.js'
import type { Message, MessageList } from './types.js'

type Options = { pollSeconds: number; editMinutes: number; recallMinutes: number }
const text = { type: 'string', minLength: 1, maxLength: 2000 }
const clientIdField = { type: 'string', pattern: '^[a-zA-Z0-9_-]{16,64}$' }
const pageSize = 50
const selection = `id, sender_id AS senderId, body AS text, created_at AS createdAt, read_at AS readAt, edited_at AS editedAt, deleted_at AS deletedAt`
const idField = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
const detail = `m.id, m.sender_id AS senderId, m.body AS text, m.created_at AS createdAt, m.read_at AS readAt,
  m.edited_at AS editedAt, m.deleted_at AS deletedAt,
  m.journey_id AS journeyId, m.journey_day AS journeyDay, m.journey_version AS journeyVersion,
  m.journey_step AS journeyStep, m.journey_title AS journeyTitle, q.id AS quoteId, q.sender_id AS quoteSender,
  CASE WHEN q.deleted_at IS NULL THEN substr(q.body, 1, 120) END AS quoteText`
const joined = 'FROM messages_items m LEFT JOIN messages_items q ON q.id = m.reply_to'

function message(row?: Record<string, unknown>): Message | undefined {
  if (!row) return
  const { clientId, quoteId, quoteSender, quoteText, journeyId, journeyDay, journeyVersion, journeyStep, journeyTitle, ...item } = row
  return {
    ...item,
    ...(clientId ? { clientId } : {}),
    ...(journeyId && !item.deletedAt && !item.editedAt ? {
      journey: { id: journeyId, day: journeyDay, version: journeyVersion, step: journeyStep, title: journeyTitle },
    } : {}),
    ...(quoteId && !item.deletedAt ? { replyTo: { id: quoteId, senderId: quoteSender, text: quoteText } } : {}),
  } as unknown as Message
}

export default definePlugin<Options>({
  defaults: { pollSeconds: 18, editMinutes: 30, recallMinutes: 30 },
  schema: { type: 'object', additionalProperties: false, properties: {
    pollSeconds: { type: 'integer', minimum: 8, maximum: 120 },
    editMinutes: { type: 'integer', minimum: 0, maximum: 1440 },
    recallMinutes: { type: 'integer', minimum: 0, maximum: 1440 },
  } },
  migrations: [`
    CREATE TABLE messages_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL REFERENCES accounts(id),
      recipient_id INTEGER NOT NULL REFERENCES accounts(id), client_id TEXT NOT NULL, body TEXT NOT NULL,
      created_at INTEGER NOT NULL, read_at INTEGER, edited_at INTEGER, deleted_at INTEGER,
      UNIQUE(sender_id, client_id)
    ) STRICT;
    CREATE INDEX messages_unread ON messages_items(recipient_id) WHERE read_at IS NULL AND deleted_at IS NULL;
  `],
  publicOptions(options) { return { ...options } },
  mount({ routes, storage: { db }, events, actor, partner, options, capabilities }) {
    // Keep the additive column readable by builds that predate quoted replies.
    migrate(db, 'messages-replies', ['ALTER TABLE messages_items ADD COLUMN reply_to INTEGER REFERENCES messages_items(id);'])
    migrate(db, 'messages-journey', [`
      ALTER TABLE messages_items ADD COLUMN journey_id TEXT;
      ALTER TABLE messages_items ADD COLUMN journey_day TEXT;
      ALTER TABLE messages_items ADD COLUMN journey_version INTEGER;
      ALTER TABLE messages_items ADD COLUMN journey_step TEXT;
      ALTER TABLE messages_items ADD COLUMN journey_title TEXT;
      CREATE INDEX messages_journey ON messages_items(journey_id, journey_version, journey_day, sender_id, id DESC)
        WHERE journey_id IS NOT NULL;
    `])
    const latestJourney = db.prepare(`SELECT id AS messageId, journey_step AS step, created_at AS createdAt
      FROM messages_items WHERE journey_id = ? AND journey_version = ? AND journey_day = ?
      AND sender_id = ? AND deleted_at IS NULL AND edited_at IS NULL ORDER BY id DESC LIMIT 1`)
    const unregisterJourney = capabilities.provide('messages.journey.v1', (id: string, version: number, day: string, user: number): JourneyState => {
      function last(sender: number) {
        const row = latestJourney.get(id, version, day, sender)
        return row ? row as unknown as JourneyUpdate : null
      }
      return { mine: last(user), partner: last(user === 1 ? 2 : 1) }
    })
    routes.addHook('onClose', async () => unregisterJourney())
    const byId = db.prepare(`SELECT ${detail} ${joined} WHERE m.id = ?`)
    const byClientId = db.prepare(`SELECT ${detail} ${joined} WHERE m.sender_id = ? AND m.client_id = ?`)
    const unreadCount = db.prepare('SELECT count(*) AS count FROM messages_items WHERE recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL')
    const latestUnread = db.prepare('SELECT max(id) AS id FROM messages_items WHERE recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL')
    const unread = (id: number) => Number(unreadCount.get(id)?.count ?? 0)
    const unregister = capabilities.provide('messages.unread.v1', unread)
    routes.addHook('onClose', async () => unregister())
    routes.get('/unread', async request => ({ unread: unread(actor(request).id) }))
    routes.get('/notification-state/v1', async request => {
      const { id: accountId } = actor(request)
      return { accountId, latestUnreadId: latestUnread.get(accountId)?.id ?? null }
    })
    const stateWithNudges = (accountId: number) => {
      const receivedAt = capabilities.get<(id: number) => number | null>('interactions.last-received.v1')
      return { accountId, latestUnreadId: latestUnread.get(accountId)?.id ?? null, latestNudgeAt: receivedAt?.(accountId) ?? null }
    }
    routes.get('/notification-state/v2', async request => stateWithNudges(actor(request).id))
    const stateWithStudy = (accountId: number) => {
      const studyReminder = capabilities.get<(id: number) => string | null>('together.study-reminder.v1')
      return { ...stateWithNudges(accountId), studyDay: studyReminder?.(accountId) ?? null }
    }
    routes.get('/notification-state/v3', async request => stateWithStudy(actor(request).id))
    routes.get('/notification-state/v4', async request => {
      const { id } = actor(request)
      const reminders = capabilities.get<(id: number) => { day: string; keys: string[] } | null>('together.plan-reminders.v1')
      return { ...stateWithStudy(id), plans: reminders?.(id) ?? null }
    })
    routes.get('/summary', async request => {
      const items = db.prepare(`SELECT ${selection} FROM messages_items WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 3`).all()
      return { unread: unread(actor(request).id), items }
    })
    routes.get<{ Querystring: { before?: number } }>('/', { schema: { querystring: {
      type: 'object', additionalProperties: false, properties: { before: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
    } } }, async (request): Promise<MessageList> => {
      const user = actor(request)
      const before = request.query.before
      const rows = before
        ? db.prepare(`SELECT ${detail}, CASE WHEN m.sender_id = ? THEN m.client_id END AS clientId ${joined} WHERE m.id < ? ORDER BY m.id DESC LIMIT ?`).all(user.id, before, pageSize + 1)
        : db.prepare(`SELECT ${detail}, CASE WHEN m.sender_id = ? THEN m.client_id END AS clientId ${joined} ORDER BY m.id DESC LIMIT ?`).all(user.id, pageSize + 1)
      const items = rows.slice(0, pageSize).reverse().map(row => message(row)!)
      return { items, hasMore: rows.length > pageSize, unread: unread(user.id) }
    })
    const search = db.prepare(`SELECT ${detail} ${joined}
      WHERE m.deleted_at IS NULL AND m.id < ? AND instr(lower(m.body), lower(?)) > 0 ORDER BY m.id DESC LIMIT 26`)
    routes.get<{ Querystring: { q: string; before?: number } }>('/search', { schema: { querystring: {
      type: 'object', additionalProperties: false, required: ['q'],
      properties: { q: { type: 'string', minLength: 1, maxLength: 80 }, before: idField },
    } } }, async request => {
      const q = request.query.q.trim()
      const rows = q ? search.all(request.query.before ?? Number.MAX_SAFE_INTEGER, q) : []
      return { items: rows.slice(0, 25).map(row => message(row)!), hasMore: rows.length > 25 }
    })
    routes.get<{ Params: { clientId: string } }>('/receipts/:clientId', { schema: { params: {
      type: 'object', required: ['clientId'], properties: { clientId: clientIdField },
    } } }, async request => ({ item: message(byClientId.get(actor(request).id, request.params.clientId)) ?? null }))
    routes.post<{ Body: { text: string; clientId: string; replyTo?: number; journey?: JourneyRef } }>('/', { schema: { body: {
      type: 'object', additionalProperties: false, required: ['text', 'clientId'], properties: {
        text, clientId: clientIdField, replyTo: idField,
        journey: {
          type: 'object', additionalProperties: false, required: ['id', 'day', 'version', 'step'],
          properties: {
            id: { type: 'string', pattern: '^[a-f0-9-]{36}$' },
            day: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
            version: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
            step: { type: 'string', enum: Object.keys(journeySteps) },
          },
        },
      },
    } }, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
      const sender = actor(request)
      const recipient = partner(request)
      const body = request.body.text.trim()
      if (!body) throw new HttpError(400, '写下一句话再发送')
      const previous = message(byClientId.get(sender.id, request.body.clientId))
      if (previous) return reply.code(200).send(previous)
      const replyTo = request.body.replyTo ?? null
      if (replyTo && !byId.get(replyTo)) throw new HttpError(404, '原留言已经找不到了')
      const journey = request.body.journey
      let journeyTitle: string | null = null
      if (journey) {
        if (body !== journeySteps[journey.step].text) throw new HttpError(400, '请重新选择报平安的内容')
        const resolveTitle = capabilities.get<(ref: JourneyRef) => string | null>('together.journey-title.v1')
        journeyTitle = resolveTitle?.(journey) ?? null
        if (!journeyTitle) throw new HttpError(409, '约会已变动或结束，这条报平安没有发出。')
      }
      const result = db.prepare(`
        INSERT INTO messages_items (sender_id, recipient_id, client_id, body, created_at, reply_to,
          journey_id, journey_day, journey_version, journey_step, journey_title)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sender_id, client_id) DO NOTHING
      `).run(sender.id, recipient.id, request.body.clientId, body, Date.now(), replyTo,
        journey?.id ?? null, journey?.day ?? null, journey?.version ?? null, journey?.step ?? null, journeyTitle)
      if (result.changes && journey) events.publish('together.changed.v1', {})
      const item = message(byClientId.get(sender.id, request.body.clientId))
      if (result.changes) events.publish('messages.message.created.v1', { id: item?.id, senderId: sender.id, recipientId: recipient.id })
      return reply.code(result.changes ? 201 : 200).send(item)
    })
    routes.put<{ Params: { id: string }; Body: { text: string } }>('/:id', { schema: { body: {
      type: 'object', additionalProperties: false, required: ['text'], properties: { text },
    } } }, async request => {
      const user = actor(request)
      const now = Date.now()
      const body = request.body.text.trim()
      if (!body) throw new HttpError(400, '留言内容不能为空')
      if (options.editMinutes === 0) throw new HttpError(403, '编辑功能当前已关闭')
      const previous = byId.get(request.params.id)
      const updated = db.prepare(`UPDATE messages_items SET body = ?, edited_at = ?,
        journey_id = NULL, journey_day = NULL, journey_version = NULL, journey_step = NULL, journey_title = NULL WHERE id = ? AND sender_id = ? AND deleted_at IS NULL AND created_at >= ?`)
        .run(body, now, request.params.id, user.id, now - options.editMinutes * 60_000)
      if (!updated.changes) throw new HttpError(403, '这条留言已超过编辑时间或不属于当前账号')
      if (previous?.journeyId) events.publish('together.changed.v1', {})
      events.publish('messages.message.updated.v1', { id: Number(request.params.id) })
      return message(byId.get(request.params.id))
    })
    routes.delete<{ Params: { id: string } }>('/:id', async request => {
      const user = actor(request)
      const now = Date.now()
      if (options.recallMinutes === 0) throw new HttpError(403, '撤回功能当前已关闭')
      const previous = byId.get(request.params.id)
      const result = db.prepare(`UPDATE messages_items SET body = '', deleted_at = ?,
        journey_id = NULL, journey_day = NULL, journey_version = NULL, journey_step = NULL, journey_title = NULL WHERE id = ? AND sender_id = ? AND deleted_at IS NULL AND created_at >= ?`)
        .run(now, request.params.id, user.id, now - options.recallMinutes * 60_000)
      if (!result.changes) throw new HttpError(403, '这条留言已超过撤回时间或不属于当前账号')
      if (previous?.journeyId) events.publish('together.changed.v1', {})
      events.publish('messages.message.recalled.v1', { id: Number(request.params.id) })
      return message(byId.get(request.params.id))
    })
    routes.post<{ Body: { ids: number[] } }>('/read', { schema: { body: {
      type: 'object', additionalProperties: false, required: ['ids'], properties: {
        ids: { type: 'array', minItems: 1, maxItems: pageSize, items: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
      },
    } } }, async request => {
      const user = actor(request)
      const placeholders = request.body.ids.map(() => '?').join(', ')
      const readAt = Date.now()
      const result = db.prepare(`UPDATE messages_items SET read_at = ? WHERE recipient_id = ? AND read_at IS NULL AND deleted_at IS NULL AND id IN (${placeholders})`).run(readAt, user.id, ...request.body.ids)
      if (result.changes) events.publish('messages.message.read.v1', { recipientId: user.id })
      return { readAt, unread: unread(user.id) }
    })
  },
})
