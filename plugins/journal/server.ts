import { randomUUID } from 'node:crypto'
import { calendarDay, datePattern, isCalendarDay } from '../../src/shared/protocol.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { transaction } from '../../src/server/storage.js'
import { diaryMoods, type DiaryMood, type DiaryEntry, type SharedNote } from './types.js'

const uuid = '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
const idField = { type: 'string', pattern: uuid }
const dayField = { type: 'string', pattern: datePattern }
const titleField = { type: 'string', maxLength: 120 }
const contentField = { type: 'string', maxLength: 8000 }
const limitedWrite = { rateLimit: { max: 30, timeWindow: '1 minute' } }
const bodySchema = (properties: Record<string, object>) => ({
  type: 'object', additionalProperties: false, properties, required: Object.keys(properties),
})
const noteDraft = { title: titleField, content: contentField }
const diaryDraft = {
  title: titleField, content: { type: 'string', maxLength: 8000 },
  mood: { anyOf: [{ enum: diaryMoods }, { type: 'null' }] },
}
const collectionLimit = { type: 'integer', minimum: 1, maximum: 80 }
type NoteId = { id: string }
type Day = { day: string }

function requiredText(value: string, message: string): string {
  const text = value.trim()
  if (!text) throw new HttpError(400, message)
  return text
}

function validDay(day: string, today: string): void {
  if (!isCalendarDay(day) || day < '1900-01-01' || day > today) throw new HttpError(400, '请选择今天或过去的有效日期')
}

function moodValue(value: string | null): DiaryMood | null {
  if (value === null || diaryMoods.includes(value as DiaryMood)) return value as DiaryMood | null
  throw new HttpError(400, '请选择有效的心情')
}

