import { PassThrough } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import type { LiveTopic } from '../shared/protocol.js'
import { HttpError, type EventBus } from './sdk.js'

const eventNames: Partial<Record<LiveTopic, readonly string[]>> = {
  messages: ['messages.message.created.v1', 'messages.message.updated.v1', 'messages.message.recalled.v1', 'messages.message.read.v1'],
  gallery: ['gallery.asset.created.v1', 'gallery.asset.updated.v1', 'gallery.asset.removed.v1'],
  interactions: ['interactions.nudge.sent.v1'],
  together: ['together.changed.v1', 'gallery.asset.removed.v1'],
}

export function addLiveUpdates(app: FastifyInstance, events: EventBus, topics: readonly LiveTopic[], isSessionActive: (id: string) => boolean) {
  const clients = new Map<PassThrough, string>()
  let stopping = false

  function broadcast(frame: string) {
    for (const [stream, sessionId] of clients) {
      if (!isSessionActive(sessionId)) {
        clients.delete(stream)
        stream.end()
      } else if (!stream.write(frame)) {
        // A stalled client can reconnect and fetch the current state.
        clients.delete(stream)
        stream.destroy()
      }
    }
  }

  const unsubscribe = topics.flatMap(topic => (eventNames[topic] ?? [`${topic}.changed.v1`]).map(name => {
    return events.subscribe(name, () => broadcast(`event: ${topic}\ndata: changed\n\n`))
  }))
  const heartbeat = setInterval(() => broadcast('event: heartbeat\ndata: ok\n\n'), 15_000).unref()
  function stopLiveUpdates() {
    if (stopping) return
    stopping = true
    clearInterval(heartbeat)
    for (const stop of unsubscribe) stop()
    for (const stream of clients.keys()) stream.end()
    clients.clear()
  }

  app.addHook('preClose', async () => { stopLiveUpdates() })
  app.get('/api/updates', { exposeHeadRoute: false }, (request, reply) => {
    const sessionId = request.hutUser?.sessionId
    if (!sessionId) throw new HttpError(401, '请先登录小屋')
    if (stopping) throw new HttpError(503, '小屋正在重新连接')
    if (clients.size >= 24) throw new HttpError(429, '实时连接已满，请稍后再试')

    const stream = new PassThrough()
    clients.set(stream, sessionId)
    reply.raw.once('close', () => {
      clients.delete(stream)
      stream.destroy()
    })
    stream.write('retry: 3000\nevent: ready\ndata: ok\n\n')
    return reply.type('text/event-stream; charset=utf-8')
      .header('Cache-Control', 'private, no-store, no-transform')
      .header('X-Accel-Buffering', 'no')
      .send(stream)
  })
  return stopLiveUpdates
}

