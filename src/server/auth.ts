import { argon2, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { TLSSocket } from 'node:tls'
import type { Identity } from '../shared/protocol.js'
import { lanOrigin, type HutConfig } from './config.js'
import { HttpError } from './sdk.js'
import { transaction } from './storage.js'

interface Credential extends Identity { password_hash: string }
export interface RequestUser extends Identity {
  sessionId: string
  csrf: string
}
export interface Site { origin: string; secure: boolean }

declare module 'fastify' {
  interface FastifyRequest { hutSite: Site | null; hutUser: RequestUser | null }
}

export const handlePattern = '^[a-z0-9][a-z0-9_-]{1,23}$'
const sessionDuration = 86_400_000
const sessionPattern = /^[a-zA-Z0-9_-]{43}$/
const plainCookie = 'xiaowu_session'
const secureCookie = '__Host-xiaowu_session'

function derivePassword(password: string, nonce: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message: password, nonce, memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }, (error, result) => {
      if (error) reject(error)
      else resolve(result)
    })
  })
}

export function assertPassword(password: string): void {
  const length = Array.from(password).length
  if (length < 15 || length > 128) throw new Error('密码需要 15 到 128 个字符，可使用密码管理器生成')
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await derivePassword(password, salt)
  return `argon2id-v1:${salt.toString('base64url')}:${hash.toString('base64url')}`
}