export default definePlugin({
  defaults: {},
  schema: { type: 'object', additionalProperties: false },
  migrations: [`
    CREATE TABLE journal_shared_notes (
      id TEXT PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES accounts(id),
      title TEXT NOT NULL, content TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX journal_note_order ON journal_shared_notes(pinned DESC, updated_at DESC, id);
    CREATE TABLE journal_private_entries (
      id TEXT PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      day TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL,
      mood TEXT CHECK (mood IN ('sunny', 'warm', 'calm', 'low', 'tired') OR mood IS NULL),
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (author_id, day)
    ) STRICT;
    CREATE INDEX journal_private_feed ON journal_private_entries(author_id, day DESC);
  `],
  mount({ routes, storage: { db }, actor, timezone, events }) {
    const changed = () => events.publish('journal.changed.v1', {})
    const notes = db.prepare(`SELECT n.id, n.title, n.content, n.author_id AS authorId, a.name AS authorName,
      n.created_at AS createdAt, n.updated_at AS updatedAt, n.pinned
      FROM journal_shared_notes n JOIN accounts a ON a.id = n.author_id
      WHERE (? = '' OR instr(lower(n.title || ' ' || n.content), lower(?)) > 0)
      ORDER BY n.pinned DESC, n.updated_at DESC, n.id LIMIT ? OFFSET ?`)
    const findNote = db.prepare(`SELECT id, title, content, author_id AS authorId, created_at AS createdAt,
      updated_at AS updatedAt, pinned FROM journal_shared_notes WHERE id = ?`)
    const noteForEdit = db.prepare(`SELECT n.id, n.title, n.content, n.author_id AS authorId, a.name AS authorName,
      n.created_at AS createdAt, n.updated_at AS updatedAt, n.pinned
      FROM journal_shared_notes n JOIN accounts a ON a.id = n.author_id WHERE n.id = ?`)
    const addNote = db.prepare('INSERT OR IGNORE INTO journal_shared_notes (id, author_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    const editNote = db.prepare('UPDATE journal_shared_notes SET title = ?, content = ?, updated_at = ? WHERE id = ? AND updated_at = ?')
    const setPinned = db.prepare('UPDATE journal_shared_notes SET pinned = ?, updated_at = ? WHERE id = ?')
    const removeNote = db.prepare('DELETE FROM journal_shared_notes WHERE id = ?')
    const latestEntries = db.prepare(`SELECT day, title, content, mood, created_at AS createdAt, updated_at AS updatedAt
      FROM journal_private_entries WHERE author_id = ? AND day <= ? ORDER BY day DESC LIMIT ?`)
    const beforeEntries = db.prepare(`SELECT day, title, content, mood, created_at AS createdAt, updated_at AS updatedAt
      FROM journal_private_entries WHERE author_id = ? AND day < ? ORDER BY day DESC LIMIT ?`)
    const entryForDay = db.prepare(`SELECT day, title, content, mood, created_at AS createdAt, updated_at AS updatedAt
      FROM journal_private_entries WHERE author_id = ? AND day = ?`)
    const addEntry = db.prepare(`INSERT INTO journal_private_entries
      (id, author_id, day, title, content, mood, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    const editEntry = db.prepare(`UPDATE journal_private_entries SET title = ?, content = ?, mood = ?, updated_at = ?
      WHERE author_id = ? AND day = ?`)
    const removeEntry = db.prepare('DELETE FROM journal_private_entries WHERE author_id = ? AND day = ?')
    const exportEntries = db.prepare(`SELECT day, title, content, mood FROM journal_private_entries
      WHERE author_id = ? ORDER BY day DESC`)

    routes.get('/notes', { schema: { querystring: {
      type: 'object', additionalProperties: false,
      properties: { q: { type: 'string', maxLength: 80 }, limit: collectionLimit, offset: { type: 'integer', minimum: 0, maximum: 10_000 } },
    } } }, async request => {
      const { q = '', limit = 30, offset = 0 } = request.query as { q?: string; limit?: number; offset?: number }
      const items = notes.all(q.trim(), q.trim(), limit + 1, offset).map(row => ({ ...row, pinned: Boolean(row.pinned) }))
      return { items: items.slice(0, limit) as SharedNote[], more: items.length > limit }
    })

    routes.get<{ Params: NoteId }>('/notes/:id', {
      schema: { params: bodySchema({ id: idField }) },
    }, async request => {
      const note = noteForEdit.get(request.params.id)
      if (!note) throw new HttpError(404, '这条共同记事已经移除')
      return { ...note, pinned: Boolean(note.pinned) } as SharedNote
    })

    routes.post<{ Body: NoteId & { title: string; content: string } }>('/notes', {
      config: limitedWrite, schema: { body: bodySchema({ id: idField, ...noteDraft }) },
    }, async (request, reply) => {
      const title = requiredText(request.body.title, '给这条共同记事写个标题吧')
      const content = requiredText(request.body.content, '写下一点想记住的内容吧')
      const now = Date.now()
      const inserted = addNote.run(request.body.id, actor(request).id, title, content, now, now)
      if (!inserted.changes) {
        const existing = findNote.get(request.body.id)
        if (existing?.authorId !== actor(request).id || existing.title !== title || existing.content !== content) {
          throw new HttpError(409, '记事编号已使用，请重新保存')
        }
      } else changed()
      return reply.code(inserted.changes ? 201 : 200).send({ id: request.body.id })
    })

    routes.put<{ Params: NoteId; Body: { title: string; content: string; updatedAt: number } }>('/notes/:id', {
      config: limitedWrite,
      schema: { params: bodySchema({ id: idField }), body: bodySchema({ ...noteDraft, updatedAt: { type: 'integer', minimum: 0 } }) },
    }, async request => {
      const existing = findNote.get(request.params.id)
      if (!existing) throw new HttpError(404, '这条共同记事已经移除')
      if (Number(existing.updatedAt) !== request.body.updatedAt) throw new HttpError(409, '这条记事刚刚更新过，请刷新后再编辑')
      const title = requiredText(request.body.title, '给这条共同记事写个标题吧')
      const content = requiredText(request.body.content, '写下一点想记住的内容吧')
      const updatedAt = Math.max(Date.now(), Number(existing.updatedAt) + 1)
      if (!editNote.run(title, content, updatedAt, request.params.id, request.body.updatedAt).changes) {
        throw new HttpError(409, '这条记事刚刚更新过，请刷新后再编辑')
      }
      changed()
      return { ok: true, updatedAt }
    })

    routes.patch<{ Params: NoteId; Body: { pinned: boolean } }>('/notes/:id/pin', {
      config: limitedWrite, schema: { params: bodySchema({ id: idField }), body: bodySchema({ pinned: { type: 'boolean' } }) },
    }, async request => {
      const existing = findNote.get(request.params.id)
      if (!existing) throw new HttpError(404, '这条共同记事已经移除')
      const updated = setPinned.run(Number(request.body.pinned), Math.max(Date.now(), Number(existing.updatedAt) + 1), request.params.id)
      if (!updated.changes) throw new HttpError(404, '这条共同记事已经移除')
      changed()
      return { ok: true }
    })

    routes.delete<{ Params: NoteId }>('/notes/:id', { config: limitedWrite, schema: { params: bodySchema({ id: idField }) } }, async request => {
      if (!removeNote.run(request.params.id).changes) throw new HttpError(404, '这条共同记事已经移除')
      changed()
      return { ok: true }
    })

    routes.get<{ Querystring: { before?: string; limit?: number } }>('/diary', {
      schema: { querystring: {
        type: 'object', additionalProperties: false, properties: { before: dayField, limit: collectionLimit },
      } },
    }, async request => {
      const userId = actor(request).id
      const today = calendarDay(new Date(), timezone)
      const limit = request.query.limit ?? 20
      if (request.query.before && (!isCalendarDay(request.query.before) || request.query.before > today)) {
        throw new HttpError(400, '请选择有效的日记日期')
      }
      const rows = request.query.before
        ? beforeEntries.all(userId, request.query.before, limit + 1)
        : latestEntries.all(userId, today, limit + 1)
      return { items: rows.slice(0, limit) as unknown as DiaryEntry[], more: rows.length > limit }
    })

    routes.get<{ Params: Day }>('/diary/:day', {
      schema: { params: bodySchema({ day: dayField }) },
    }, async request => {
      const today = calendarDay(new Date(), timezone)
      validDay(request.params.day, today)
      return { entry: entryForDay.get(actor(request).id, request.params.day) ?? null }
    })

    routes.put<{ Params: Day; Body: { title: string; content: string; mood: string | null; expectedUpdatedAt?: number | null } }>('/diary/:day', {
      config: limitedWrite,
      schema: { params: bodySchema({ day: dayField }), body: {
        ...bodySchema(diaryDraft),
        properties: { ...diaryDraft, expectedUpdatedAt: { type: ['integer', 'null'], minimum: 0 } },
      } },
    }, async (request, reply) => {
      const today = calendarDay(new Date(), timezone)
      const day = request.params.day
      validDay(day, today)
      const title = request.body.title.trim()
      const content = requiredText(request.body.content, '写下一点今天想留下的事吧')
      const mood = moodValue(request.body.mood)
      const userId = actor(request).id
      const result = transaction(db, () => {
        const current = entryForDay.get(userId, day) as unknown as DiaryEntry | undefined
        if (current && current.title === title && current.content === content && current.mood === mood) return { entry: current, created: false }
        const expected = request.body.expectedUpdatedAt
        if (expected !== undefined && expected !== (current?.updatedAt ?? null)) throw new HttpError(409, '这页日记在另一台设备上有改动，草稿已保留')
        const now = Math.max(Date.now(), (current?.updatedAt ?? 0) + 1)
        if (current) editEntry.run(title, content, mood, now, userId, day)
        else addEntry.run(randomUUID(), userId, day, title, content, mood, now, now)
        return { entry: entryForDay.get(userId, day) as unknown as DiaryEntry, created: !current }
      })
      return reply.code(result.created ? 201 : 200).send(result.entry)
    })

    routes.delete<{ Params: Day; Querystring: { version?: number } }>('/diary/:day', {
      config: limitedWrite, schema: { params: bodySchema({ day: dayField }), querystring: {
        type: 'object', additionalProperties: false,
        properties: { version: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } },
      } },
    }, async request => {
      validDay(request.params.day, calendarDay(new Date(), timezone))
      const user = actor(request).id
      transaction(db, () => {
        const latest = entryForDay.get(user, request.params.day)
        if (!latest) throw new HttpError(404, '这篇日记已经移除')
        if (request.query.version !== undefined && request.query.version !== latest.updatedAt) {
          throw new HttpError(409, '这页日记有新内容，请重新打开后再决定是否移除。')
        }
        removeEntry.run(user, request.params.day)
      })
      return { ok: true }
    })

    routes.get('/diary/export', async (request, reply) => {
      const entries = exportEntries.all(actor(request).id) as unknown as DiaryEntry[]
      const moodLabels: Record<DiaryMood, string> = { sunny: '轻松', warm: '温暖', calm: '平静', low: '有点低落', tired: '很累' }
      const markdown = ['# 我的小屋日记', '', ...entries.flatMap(entry => [
        `## ${entry.day}${entry.title ? ` · ${entry.title}` : ''}`,
        '',
        entry.mood ? `心情：${moodLabels[entry.mood]}` : '',
        entry.content,
        '',
      ])].join('\n')
      return reply.type('text/markdown; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="xiaowu-diary.md"')
        .header('Cache-Control', 'private, no-store')
        .send(markdown)
    })
  },
})
