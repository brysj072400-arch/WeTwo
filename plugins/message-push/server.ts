import { ECDH } from 'node:crypto'
import { generateVAPIDKeys, sendNotification, WebPushError, type PushSubscription } from 'web-push'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { transaction } from '../../src/server/storage.js'

type Options = { proxyUrl: string }
const writeLimit = { rateLimit: { max: 12, timeWindow: '1 minute' } }
const webPushBody = {
  type: 'object', additionalProperties: false, required: ['endpoint', 'keys'],
  properties: {
    endpoint: { type: 'string', minLength: 9, maxLength: 2048 },
    keys: {
      type: 'object', additionalProperties: false, required: ['p256dh', 'auth'],
      properties: {
        p256dh: { type: 'string', pattern: '^[A-Za-z0-9_-]{87}$' },
        auth: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' },
      },
    },
  },
}

function checkedEndpoint(value: string): string {
  let url: URL
  try { url = new URL(value) }
  catch { throw new HttpError(400, '设备返回了无效的通知地址') }
  const host = url.hostname
  const supported = host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' ||
    host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com')
  if (!supported || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) {
    throw new HttpError(400, '这个浏览器的推送服务暂不受支持')
  }
  return url.href
}

type Keys = { publicKey: string; privateKey: string }
type Device = { sessionId: string; endpoint: string; p256dh: string; auth: string }

export default definePlugin<Options>({
  defaults: { proxyUrl: '' },
  schema: {
    type: 'object', additionalProperties: false,
    properties: { proxyUrl: { type: 'string', maxLength: 256 } },
  },
  migrations: [`
    CREATE TABLE message_push_keys (
      id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL, private_key TEXT NOT NULL
    ) STRICT;
    CREATE TABLE message_push_devices (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL
    ) STRICT;
  `],
  mount({ routes, storage: { db }, events, logger, publicOrigin, options }) {
    let proxyUrl: string | undefined
    if (options.proxyUrl.trim()) {
      const proxy = new URL(options.proxyUrl)
      if (!['http:', 'https:'].includes(proxy.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(proxy.hostname) || proxy.username || proxy.password || proxy.pathname !== '/' || proxy.search || proxy.hash) {
        throw new Error('留言通知代理只能使用本机 HTTP/HTTPS 代理地址')
      }
      proxyUrl = proxy.href
    }
    const getKeys = db.prepare('SELECT public_key AS publicKey, private_key AS privateKey FROM message_push_keys WHERE id = 1')
    const saveKeys = db.prepare('INSERT INTO message_push_keys VALUES (1, ?, ?)')
    const getDevice = db.prepare('SELECT session_id AS sessionId, endpoint, p256dh, auth FROM message_push_devices WHERE session_id = ?')
    const byRecipient = db.prepare(`SELECT d.session_id AS sessionId, d.endpoint, d.p256dh, d.auth
      FROM message_push_devices d JOIN sessions s ON s.id = d.session_id
      WHERE s.user_id = ? AND s.expires_at > ?`)
    const deleteDevice = db.prepare('DELETE FROM message_push_devices WHERE session_id = ?')
    const deletePriorEndpoint = db.prepare('DELETE FROM message_push_devices WHERE endpoint = ? AND session_id <> ?')
    const deleteExactDevice = db.prepare('DELETE FROM message_push_devices WHERE session_id = ? AND endpoint = ? AND p256dh = ? AND auth = ?')
    const putDevice = db.prepare(`INSERT INTO message_push_devices VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth`)

    function keys(): Keys {
      return transaction(db, () => {
        const existing = getKeys.get()
        if (existing) return { publicKey: String(existing.publicKey), privateKey: String(existing.privateKey) }
        const created = generateVAPIDKeys()
        saveKeys.run(created.publicKey, created.privateKey)
        return created
      })
    }

    async function deliver(device: Device, kind: 'message' | 'test') {
      if (!publicOrigin) return false
      try {
        await sendNotification({ endpoint: checkedEndpoint(device.endpoint), keys: { p256dh: device.p256dh, auth: device.auth } },
          JSON.stringify({ kind }), {
            vapidDetails: { subject: publicOrigin, ...keys() }, contentEncoding: 'aes128gcm',
            TTL: kind === 'test' ? 60 : 3600, urgency: 'normal', timeout: 5000,
            topic: kind === 'message' ? 'xiaowu-messages' : undefined,
            proxy: proxyUrl,
          })
        return true
      } catch (error) {
        if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) {
          deleteExactDevice.run(device.sessionId, device.endpoint, device.p256dh, device.auth)
        } else {
          logger.warn({ status: error instanceof WebPushError ? error.statusCode : undefined }, '留言通知未送达推送服务')
        }
        return false
      }
    }

    const unsubscribe = events.subscribe<{ recipientId: number }>('messages.message.created.v1', async ({ data }) => {
      if (!publicOrigin) return
      const devices = byRecipient.all(data.recipientId, Date.now())
      await Promise.all(devices.map(device => deliver(device as unknown as Device, 'message')))
    })
    routes.addHook('onClose', async () => unsubscribe())

    routes.get('/', async request => ({
      publicKey: publicOrigin ? keys().publicKey : null,
      enabled: Boolean(getDevice.get(request.hutUser!.sessionId)),
      secureOrigin: publicOrigin ?? null,
    }))
    routes.put<{ Body: PushSubscription }>('/', { schema: { body: webPushBody }, config: writeLimit }, async request => {
      if (!publicOrigin) throw new HttpError(503, '小屋尚未配置通知所需的 HTTPS 入口')
      const { keys: { p256dh, auth } } = request.body
      const endpoint = checkedEndpoint(request.body.endpoint)
      try { ECDH.convertKey(p256dh, 'prime256v1', 'base64url', 'base64url', 'uncompressed') }
      catch { throw new HttpError(400, '设备返回了无效的通知密钥') }
      const sessionId = request.hutUser!.sessionId
      transaction(db, () => {
        deletePriorEndpoint.run(endpoint, sessionId)
        putDevice.run(sessionId, endpoint, p256dh, auth)
      })
      return { enabled: true }
    })
    routes.delete('/', { config: writeLimit }, async request => {
      deleteDevice.run(request.hutUser!.sessionId)
      return { enabled: false }
    })
    routes.post('/test', { config: { rateLimit: { max: 4, timeWindow: '1 minute' } } }, async request => {
      const device = getDevice.get(request.hutUser!.sessionId)
      if (!device) throw new HttpError(409, '请先开启这台设备的留言通知')
      if (!await deliver(device as unknown as Device, 'test')) throw new HttpError(503, '推送服务暂时无法送达。请重新打开通知设置检查。')
      return { ok: true }
    })
  },
})
