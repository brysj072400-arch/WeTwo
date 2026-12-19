import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { buildNightlyReview } from './nightly.js'
import { calendarDay } from '../../src/shared/protocol.js'

const idField = { type: 'string', pattern: '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' }
const textField = (maxLength: number) => ({ type: 'string', maxLength })
const bodySchema = (properties: Record<string, object>) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties),
})
const limitedWrite = { rateLimit: { max: 30, timeWindow: '1 minute' } }
type Id = { id: string }
function requiredText(value: string, error: string) {
  const text = value.trim()
  if (!text) throw new HttpError(400, error)
  return text
}

export default definePlugin({
  defaults: {},
  schema: { type: 'object', additionalProperties: false },
  migrations: [`
    CREATE TABLE together_hut_wishes (
      id TEXT PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES accounts(id),
      title TEXT NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER
    ) STRICT;
    CREATE INDEX together_hut_wish_queue ON together_hut_wishes(closed_at, created_at DESC);
    CREATE TABLE together_hut_wish_votes (
      wish_id TEXT NOT NULL REFERENCES together_hut_wishes(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL, PRIMARY KEY (wish_id, user_id)
    ) STRICT;
    CREATE INDEX together_hut_wish_vote_pair ON together_hut_wish_votes(user_id, wish_id);
    CREATE TABLE together_night_reviews (
      day TEXT PRIMARY KEY, wish_ids TEXT NOT NULL, created_at INTEGER NOT NULL
    ) STRICT;
  `],
  mount({ routes, storage: { db }, actor, dataDir, timezone, events, logger }) {
    const wishWall = db.prepare(`SELECT w.id, w.title, w.detail, w.author_id AS authorId, a.name AS authorName,
        w.created_at AS createdAt, count(v.user_id) AS voteCount,
        coalesce(max(v.user_id = ?), 0) AS voted,
        EXISTS (SELECT 1 FROM together_night_reviews r, json_each(r.wish_ids) selection WHERE selection.value = w.id) AS queued
      FROM together_hut_wishes w JOIN accounts a ON a.id = w.author_id
      LEFT JOIN together_hut_wish_votes v ON v.wish_id = w.id
      WHERE w.closed_at IS NULL GROUP BY w.id
      ORDER BY voteCount DESC, w.created_at DESC, w.id LIMIT ?`)
    const addHutWish = db.prepare('INSERT OR IGNORE INTO together_hut_wishes (id, author_id, title, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    const findHutWish = db.prepare('SELECT id, author_id AS authorId, closed_at AS closedAt FROM together_hut_wishes WHERE id = ?')
    const voteForHutWish = db.prepare('INSERT OR IGNORE INTO together_hut_wish_votes (wish_id, user_id, created_at) VALUES (?, ?, ?)')
    const removeHutVote = db.prepare('DELETE FROM together_hut_wish_votes WHERE wish_id = ? AND user_id = ?')
    const removeHutWish = db.prepare('UPDATE together_hut_wishes SET closed_at = ? WHERE id = ? AND author_id = ? AND closed_at IS NULL')
    const lastNightReview = db.prepare('SELECT day, wish_ids AS wishIds, created_at AS createdAt FROM together_night_reviews ORDER BY day DESC LIMIT 1')
    const localPath = resolve(dataDir, '../.local')
    const progressPath = resolve(localPath, 'nightly-wish-receipts.json')
    const publish = () => events.publish('wish-wall.changed.v1', {})
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

    async function readProgress() {
      let receipts: { completedWishIds?: string[]; publishedWishIds?: string[] } = {}
      try { receipts = JSON.parse((await readFile(progressPath, 'utf8')).replace(/^\uFEFF/, '')) ?? {} }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logger.warn('许愿墙进度记录暂不可用')
      }
      return {
        completed: Array.isArray(receipts.completedWishIds) ? receipts.completedWishIds : [],
        published: Array.isArray(receipts.publishedWishIds) ? receipts.publishedWishIds : [],
      }
    }

    async function lastWorkerDay(): Promise<string | null> {
      try {
        const { startedAt } = JSON.parse(await readFile(resolve(localPath, 'nightly-wish-run.json'), 'utf8'))
        if (Number.isFinite(startedAt)) return calendarDay(new Date(startedAt), timezone)
      } catch { /* A missing run is reflected in the maintenance status. */ }
      return null
    }

    const makeNightReview = async () => {
      try {
        const now = new Date()
        if (lastNightReview.get()?.day === calendarDay(now, timezone)) return
        const { completed, published } = await readProgress()
        const result = buildNightlyReview(db, timezone, now.getTime(), [...completed, ...published])
        if (result?.created) publish()
      } catch (error) { logger.error({ err: error }, '小屋愿望夜间整理失败') }
    }
    const nightWatch = setInterval(makeNightReview, 60_000).unref()
    routes.addHook('onReady', async () => makeNightReview())
    routes.addHook('onClose', async () => { clearInterval(nightWatch) })

    routes.get('/', async request => {
      const user = actor(request)
      const row = lastNightReview.get()
      const items = wishWall.all(user.id, 100)
      const [progress, workerDay] = await Promise.all([readProgress(), lastWorkerDay()])
      const completed = new Set(progress.completed)
      const published = new Set(progress.published)
      const now = new Date()
      return {
        items: items.map(({ queued, ...wish }) => ({
          ...wish, voted: Boolean(wish.voted),
          progress: published.has(String(wish.id)) ? 'published' : completed.has(String(wish.id)) ? 'verified' :
            queued && wish.voteCount === 2 ? 'queued' : undefined,
        })),
        review: row ? { ...row, wishIds: JSON.parse(String(row.wishIds)) } : null,
        workerStatus: workerDay === calendarDay(now, timezone)
          ? 'started' : clock.format(now) >= '03:30' ? 'missed' : 'scheduled',
      }
    })
    routes.post<{ Body: Id & { title: string; detail: string } }>('/', {
      config: limitedWrite,
      schema: { body: bodySchema({ id: idField, title: textField(80), detail: textField(1200) }) },
    }, async (request, reply) => {
      const title = requiredText(request.body.title, '先给这个小愿望起个名字吧')
      const detail = requiredText(request.body.detail, '再多说一点你希望它怎么变好')
      const userId = actor(request).id
      const inserted = addHutWish.run(request.body.id, userId, title, detail, Date.now())
      if (!inserted.changes) {
        const existing = findHutWish.get(request.body.id)
        if (existing?.authorId !== userId || existing?.closedAt !== null) throw new HttpError(409, '愿望编号已使用，请再试一次')
      }
      if (inserted.changes) publish()
      return reply.code(inserted.changes ? 201 : 200).send({ id: request.body.id })
    })
    routes.put<{ Params: Id; Body: { inspired: boolean } }>('/:id/vote', {
      config: limitedWrite, schema: { body: bodySchema({ inspired: { type: 'boolean' } }) },
    }, async request => {
      const entry = findHutWish.get(request.params.id)
      if (!entry || entry.closedAt !== null) throw new HttpError(404, '这条愿望已经收进回忆里')
      const userId = actor(request).id
      const changed = request.body.inspired
        ? voteForHutWish.run(request.params.id, userId, Date.now()).changes
        : removeHutVote.run(request.params.id, userId).changes
      if (changed) publish()
      return { ok: true }
    })
    routes.delete<{ Params: Id }>('/:id', { config: limitedWrite }, async request => {
      if (!removeHutWish.run(Date.now(), request.params.id, actor(request).id).changes) throw new HttpError(403, '只有愿望的提出者可以收回它')
      publish()
      return { ok: true }
    })
  },
})

