import { calendarDay } from '../../src/shared/protocol.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { migrate } from '../../src/server/storage.js'
import { careKinds, petOutfits, species, type CareKind, type PetOutfit, type PetSnapshot, type Species } from './types.js'

const text = { type: 'string', minLength: 1, maxLength: 24 }
const petSchema = {
  type: 'object', additionalProperties: false, required: ['name', 'species'],
  properties: { name: text, species: { type: 'string', enum: species } },
}
const careSchema = {
  type: 'object', additionalProperties: false, required: ['action'],
  properties: { action: { type: 'string', enum: careKinds } },
}
const outfitSchema = {
  type: 'object', additionalProperties: false, required: ['outfit'],
  properties: { outfit: { type: 'string', enum: petOutfits } },
}
const stages = [
  { points: 0, name: '初来乍到' }, { points: 6, name: '熟悉小屋' },
  { points: 18, name: '一起长大' }, { points: 40, name: '小屋家人' },
]

export default definePlugin({
  defaults: {},
  schema: { type: 'object', additionalProperties: false },
  migrations: [`
    CREATE TABLE pet_profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL, species TEXT NOT NULL CHECK (species IN ('cat', 'rabbit', 'fox')),
      adopted_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE pet_care (
      day TEXT NOT NULL, author_id INTEGER NOT NULL REFERENCES accounts(id),
      action TEXT NOT NULL CHECK (action IN ('treat', 'cuddle', 'story')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (day, author_id, action)
    ) STRICT;
    CREATE INDEX pet_care_recent ON pet_care(day DESC, created_at DESC);
  `],
  mount({ routes, storage: { db }, actor, timezone, events }) {
    // Keep additive wardrobe data readable by the preceding server build if it is restored.
    migrate(db, 'pet-outfits', [`ALTER TABLE pet_profile ADD COLUMN outfit TEXT NOT NULL DEFAULT 'plain'
      CHECK (outfit IN ('plain', 'bandana', 'bow', 'flower'));`])
    const today = () => calendarDay(new Date(), timezone)
    const profile = db.prepare('SELECT name, species, adopted_at AS adoptedAt, outfit FROM pet_profile WHERE id = 1')
    const totalPoints = db.prepare('SELECT count(*) AS points FROM pet_care')
    const todayCare = db.prepare('SELECT author_id AS authorId, action FROM pet_care WHERE day = ? ORDER BY created_at')
    const recentCare = db.prepare(`SELECT c.day, c.author_id AS authorId, a.name AS authorName, c.action, c.created_at AS createdAt
      FROM pet_care c JOIN accounts a ON a.id = c.author_id ORDER BY c.day DESC, c.created_at DESC LIMIT 8`)
    const addCare = db.prepare('INSERT OR IGNORE INTO pet_care (day, author_id, action, created_at) VALUES (?, ?, ?, ?)')
    const adopt = db.prepare('INSERT OR IGNORE INTO pet_profile (id, name, species, adopted_at, updated_at) VALUES (1, ?, ?, ?, ?)')
    const rename = db.prepare('UPDATE pet_profile SET name = ?, species = ?, updated_at = ? WHERE id = 1')
    const changeOutfit = db.prepare('UPDATE pet_profile SET outfit = ?, updated_at = ? WHERE id = 1 AND outfit <> ?')

    function read(): PetSnapshot {
      const points = Number(totalPoints.get()?.points ?? 0)
      const stage = Math.max(0, stages.findLastIndex(item => points >= item.points))
      const current = stages[stage]
      const next = stages[stage + 1]
      return {
        pet: profile.get() as unknown as PetSnapshot['pet'] ?? null,
        today: today(), growth: {
          points, stage, stageName: current.name,
          progress: next ? (points - current.points) / (next.points - current.points) : 1,
          remaining: next ? next.points - points : 0,
        },
        todayCare: todayCare.all(today()) as unknown as PetSnapshot['todayCare'],
        recentCare: recentCare.all() as unknown as PetSnapshot['recentCare'],
      }
    }

    routes.get('/', async () => read())
    routes.post<{ Body: { name: string; species: Species } }>('/adopt', { schema: { body: petSchema } }, async (request, reply) => {
      const name = request.body.name.trim()
      if (!name) throw new HttpError(400, '给小伙伴取一个名字吧')
      const inserted = adopt.run(name, request.body.species, Date.now(), Date.now())
      if (inserted.changes) events.publish('pet.changed.v1', {})
      return reply.code(inserted.changes ? 201 : 200).send(read())
    })
    routes.patch<{ Body: { name: string; species: Species } }>('/', { schema: { body: petSchema } }, async request => {
      if (!profile.get()) throw new HttpError(409, '先一起迎接你们的小伙伴吧')
      const name = request.body.name.trim()
      if (!name) throw new HttpError(400, '给小伙伴取一个名字吧')
      rename.run(name, request.body.species, Date.now())
      events.publish('pet.changed.v1', {})
      return read()
    })
    routes.put<{ Body: { outfit: PetOutfit } }>('/outfit', { schema: { body: outfitSchema } }, async request => {
      if (!profile.get()) throw new HttpError(409, '先一起迎接你们的小伙伴吧')
      const { outfit } = request.body
      if (changeOutfit.run(outfit, Date.now(), outfit).changes) events.publish('pet.changed.v1', {})
      return read()
    })
    routes.post<{ Body: { action: CareKind } }>('/care', { schema: { body: careSchema } }, async (request, reply) => {
      if (!profile.get()) throw new HttpError(409, '先一起迎接你们的小伙伴吧')
      const entry = actor(request)
      const result = addCare.run(today(), entry.id, request.body.action, Date.now())
      if (!result.changes) throw new HttpError(409, '今天已经陪小伙伴做过这件事啦，明天还可以再来')
      events.publish('pet.changed.v1', {})
      return reply.code(201).send(read())
    })
  },
})
