import { HttpError, type PluginContext } from '../../src/server/sdk.js'
import { maxDrawingLength, unpackDrawing } from './drawing.js'
import { migrate } from '../../src/server/storage.js'
import { momentKinds, type Moment, type MomentKind } from './types.js'

const migration = `
  CREATE TABLE together_moments (
    id TEXT PRIMARY KEY,
    author_id INTEGER NOT NULL REFERENCES accounts(id),
    kind TEXT NOT NULL CHECK (kind IN ('good', 'listen', 'thanks', 'memory')),
    text TEXT NOT NULL,
    photo_id TEXT,
    created_at INTEGER NOT NULL,
    response TEXT,
    responded_at INTEGER,
    seen_at INTEGER,
    withdrawn_at INTEGER,
    CHECK ((kind = 'memory') = (photo_id IS NOT NULL))
  ) STRICT;
  CREATE INDEX together_moments_timeline ON together_moments(created_at DESC, id) WHERE withdrawn_at IS NULL;
`
const id = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' }
const kind = { type: 'string', enum: momentKinds }
const text = { type: 'string', maxLength: 600 }
const drawing = { type: 'string', minLength: 6, maxLength: maxDrawingLength }
function readDrawing(value?: string) {
  if (value === undefined) return null
  if (!unpackDrawing(value).length) throw new HttpError(400, '画里的星星超出了范围，请重新画一次')
  return value
}
const limited = { rateLimit: { max: 30, timeWindow: '1 minute' } }
const params = { type: 'object', required: ['id'], properties: { id } }
const body = (properties: Record<string, object>) =>
  ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })

function requireText(value: string, message: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new HttpError(400, message)
  return trimmed
}