async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [version, salt, hash] = encoded.split(':')
  if (version !== 'argon2id-v1' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = await derivePassword(password, Buffer.from(salt, 'base64url'))
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

function sha256(value: string): string { return createHash('sha256').update(value).digest('hex') }
function csrfToken(value: string): string { return createHmac('sha256', value).update('xiaowu:csrf:v1').digest('base64url') }

export function actor(request: FastifyRequest): Identity {
  const account = request.hutUser
  if (!account) throw new HttpError(401, '请先登录小屋')
  return { id: account.id, handle: account.handle, name: account.name }
}

export function partner(db: DatabaseSync, userId: number): Identity {
  const account = db.prepare('SELECT id, handle, name FROM accounts WHERE id <> ?').get(userId)
  if (!account) throw new HttpError(409, '请先在本机设置两个账号')
  return account as unknown as Identity
}

function lookupSite(request: FastifyRequest, config: HutConfig): Site | null {
  const host = request.headers.host?.toLowerCase()
  if (!host) return null
  if (request.socket instanceof TLSSocket) {
    const origin = config.server.lan && lanOrigin(config.server.lan)
    return origin && new URL(origin).host === host ? { origin, secure: true } : null
  }
  const secureOrigin = config.server.httpsOrigins.find(origin => new URL(origin).host === host)
  if (secureOrigin) return { origin: secureOrigin, secure: true }
  const port = config.server.port || request.socket.localPort
  const portPart = port === 80 ? '' : `:${port}`
  if (host === `127.0.0.1${portPart}` || host === `localhost${portPart}`) return { origin: `http://${host}`, secure: false }
  return null
}

function cookieName(site: Site): string { return site.secure ? secureCookie : plainCookie }

function clearSessionCookie(request: FastifyRequest, reply: FastifyReply): void {
  const site = request.hutSite!
  reply.clearCookie(cookieName(site), { path: '/', secure: site.secure, httpOnly: true, sameSite: 'strict' })
}

function deviceName(agent = ''): string {
  if (/Android/i.test(agent) && /\bXiaowuAndroid\/\d+\b/.test(agent)) return 'Android · 小屋 App'
  const platform = /iPhone/i.test(agent) ? 'iPhone' : /iPad/i.test(agent) ? 'iPad' : /Android/i.test(agent) ? 'Android' : /Windows/i.test(agent) ? 'Windows' : /Macintosh/i.test(agent) ? 'Mac' : '其他设备'
  const browser = /Edg/i.test(agent) ? 'Edge' : /(?:Chrome|CriOS)/i.test(agent) ? 'Chrome' : /(?:Firefox|FxiOS)/i.test(agent) ? 'Firefox' : /Safari/i.test(agent) ? 'Safari' : '浏览器'
  return `${platform} · ${browser}`
}

type Login = { handle: string; password: string }
const loginSchema = {
  type: 'object', additionalProperties: false, required: ['handle', 'password'],
  properties: {
    handle: { type: 'string', minLength: 1, maxLength: 30 },
    password: { type: 'string', minLength: 1, maxLength: 128 },
  },
}

export async function addAuth(app: FastifyInstance, db: DatabaseSync, config: HutConfig) {
  const dummyHash = await hashPassword(randomBytes(32).toString('base64url'))
  const byHandle = db.prepare('SELECT id, handle, name, password_hash FROM accounts WHERE handle = ?')
  const byToken = db.prepare(`
    SELECT a.id, a.name, a.handle, s.id AS sessionId FROM sessions s
    JOIN accounts a ON a.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?
  `)
  const liveSession = db.prepare('SELECT 1 FROM sessions WHERE id = ? AND expires_at > ?')
  const failures = new Map<number, { count: number; reset: number }>()
  app.decorateRequest('hutSite', null)
  app.decorateRequest('hutUser', null)
  app.addHook('onRequest', async (request, reply) => {
    const site = lookupSite(request, config)
    if (!site) throw new HttpError(421, '小屋地址与配置不匹配')
    request.hutSite = site
    const path = request.url.split('?')[0]
    if (!path.startsWith('/api/')) return
    reply.header('Cache-Control', 'private, no-store')
    const token = request.cookies[cookieName(site)]
    if (token && sessionPattern.test(token)) {
      const record = byToken.get(sha256(token), Date.now()) as unknown as Omit<RequestUser, 'csrf'> | undefined
      if (record) request.hutUser = { ...record, csrf: csrfToken(token) }
    }
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return
    if (request.headers.origin !== site.origin || request.headers['sec-fetch-site'] === 'cross-site') {
      throw new HttpError(403, '请从小屋页面操作')
    }
    if (path === '/api/auth/login' && request.method === 'POST') return
    const user = request.hutUser
    if (!user) throw new HttpError(401, '请先登录小屋')
    const sent = request.headers['x-csrf-token']
    if (typeof sent !== 'string' || !sessionPattern.test(sent) || !timingSafeEqual(Buffer.from(sent), Buffer.from(user.csrf))) {
      throw new HttpError(403, '会话校验失败，请刷新页面')
    }
  })

  app.post<{ Body: Login }>('/api/auth/login', {
    schema: { body: loginSchema }, config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const handle = request.body.handle.trim().toLowerCase()
    const account = byHandle.get(handle) as unknown as Credential | undefined
    const now = Date.now()
    const key = account?.id ?? 0
    let failure = failures.get(key)
    if (!failure || failure.reset <= now) {
      failure = { count: 0, reset: now + 60_000 }
      failures.set(key, failure)
    }
    if (failure.count >= 6) throw new HttpError(429, '尝试次数过多，请稍等一分钟')
    failure.count++
    if (!await verifyPassword(request.body.password, account?.password_hash ?? dummyHash) || !account) {
      throw new HttpError(401, '账号或密码有误')
    }
    failures.delete(key)
    // A local password reset may finish while the asynchronous hash is running.
    const token = randomBytes(32).toString('base64url')
    const duration = config.access.sessionDays * sessionDuration
    transaction(db, () => {
      if (byHandle.get(handle)?.password_hash !== account.password_hash) throw new HttpError(401, '请重新登录')
      db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR id = ?').run(now, request.hutUser?.sessionId ?? '')
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), account.id, sha256(token), deviceName(request.headers['user-agent']), now, now + duration)
    })
    const site = request.hutSite!
    reply.setCookie(cookieName(site), token, { path: '/', httpOnly: true, secure: site.secure, sameSite: 'strict', maxAge: duration / 1000 })
    return { ok: true }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(request.hutUser!.sessionId)
    clearSessionCookie(request, reply)
    return { ok: true }
  })
  app.get('/api/auth/devices', async request => {
    const user = actor(request)
    return db.prepare(`SELECT id, device, created_at AS createdAt FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC`)
      .all(user.id, Date.now()).map(session => ({ ...session, current: session.id === request.hutUser!.sessionId }))
  })
  app.delete<{ Params: { id: string } }>('/api/auth/devices/:id', async (request, reply) => {
    db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(request.params.id, actor(request).id)
    if (request.params.id === request.hutUser!.sessionId) clearSessionCookie(request, reply)
    return { ok: true }
  })
  app.post('/api/auth/logout-all', async (request, reply) => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(actor(request).id)
    clearSessionCookie(request, reply)
    return { ok: true }
  })
  return (id: string) => liveSession.get(id, Date.now()) !== undefined
}
