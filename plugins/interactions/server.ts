import { definePlugin, HttpError } from '../../src/server/sdk.js'
import type { NudgeData } from './types.js'

type Options = { allowNudge: boolean; allowHearts: boolean; nudgeCooldownSeconds: number }

export default definePlugin<Options>({
  defaults: { allowNudge: true, allowHearts: true, nudgeCooldownSeconds: 60 },
  schema: { type: 'object', additionalProperties: false, properties: {
    allowNudge: { type: 'boolean' }, allowHearts: { type: 'boolean' },
    nudgeCooldownSeconds: { type: 'integer', minimum: 5, maximum: 3600 },
  } },
  publicOptions(options) { return { ...options } },
  migrations: [`
    CREATE TABLE interactions_nudges (
      sender_id INTEGER PRIMARY KEY REFERENCES accounts(id),
      recipient_id INTEGER NOT NULL REFERENCES accounts(id), sent_at INTEGER NOT NULL
    ) STRICT;
  `],
  mount({ options, routes, storage: { db }, events, actor, partner, capabilities }) {
    const recent = db.prepare('SELECT sent_at FROM interactions_nudges WHERE sender_id = ?')
    const received = db.prepare('SELECT sent_at FROM interactions_nudges WHERE recipient_id = ?')
    const lastReceived = (id: number) => options.allowNudge ? Number(received.get(id)?.sent_at ?? 0) || null : null
    const unregister = capabilities.provide('interactions.last-received.v1', lastReceived)
    routes.addHook('onClose', async () => unregister())
    const read = (id: number): NudgeData => ({ receivedAt: lastReceived(id), sentAt: Number(recent.get(id)?.sent_at ?? 0) || null })
    routes.get('/', async request => read(actor(request).id))
    routes.post('/nudge', async request => {
      if (!options.allowNudge) throw new HttpError(403, '想念按钮当前已关闭')
      const sender = actor(request)
      const recipient = partner(request)
      const now = Date.now()
      const result = db.prepare(`
        INSERT INTO interactions_nudges VALUES (?, ?, ?)
        ON CONFLICT(sender_id) DO UPDATE SET sent_at = excluded.sent_at
        WHERE interactions_nudges.sent_at <= ?
      `).run(sender.id, recipient.id, now, now - options.nudgeCooldownSeconds * 1000)
      if (!result.changes) throw new HttpError(429, '已经送出一份想念，稍等再试')
      events.publish('interactions.nudge.sent.v1', { senderId: sender.id, recipientId: recipient.id, sentAt: now })
      return read(sender.id)
    })
  },
})