export function mountMoments({ routes, storage: { db }, actor, events, capabilities }: PluginContext<object>) {
  // The tables are additive. The prior server can open the database after a rollback.
  migrate(db, 'together-moments', [migration])
  // Keep this extension independently versioned. Earlier releases can still read
  // these cards as plain text and the trigger clears ink on legacy withdrawals.
  migrate(db, 'together-constellations', [`
    ALTER TABLE together_moments ADD COLUMN drawing TEXT;
    ALTER TABLE together_moments ADD COLUMN reply_drawing TEXT;
    CREATE TRIGGER together_clear_drawing AFTER UPDATE OF withdrawn_at ON together_moments
      WHEN NEW.withdrawn_at IS NOT NULL AND (NEW.drawing IS NOT NULL OR NEW.reply_drawing IS NOT NULL)
      BEGIN UPDATE together_moments SET drawing = NULL, reply_drawing = NULL WHERE id = NEW.id; END;
  `])
  const fields = `id, author_id AS authorId, kind, text, photo_id AS photoId, created_at AS createdAt,
    response, responded_at AS respondedAt, seen_at AS seenAt, drawing, reply_drawing AS replyDrawing`
  const find = db.prepare(`SELECT ${fields} FROM together_moments WHERE id = ? AND withdrawn_at IS NULL`)
  const timeline = db.prepare(`SELECT ${fields} FROM together_moments WHERE withdrawn_at IS NULL
    ORDER BY CASE WHEN author_id = ? AND responded_at IS NOT NULL AND seen_at IS NULL THEN 0
      WHEN author_id <> ? AND responded_at IS NULL THEN 1 ELSE 2 END, created_at DESC, id LIMIT ?`)
  const recentActivity = db.prepare(`SELECT ${fields} FROM together_moments WHERE withdrawn_at IS NULL
    ORDER BY COALESCE(responded_at, created_at) DESC, created_at DESC, id DESC LIMIT ?`)
  const counts = db.prepare(`SELECT count(*) FILTER (WHERE author_id <> ? AND responded_at IS NULL) AS incoming,
    count(*) FILTER (WHERE author_id = ? AND responded_at IS NOT NULL AND seen_at IS NULL) AS newReplies
    FROM together_moments WHERE withdrawn_at IS NULL`)
  const insert = db.prepare('INSERT OR IGNORE INTO together_moments (id, author_id, kind, text, photo_id, created_at, drawing) VALUES (?, ?, ?, ?, ?, ?, ?)')
  const respond = db.prepare(`UPDATE together_moments SET response = ?, responded_at = ?, reply_drawing = ?
    WHERE id = ? AND author_id <> ? AND withdrawn_at IS NULL AND responded_at IS NULL`)
  const seen = db.prepare(`UPDATE together_moments SET seen_at = ?
    WHERE id = ? AND author_id = ? AND withdrawn_at IS NULL AND responded_at IS NOT NULL AND seen_at IS NULL`)
  const withdraw = db.prepare(`UPDATE together_moments SET withdrawn_at = ?, text = ''
    WHERE id = ? AND author_id = ? AND withdrawn_at IS NULL AND responded_at IS NULL`)
  const publish = () => events.publish('together.changed.v1', {})
  const canSeePhoto = (photoId: string) => capabilities.get<(id: string) => boolean>('gallery.photo-visible.v1')?.(photoId)
  function forViewer(card: Moment, userId: number): Moment {
    const viewed = card.authorId === userId ? card : { ...card, seenAt: null }
    return viewed.photoId && !canSeePhoto(viewed.photoId) ? { ...viewed, photoId: null } : viewed
  }

  function read(cardId: string): Moment {
    const card = find.get(cardId) as unknown as Moment | undefined
    if (!card) throw new HttpError(404, '这张卡片已收回或不存在')
    return card
  }

  routes.get<{ Querystring: { limit?: number; order?: 'activity' } }>('/moments', { schema: {
    querystring: { type: 'object', additionalProperties: false, properties: {
      limit: { type: 'integer', minimum: 12, maximum: 120 },
      order: { type: 'string', enum: ['activity'] },
    } },
  } }, async request => {
    const userId = actor(request).id
    const limit = request.query.limit ?? 12
    const cards = (request.query.order === 'activity'
      ? recentActivity.all(limit + 1)
      : timeline.all(userId, userId, limit + 1)) as unknown as Moment[]
    return { items: cards.slice(0, limit).map(card => forViewer(card, userId)), more: limit < 120 && cards.length > limit }
  })
  routes.get<{ Params: { id: string } }>('/moments/:id', { schema: { params } }, async request => {
    const userId = actor(request).id
    const card = find.get(request.params.id) as unknown as Moment | undefined
    return { item: card ? forViewer(card, userId) : null }
  })
  routes.post<{ Body: { id: string; kind: MomentKind; text: string; photoId?: string; drawing?: string } }>('/moments', {
    config: limited, schema: { body: { ...body({ id, kind, text, photoId: id, drawing }), required: ['id', 'kind', 'text'] } },
  }, async (request, reply) => {
    const author = actor(request).id
    const input = request.body
    const photoId = input.photoId ?? null
    const ink = readDrawing(input.drawing)
    if (ink && photoId) throw new HttpError(400, '请分别发送照片和星光画')
    const content = photoId ? input.text.trim() : requireText(input.text, '写下一点你想告诉对方的话')
    if ((input.kind === 'memory') !== Boolean(photoId)) throw new HttpError(400, '回忆卡需要从相册选一张照片')
    const prior = find.get(input.id)
    if (prior?.authorId === author && prior.kind === input.kind && prior.text === content && prior.photoId === photoId && prior.drawing === ink) return forViewer(prior as unknown as Moment, author)
    if (photoId && !canSeePhoto(photoId)) {
      throw new HttpError(404, '这张照片已经移出相册，仍可复制你的文字另写一张卡片')
    }
    if (insert.run(input.id, author, input.kind, content, photoId, Date.now(), ink).changes) {
      publish()
      return reply.code(201).send(read(input.id))
    }
    throw new HttpError(409, '这张卡片的编号已用，请重新写一张')
  })
  routes.put<{ Params: { id: string }; Body: { text: string; drawing?: string } }>('/moments/:id/reply', {
    config: limited, schema: { params, body: { ...body({ text, drawing }), required: ['text'] } },
  }, async request => {
    const userId = actor(request).id
    const card = read(request.params.id)
    if (card.authorId === userId) throw new HttpError(403, '这张卡片留给对方回应')
    const content = requireText(request.body.text, '写下你想怎么回应')
    const ink = readDrawing(request.body.drawing)
    if (ink && !card.drawing) throw new HttpError(400, '只能在星光画上添一笔')
    if (respond.run(content, Date.now(), ink, card.id, userId).changes) {
      publish()
      return forViewer(read(card.id), userId)
    }
    if (card.response !== content || card.replyDrawing !== ink) throw new HttpError(409, '这张卡片已经有回复了')
    return forViewer(card, userId)
  })
  routes.put<{ Params: { id: string } }>('/moments/:id/seen', { config: limited, schema: { params } }, async request => {
    const userId = actor(request).id
    const card = read(request.params.id)
    if (card.authorId !== userId) throw new HttpError(403, '只有收到回复的人可以确认')
    if (seen.run(Date.now(), card.id, userId).changes) publish()
    return forViewer(read(card.id), userId)
  })
  routes.delete<{ Params: { id: string } }>('/moments/:id', { config: limited, schema: { params } }, async request => {
    const userId = actor(request).id
    const card = find.get(request.params.id)
    if (!card) return { ok: true }
    if (card.authorId !== userId) throw new HttpError(403, '只有写卡片的人可以收回它')
    if (card.respondedAt !== null) throw new HttpError(409, '对方已经回复，这张卡片会留在小屋里')
    if (withdraw.run(Date.now(), card.id, userId).changes) publish()
    return { ok: true }
  })

  return (userId: number) => {
    const row = counts.get(userId, userId)
    return { incoming: Number(row?.incoming ?? 0), newReplies: Number(row?.newReplies ?? 0) }
  }
}
