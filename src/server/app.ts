import Fastify, { LogController } from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import staticFiles from '@fastify/static'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { liveTopics, type Bootstrap } from '../shared/protocol.js'
import { actor, addAuth, partner } from './auth.js'
import { addAndroidDownloads } from './android-release.js'
import { dataPath, lanOrigin, readConfig, webPath, type HutConfig } from './config.js'
import { plugins } from './generated/plugins.js'
import { addLiveUpdates } from './live-updates.js'
import { migrate, openDatabase } from './storage.js'
import { Capabilities, EventBus, HttpError } from './sdk.js'

const contentPolicy = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
].join('; ')

interface AppOptions { config?: HutConfig; dataDir?: string; assets?: string; logger?: boolean }

export async function createApp(options: AppOptions = {}) {
  const config = options.config ?? await readConfig()
  const dataDir = options.dataDir ?? dataPath()
  const assets = options.assets ?? webPath
  await access(join(assets, 'index.html'))
  const db = await openDatabase(dataDir)
  const app = Fastify({ logger: options.logger ?? false, logController: new LogController({ disableRequestLogging: true }), bodyLimit: 96 * 1024, requestTimeout: 90_000 })
  const events = new EventBus(app.log)
  const capabilities = new Capabilities()
  app.addHook('onClose', async () => { db.close() })
  app.addHook('onSend', async (_request, reply, body) => {
    reply.header('Content-Security-Policy', contentPolicy)
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('X-Robots-Tag', 'noindex, nofollow')
    return body
  })
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.message })
    const details = error as { statusCode?: number; validation?: unknown }
    if (details.statusCode && details.statusCode < 500) {
      const message = details.statusCode === 429 ? '操作太频繁，请稍后再试' : details.statusCode === 413 ? '提交内容超过大小限制' : '提交内容有误，请检查后重试'
      return reply.code(details.statusCode).send({ error: message })
    }
    app.log.error({ err: error }, '请求失败')
    return reply.code(500).send({ error: '小屋暂时出了点问题，请稍后再试' })
  })
  try {
    await app.register(cookie)
    await app.register(rateLimit, { global: false, hook: 'preHandler', keyGenerator: request => request.hutUser?.id?.toString() ?? request.ip })
    await app.register(multipart)
    const isSessionActive = await addAuth(app, db, config)
    const topics = liveTopics.filter(topic => config.plugins[topic]?.enabled)
    const stopLiveUpdates = topics.length ? addLiveUpdates(app, events, topics, isSessionActive) : undefined
    const enabled = plugins.filter(plugin => config.plugins[plugin.manifest.id]?.enabled)
    const settingsAvailable = enabled.some(({ manifest }) => manifest.id === 'settings')
    function readPreferences() {
      let hiddenModules: string[] = []
      let backgrounds: Record<string, string> = {}
      if (settingsAvailable) {
        const preferences = db.prepare('SELECT hidden_modules AS hiddenModules, backgrounds FROM settings_preferences WHERE id = 1').get()
        if (preferences) {
          try {
            const hidden = JSON.parse(String(preferences.hiddenModules))
            const colors = JSON.parse(String(preferences.backgrounds))
            if (Array.isArray(hidden) && hidden.every(item => typeof item === 'string')) hiddenModules = hidden
            if (colors && typeof colors === 'object' && !Array.isArray(colors)) {
              backgrounds = Object.fromEntries(Object.entries(colors).filter(([key, value]) => /^[a-z][a-z0-9-]*$/.test(key) && typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value))) as Record<string, string>
            }
          } catch { /* Invalid preferences fall back to defaults without exposing stored contents. */ }
        }
      }
      return { hiddenModules, backgrounds }
    }
    const catalog = plugins.filter(plugin => plugin.manifest.client && plugin.manifest.id !== 'settings')
    app.get('/api/bootstrap', async (request): Promise<Bootstrap> => {
      const user = request.hutUser ? actor(request) : null
      const { hiddenModules, backgrounds } = user ? readPreferences() : { hiddenModules: [], backgrounds: {} }
      return {
        app: config.app, theme: config.theme, user,
        partner: user ? partner(db, user.id) : null, csrf: request.hutUser?.csrf ?? null,
        setupNeeded: !request.hutSite?.secure && Number(db.prepare('SELECT count(*) AS count FROM accounts').get()?.count) === 0,
        plugins: user ? enabled.filter(({ manifest }) => !hiddenModules.includes(manifest.id)).map(({ manifest, definition }) => ({
          id: manifest.id, options: definition.publicOptions?.(config.plugins[manifest.id].options) ?? {},
        })) : [],
        moduleCatalog: user ? catalog.map(({ manifest }) => ({ id: manifest.id, name: manifest.name, serviceEnabled: Boolean(config.plugins[manifest.id]?.enabled) })) : [],
        hiddenModules: user ? hiddenModules : [],
        backgrounds: user ? backgrounds : {},
      }
    })
    app.get('/api/health', async (_request, reply) => {
      db.prepare('SELECT 1').get()
      return reply.send({ ok: true })
    })
    capabilities.provide('settings.module-visible.v1', (id: string) => !readPreferences().hiddenModules.includes(id))
    addAndroidDownloads(app, join(assets, '..', 'android'))
    for (const { manifest, definition } of enabled) {
      migrate(db, manifest.id, definition.migrations ?? [])
      app.register(async scoped => {
        scoped.addHook('onRequest', async request => {
          actor(request)
          if (manifest.id !== 'settings' && readPreferences().hiddenModules.includes(manifest.id)) {
            throw new HttpError(404, '这项功能已在小屋设置里关闭')
          }
        })
        const namespace = manifest.id.replaceAll('-', '_')
        await definition.mount({
          id: manifest.id,
          options: Object.freeze(config.plugins[manifest.id].options),
          routes: scoped,
          storage: { db, table: name => {
            if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('无效的插件表名')
            return `${namespace}_${name}`
          } },
          dataDir, timezone: config.app.timezone, publicOrigin: config.server.httpsOrigins[0] ?? (config.server.lan ? lanOrigin(config.server.lan) : undefined), events, capabilities, logger: scoped.log,
          actor, partner: request => partner(db, actor(request).id),
        })
      }, { prefix: `/api/${manifest.id}` })
    }
    app.get('/manifest.webmanifest', async (_request, reply) => {
      return reply.type('application/manifest+json').header('Cache-Control', 'no-cache').send({
        id: '/', start_url: '/', scope: '/', name: config.app.name, short_name: config.app.name, lang: 'zh-CN',
        display: 'standalone', theme_color: config.theme.background, background_color: config.theme.background,
        // Keep compatibility with Android Chromium variants that still expect the standard web-push sender marker.
        gcm_sender_id: '103953800507',
        icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
      })
    })
    const offlineFile = join(assets, 'offline.html')
    const entries = config.server.httpsOrigins.map(origin => ({
      origin, label: new URL(origin).hostname.endsWith('.ts.net') ? 'Tailscale 私网入口' : '远程浏览器入口',
    }))
    const lan = config.server.lan
    if (lan && lan.allowedClients?.length !== 0) entries.push({ origin: lanOrigin(lan), label: '局域网直连入口' })
    app.get('/offline.html', async (request, reply) => {
      const links = entries.filter(entry => entry.origin !== request.hutSite?.origin)
      const alternate = links.map(({ origin, label }) => `<li><a href="${origin}/">${label}</a></li>`).join('')
      const content = (await readFile(offlineFile, 'utf8')).replace('<!--alternate-entries-->', alternate)
      return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(content)
    })
    await app.register(staticFiles, {
      root: assets, wildcard: false, index: false, cacheControl: false, preCompressed: true,
      globIgnore: ['offline.html', '**/*.gz'],
      setHeaders(response, path) {
        const hashed = /[\\/]assets[\\/].+[-][a-zA-Z0-9_-]{8,}\./.test(path)
        response.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
    app.setNotFoundHandler((request, reply) => {
      if ((request.method === 'GET' || request.method === 'HEAD') && !request.url.startsWith('/api/') && !request.url.split('?')[0].includes('.')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html')
      }
      return reply.code(404).send({ error: '这里暂时没有内容' })
    })
    await app.ready()
    events.publish('app.ready.v1', {})
    return { app, config, stopLiveUpdates }
  } catch (error) {
    await app.close().catch(() => {})
    throw error
  }
}
