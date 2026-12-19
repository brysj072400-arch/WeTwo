import { calendarDay, datePattern, dayNumber, isCalendarDay } from '../../src/shared/protocol.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { migrate } from '../../src/server/storage.js'
import { questions } from './questions.js'
import { mountDaily } from './daily.js'
import { mountMoments } from './moments.js'
import { mountPlans, planTimePattern } from './plans.js'
import { maxSectionSize, sectionSize, type Answer, type Collection, type Letter, type LetterDraft, type OpenLetter, type TogetherData, type TogetherSummary, type Wish, type WishDraft } from './types.js'

const uuid = '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
const idField = { type: 'string', pattern: uuid }
const dayField = { type: 'string', pattern: datePattern }
const limits = { type: 'integer', minimum: sectionSize, maximum: maxSectionSize }
const changed = 'together.changed.v1'
const letterColumns = 'id, title, author_id AS authorId, open_day AS openDay, opened_at AS openedAt'
const wishColumns = 'id, title, note, day, author_id AS authorId, completed_at AS completedAt, plan_time AS time, schedule_version AS scheduleVersion'
const textField = (maxLength: number) => ({ type: 'string', maxLength })
const bodySchema = (properties: Record<string, object>) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties),
})
const letterFields = { title: textField(60), text: textField(3000), openDay: dayField }
const wishFields = { title: textField(60), note: textField(500), day: { anyOf: [dayField, { type: 'null' }] } }
const wishBody = (extra: Record<string, object> = {}) => ({
  ...bodySchema({ ...extra, ...wishFields }),
  properties: { ...extra, ...wishFields, time: { anyOf: [{ type: 'string', pattern: planTimePattern }, { type: 'null' }] } },
})
const limitedWrite = { rateLimit: { max: 30, timeWindow: '1 minute' } }

type Id = { id: string }
type Limits = { history?: number; letters?: number; wishes?: number }

function requiredText(value: string, error: string) {
  const text = value.trim()
  if (!text) throw new HttpError(400, error)
  return text
}

function collection<T>(rows: unknown[], take: number): Collection<T> {
  return { items: rows.slice(0, take) as T[], more: rows.length > take && take < maxSectionSize }
}

export default definePlugin({
  defaults: {},
  schema: { type: 'object', additionalProperties: false },
  migrations: [`
    CREATE TABLE together_answers (
      day TEXT NOT NULL, author_id INTEGER NOT NULL REFERENCES accounts(id),
      prompt TEXT NOT NULL, answer TEXT NOT NULL,
      PRIMARY KEY (day, author_id)
    ) STRICT;
    CREATE INDEX together_answer_history ON together_answers(author_id, day DESC);
    CREATE TABLE together_letters (
      id TEXT PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES accounts(id),
      title TEXT NOT NULL, text TEXT NOT NULL, open_day TEXT NOT NULL,
      created_at INTEGER NOT NULL, opened_at INTEGER
    ) STRICT;
    CREATE INDEX together_letter_status ON together_letters(opened_at, open_day, author_id);
    CREATE TABLE together_wishes (
      id TEXT PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES accounts(id),
      title TEXT NOT NULL, note TEXT NOT NULL, day TEXT,
      created_at INTEGER NOT NULL, completed_at INTEGER
    ) STRICT;
    CREATE INDEX together_wish_status ON together_wishes(completed_at, day);
  `],
  mount(context) {
    const { routes, storage: { db }, actor, timezone, events } = context
    const daily = mountDaily(context)
    const momentCounts = mountMoments(context)
    const plans = mountPlans(context)
    migrate(db, 'together-answer-replies', [`
      CREATE TABLE together_answer_replies (
        day TEXT NOT NULL, author_id INTEGER NOT NULL, reply TEXT NOT NULL,
        PRIMARY KEY (day, author_id),
        FOREIGN KEY (day, author_id) REFERENCES together_answers(day, author_id) ON DELETE CASCADE
      ) STRICT;
    `])
    const answerFor = db.prepare('SELECT answer FROM together_answers WHERE day = ? AND author_id = ?')
    const promptFor = db.prepare('SELECT prompt FROM together_answers WHERE day = ? LIMIT 1')
    const otherAnswered = db.prepare('SELECT 1 FROM together_answers WHERE day = ? AND author_id <> ?')
    const otherText = db.prepare('SELECT answer FROM together_answers WHERE day = ? AND author_id <> ?')
    const saveAnswer = db.prepare('INSERT OR IGNORE INTO together_answers (day, author_id, prompt, answer) VALUES (?, ?, ?, ?)')
    const answerReplies = db.prepare('SELECT author_id AS authorId, reply FROM together_answer_replies WHERE day = ?')
    const saveReply = db.prepare(`INSERT INTO together_answer_replies (day, author_id, reply) VALUES (?, ?, ?)
      ON CONFLICT (day, author_id) DO UPDATE SET reply = excluded.reply WHERE reply <> excluded.reply`)
    const historyFor = db.prepare(`SELECT mine.day, mine.prompt, mine.answer AS ownAnswer, theirs.answer AS partnerAnswer,
      mineReply.reply AS ownReply, theirReply.reply AS partnerReply,
      CASE WHEN theirs.author_id IS NULL THEN 0 ELSE 1 END AS partnerAnswered
      FROM together_answers mine LEFT JOIN together_answers theirs ON theirs.day = mine.day AND theirs.author_id <> mine.author_id
      LEFT JOIN together_answer_replies mineReply ON mineReply.day = mine.day AND mineReply.author_id = mine.author_id
      LEFT JOIN together_answer_replies theirReply ON theirReply.day = theirs.day AND theirReply.author_id = theirs.author_id
      WHERE mine.author_id = ? AND mine.day < ? ORDER BY mine.day DESC LIMIT ?`)
    const readyCount = db.prepare('SELECT count(*) AS count FROM together_letters WHERE opened_at IS NULL AND open_day <= ? AND author_id <> ?')
    const openWishes = db.prepare('SELECT count(*) AS count FROM together_wishes WHERE completed_at IS NULL')
    const nextPlan = db.prepare(`SELECT ${wishColumns} FROM together_wishes WHERE completed_at IS NULL AND day >= ?
      ORDER BY day, CASE WHEN day = ? AND (
        SELECT count(*) FROM together_plan_responses r
        WHERE r.wish_id = together_wishes.id AND r.day = together_wishes.day
          AND r.version = together_wishes.schedule_version AND r.response = 'yes'
      ) = 2 THEN 0 ELSE 1 END, (plan_time IS NULL), plan_time, created_at, id LIMIT 1`)
    const listLetters = db.prepare(`SELECT ${letterColumns} FROM together_letters
      ORDER BY CASE WHEN opened_at IS NULL AND author_id <> ? AND open_day <= ? THEN 0
                    WHEN opened_at IS NULL AND author_id <> ? THEN 1
                    WHEN opened_at IS NULL THEN 2 ELSE 3 END,
        CASE WHEN opened_at IS NULL THEN open_day END ASC, created_at DESC, id LIMIT ?`)
    const letterInfo = db.prepare(`SELECT ${letterColumns} FROM together_letters WHERE id = ?`)
    const letterFull = db.prepare(`SELECT ${letterColumns}, text FROM together_letters WHERE id = ?`)
    const sealLetter = db.prepare('INSERT OR IGNORE INTO together_letters (id, author_id, title, text, open_day, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    const unsealLetter = db.prepare('UPDATE together_letters SET opened_at = ? WHERE id = ? AND author_id <> ? AND open_day <= ? AND opened_at IS NULL')
    const withdrawLetter = db.prepare('DELETE FROM together_letters WHERE id = ? AND author_id = ? AND opened_at IS NULL')
    const listWishes = db.prepare(`SELECT ${wishColumns} FROM together_wishes ORDER BY (completed_at IS NOT NULL),
      CASE WHEN completed_at IS NULL THEN (day IS NULL) END, CASE WHEN completed_at IS NULL THEN day END,
      CASE WHEN completed_at IS NULL THEN (plan_time IS NULL) END, CASE WHEN completed_at IS NULL THEN plan_time END,
      completed_at DESC, created_at DESC, id LIMIT ?`)
    const addWish = db.prepare('INSERT OR IGNORE INTO together_wishes (id, author_id, title, note, day, created_at, plan_time) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const editWish = db.prepare(`UPDATE together_wishes SET title = ?, note = ?,
      schedule_version = schedule_version + (day IS NOT ? OR plan_time IS NOT ?), day = ?, plan_time = ? WHERE id = ?`)
    const changeWishStatus = db.prepare('UPDATE together_wishes SET completed_at = ? WHERE id = ? AND (completed_at IS NOT NULL) <> ?')
    const removeWish = db.prepare('DELETE FROM together_wishes WHERE id = ? AND author_id = ?')
    const today = () => calendarDay(new Date(), timezone)
    const publish = () => events.publish(changed, {})

    function question(day: string, userId: number): Answer {
      const ownAnswer = answerFor.get(day, userId)?.answer as string | undefined
      const prompt = promptFor.get(day)?.prompt as string | undefined
      const index = (dayNumber(day) % questions.length + questions.length) % questions.length
      const partnerAnswer = ownAnswer ? (otherText.get(day, userId)?.answer as string | undefined) ?? null : null
      const replies = partnerAnswer ? answerReplies.all(day) : []
      return {
        day, prompt: prompt ?? questions[index], ownAnswer: ownAnswer ?? null,
        partnerAnswer, partnerAnswered: Boolean(partnerAnswer || otherAnswered.get(day, userId)),
        ownReply: (replies.find(item => item.authorId === userId)?.reply as string | undefined) ?? null,
        partnerReply: (replies.find(item => item.authorId !== userId)?.reply as string | undefined) ?? null,
      }
    }
    function summary(userId: number, day: string): TogetherSummary {
      const row = nextPlan.get(day, day) as unknown as ReturnType<typeof plans.find>
      const next = row ? plans.details(row, userId) : undefined
      return {
        today: day, ...daily.overview(userId, day), question: question(day, userId), readyLetters: Number(readyCount.get(day, userId)?.count),
        wishCount: Number(openWishes.get()?.count), moments: momentCounts(userId),
        nextPlan: next?.day ? {
          id: next.id, title: next.title, day: next.day, time: next.time,
          confirmed: next.plan?.mine === 'yes' && next.plan.partner === 'yes',
          ...(next.plan?.journey ? { version: next.plan.version, journey: next.plan.journey } : {}),
        } : null,
        planToAnswer: plans.unread(userId, day) ?? null,
      }
    }
    function findLetter(id: string): Letter {
      const row = letterInfo.get(id) as unknown as Letter | undefined
      if (!row) throw new HttpError(404, '这封信已移除')
      return row
    }
    function checkedWish(input: WishDraft): WishDraft {
      if (input.day && (!isCalendarDay(input.day) || input.day < '1900-01-01' || input.day > '2199-12-31')) throw new HttpError(400, '请选择有效的约会日期')
      return { title: requiredText(input.title, '给愿望起个名字吧'), note: input.note.trim(), day: input.day, time: input.time }
    }

    routes.get('/summary', async request => summary(actor(request).id, today()))
    routes.get<{ Querystring: Limits }>('/', { schema: { querystring: {
      type: 'object', additionalProperties: false, properties: { history: limits, letters: limits, wishes: limits },
    } } }, async (request): Promise<TogetherData> => {
      const userId = actor(request).id
      const day = today()
      const { history = sectionSize, letters = sectionSize, wishes = sectionSize } = request.query
      const past = historyFor.all(userId, day, history + 1).map(row => ({ ...row, partnerAnswered: Boolean(row.partnerAnswered) }))
      const scheduled = collection<NonNullable<ReturnType<typeof plans.find>>>(listWishes.all(wishes + 1), wishes)
      return {
        ...summary(userId, day), history: collection<Answer>(past, history),
        letters: collection<Letter>(listLetters.all(userId, day, userId, letters + 1), letters),
        wishes: { ...scheduled, items: scheduled.items.map(row => plans.details(row, userId)) },
      }
    })

    routes.put<{ Params: { day: string }; Body: { answer: string } }>('/answer/:day', {
      config: limitedWrite, schema: { body: bodySchema({ answer: textField(600) }) },
    }, async request => {
      const userId = actor(request).id
      const day = today()
      if (request.params.day !== day) throw new HttpError(409, '今天的题目已更新，请先查看新题目')
      const answer = requiredText(request.body.answer, '写下一点你的想法吧')
      const current = question(day, userId)
      const saved = saveAnswer.run(day, userId, current.prompt, answer)
      const result = question(day, userId)
      if (saved.changes) publish()
      else if (result.ownAnswer !== answer) throw new HttpError(409, '今天的回答已经收好了')
      return result
    })
    routes.put<{ Params: { day: string }; Body: { reply: string } }>('/answer/:day/reply', {
      config: limitedWrite,
      schema: { body: bodySchema({ reply: textField(400) }) },
    }, async request => {
      const userId = actor(request).id
      const day = today()
      if (request.params.day !== day) throw new HttpError(409, '今天换题了，可以在历史里查看之前的回答')
      if (!question(day, userId).partnerAnswer) throw new HttpError(409, '双方答完后就能回应')
      const reply = requiredText(request.body.reply, '写下你想回应的一句话')
      if (saveReply.run(day, userId, reply).changes) publish()
      return question(day, userId)
    })
    routes.post<{ Body: LetterDraft & Id }>('/letters', { config: limitedWrite, schema: { body: bodySchema({ id: idField, ...letterFields }) } }, async (request, reply) => {
      const userId = actor(request).id
      const { id, openDay } = request.body
      const title = requiredText(request.body.title, '给信封写个标题吧')
      const text = requiredText(request.body.text, '信里还空着，写几句话吧')
      const existing = letterFull.get(id) as unknown as OpenLetter | undefined
      if (existing) {
        if (existing.authorId !== userId || existing.title !== title || existing.text !== text || existing.openDay !== openDay) throw new HttpError(409, '信封编号已用，请重新写一封')
        return reply.code(200).send(findLetter(id))
      }
      if (!isCalendarDay(openDay) || openDay < today() || openDay > '2199-12-31') throw new HttpError(400, '拆封日请选择今天或将来')
      if (!sealLetter.run(id, userId, title, text, openDay, Date.now()).changes) throw new HttpError(409, '这封信已经保存，请刷新信箱')
      publish()
      return reply.code(201).send(findLetter(id))
    })
    routes.get<{ Params: Id }>('/letters/:id', async request => {
      const userId = actor(request).id
      const letter = findLetter(request.params.id)
      if (letter.authorId !== userId && letter.openedAt === null) throw new HttpError(403, '信还在信封里')
      return letterFull.get(letter.id)
    })
    routes.post<{ Params: Id }>('/letters/:id/open', { config: limitedWrite }, async request => {
      const userId = actor(request).id
      const letter = findLetter(request.params.id)
      const day = today()
      if (letter.authorId === userId) throw new HttpError(403, '这封信留给对方拆开')
      if (letter.openDay > day) throw new HttpError(409, '还没到约定的拆封日')
      if (unsealLetter.run(Date.now(), letter.id, userId, day).changes) publish()
      const opened = letterFull.get(letter.id) as unknown as OpenLetter | undefined
      if (!opened?.openedAt) throw new HttpError(404, '这封信已移除')
      return opened
    })
    routes.delete<{ Params: Id }>('/letters/:id', { config: limitedWrite }, async request => {
      if (!withdrawLetter.run(request.params.id, actor(request).id).changes) throw new HttpError(409, '只有写信人可以撤回还没拆开的信')
      publish()
      return { ok: true }
    })
    routes.post<{ Body: WishDraft & Id }>('/wishes', { config: limitedWrite, schema: { body: wishBody({ id: idField }) } }, async (request, reply) => {
      const userId = actor(request).id
      const { id } = request.body
      const wish = checkedWish(request.body)
      const added = addWish.run(id, userId, wish.title, wish.note, wish.day, Date.now(), wish.day ? wish.time ?? null : null)
      const saved = plans.details(plans.find(id)!, userId)
      if (!added.changes && saved.authorId !== userId) throw new HttpError(409, '愿望编号已用，请重新添加')
      if (added.changes) publish()
      return reply.code(added.changes ? 201 : 200).send(saved)
    })
    routes.get<{ Params: Id }>('/wishes/:id', async request => {
      const wish = plans.find(request.params.id)
      if (!wish) throw new HttpError(404, '这条约会已移除')
      return plans.details(wish, actor(request).id)
    })
    routes.put<{ Params: Id; Body: WishDraft }>('/wishes/:id', { config: limitedWrite, schema: { body: wishBody() } }, async request => {
      const wish = checkedWish(request.body)
      const saved = plans.find(request.params.id)
      if (!saved) throw new HttpError(404, '这条愿望已移除')
      const time = wish.day ? wish.time === undefined ? saved.time : wish.time : null
      editWish.run(wish.title, wish.note, wish.day, time, wish.day, time, saved.id)
      publish()
      return plans.details(plans.find(saved.id)!, actor(request).id)
    })
    routes.patch<{ Params: Id; Body: { done: boolean } }>('/wishes/:id', {
      config: limitedWrite, schema: { body: bodySchema({ done: { type: 'boolean' } }) },
    }, async request => {
      const { done } = request.body
      const { id } = request.params
      const result = changeWishStatus.run(done ? Date.now() : null, id, Number(done))
      const wish = plans.find(id)
      if (!wish) throw new HttpError(404, '这条愿望已移除')
      if (result.changes) publish()
      return plans.details(wish, actor(request).id)
    })
    routes.delete<{ Params: Id }>('/wishes/:id', { config: limitedWrite }, async request => {
      if (!removeWish.run(request.params.id, actor(request).id).changes) throw new HttpError(403, '只有添加人可以移除愿望')
      publish()
      return { ok: true }
    })
  },
})
