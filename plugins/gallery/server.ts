import { randomInt, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, stat } from 'node:fs/promises'
import sharp from 'sharp'
import { calendarDay, datePattern, isCalendarDay } from '../../src/shared/protocol.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'
import { transaction } from '../../src/server/storage.js'
import { defaultSizes, mediaPaths, photoId, prepareMediaDirs, removeMedia, renderPreviews, type Extension, type Sizes } from '../../src/server/media/media.js'
import type { Photo, PhotoList } from './types.js'

export interface GalleryOptions extends Sizes {
  allowOriginalDownload: boolean; maxUploadMiB: number; quotaMiB: number; trashDays: number
}
export const galleryDefaults: GalleryOptions = {
  allowOriginalDownload: false, maxUploadMiB: 24, quotaMiB: 4096, ...defaultSizes, trashDays: 7,
}
const mibi = 1024 * 1024
const pageSize = 32
const metadata = { day: { type: 'string', pattern: datePattern }, caption: { type: 'string', maxLength: 300 } }
const selection = 'id, author_id AS authorId, day, caption, width, height, created_at AS createdAt'
const contentTypes: Record<Extension, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', avif: 'image/avif' }

export default definePlugin<GalleryOptions>({
  defaults: galleryDefaults,
  schema: { type: 'object', additionalProperties: false, properties: {
    allowOriginalDownload: { type: 'boolean' }, maxUploadMiB: { type: 'integer', minimum: 2, maximum: 48 },
    quotaMiB: { type: 'integer', minimum: 64, maximum: 102400 }, previewPixels: { type: 'integer', minimum: 1000, maximum: 2800 },
    thumbnailPixels: { type: 'integer', minimum: 300, maximum: 900 }, trashDays: { type: 'integer', minimum: 1, maximum: 90 },
  } },
  migrations: [`
    CREATE TABLE gallery_photos (
      id TEXT PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES accounts(id), extension TEXT NOT NULL,
      day TEXT NOT NULL, caption TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
      original_bytes INTEGER NOT NULL, derivative_bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER
    ) STRICT;
    CREATE INDEX gallery_timeline ON gallery_photos(day DESC, created_at DESC, id DESC) WHERE deleted_at IS NULL;
  `, `
    ALTER TABLE gallery_photos ADD COLUMN client_id TEXT;
    CREATE UNIQUE INDEX gallery_upload_retry ON gallery_photos(author_id, client_id) WHERE client_id IS NOT NULL;
  `],
  publicOptions({ allowOriginalDownload, maxUploadMiB }) { return { allowOriginalDownload, maxUploadMiB } },
  async mount({ routes, storage: { db }, dataDir, options, timezone, actor, events, logger, capabilities }) {
    await prepareMediaDirs(dataDir)
    const byId = db.prepare(`SELECT ${selection}, extension FROM gallery_photos WHERE id = ? AND deleted_at IS NULL`)
    const byClientId = db.prepare(`SELECT ${selection}, deleted_at AS deletedAt FROM gallery_photos WHERE author_id = ? AND client_id = ?`)
    const hasPhoto = capabilities.provide('gallery.photo-visible.v1', (id: string) =>
      (capabilities.get<(id: string) => boolean>('settings.module-visible.v1')?.('gallery') ?? true) && Boolean(byId.get(id)))
    const used = db.prepare('SELECT coalesce(sum(original_bytes + derivative_bytes), 0) AS bytes FROM gallery_photos')
    const uploadingAccounts = new Set<number>()
    let cleanup: Promise<void> | undefined
    const prune = async () => {
      const cutoff = Date.now() - options.trashDays * 86_400_000
      for (const row of db.prepare('SELECT id, extension FROM gallery_photos WHERE deleted_at IS NOT NULL AND deleted_at <= ? LIMIT 50').all(cutoff)) {
        // Deleted rows are inaccessible even if Windows is still releasing a file handle.
        await removeMedia(mediaPaths(dataDir, String(row.id), row.extension as Extension))
        db.prepare('DELETE FROM gallery_photos WHERE id = ? AND deleted_at IS NOT NULL').run(row.id)
      }
    }
    const startCleanup = () => {
      if (!cleanup) cleanup = prune().catch(error => logger.error({ err: error }, '相册回收清理失败')).finally(() => { cleanup = undefined })
    }
    const timer = setInterval(startCleanup, 3_600_000).unref()
    routes.addHook('onReady', async () => startCleanup())
    routes.addHook('onClose', async () => { clearInterval(timer); hasPhoto(); await cleanup })

    routes.get<{ Querystring: { offset?: number } }>('/', { schema: { querystring: {
      type: 'object', additionalProperties: false, properties: { offset: { type: 'integer', minimum: 0, maximum: 100000 } },
    } } }, async (request): Promise<PhotoList> => {
      const offset = request.query.offset ?? 0
      const rows = db.prepare(`SELECT ${selection} FROM gallery_photos WHERE deleted_at IS NULL ORDER BY day DESC, created_at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(pageSize + 1, offset)
      return { items: rows.slice(0, pageSize) as unknown as Photo[], nextOffset: rows.length > pageSize ? offset + pageSize : null }
    })
    const search = db.prepare(`SELECT ${selection} FROM gallery_photos WHERE deleted_at IS NULL
      AND (? = '' OR substr(day, 1, 7) = ?) AND instr(lower(caption), lower(?)) > 0
      ORDER BY day DESC, created_at DESC, id DESC LIMIT 25 OFFSET ?`)
    routes.get<{ Querystring: { month?: string; q?: string; offset?: number } }>('/search', { schema: { querystring: {
      type: 'object', additionalProperties: false, properties: {
        month: { type: 'string', pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$' },
        q: { type: 'string', maxLength: 80 },
        offset: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      },
    } } }, async request => {
      const month = request.query.month ?? ''
      const q = request.query.q?.trim() ?? ''
      const offset = request.query.offset ?? 0
      const rows = month || q ? search.all(month, month, q, offset) : []
      return { items: rows.slice(0, 24), nextOffset: rows.length > 24 ? offset + 24 : null }
    })
    const memoryCount = db.prepare("SELECT count(*) AS count FROM gallery_photos WHERE deleted_at IS NULL AND id <> ?")
    const pickMemory = db.prepare(`SELECT ${selection} FROM gallery_photos WHERE deleted_at IS NULL AND id <> ?
      ORDER BY day DESC, created_at DESC, id DESC LIMIT 1 OFFSET ?`)
    routes.get<{ Querystring: { exclude?: string } }>('/memory', { schema: { querystring: {
      type: 'object', additionalProperties: false, properties: { exclude: { type: 'string', pattern: photoId.source } },
    } } }, async request => {
      const excluded = request.query.exclude ?? ''
      const count = Number(memoryCount.get(excluded)?.count)
      const photo = count ? pickMemory.get(excluded, randomInt(count)) : undefined
      return { photo: photo ?? (excluded ? pickMemory.get('', 0) : undefined) ?? null }
    })

    routes.get<{ Params: { clientId: string } }>('/receipts/:clientId', { schema: { params: {
      type: 'object', required: ['clientId'], properties: { clientId: { type: 'string', pattern: photoId.source } },
    } } }, async request => {
      const photo = byClientId.get(actor(request).id, request.params.clientId)
      if (!photo || photo.deletedAt !== null) return { item: null }
      const { deletedAt: _deletedAt, ...item } = photo
      return { item }
    })
    routes.post('/', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
      const author = actor(request)
      if (uploadingAccounts.has(author.id)) throw new HttpError(429, '你上一张照片还在上传或处理，请稍后再试')
      uploadingAccounts.add(author.id)
      let saved: ReturnType<typeof mediaPaths> | undefined
      try {
        let bytes: Buffer | undefined
        let day = calendarDay(new Date(), timezone)
        let caption = ''
        let clientId = ''
        if (!request.isMultipart()) throw new HttpError(400, '请选择一张照片')
        for await (const part of request.parts({ limits: { files: 1, fields: 3, parts: 5, fileSize: options.maxUploadMiB * mibi, fieldSize: 4096 } })) {
          if (part.type === 'file') {
            bytes = await part.toBuffer()
            if (part.fieldname !== 'photo') throw new HttpError(400, '缺少照片文件')
          } else if (part.fieldname === 'day' && typeof part.value === 'string') day = part.value
          else if (part.fieldname === 'caption' && typeof part.value === 'string') caption = part.value.trim()
          else if (part.fieldname === 'clientId' && typeof part.value === 'string') clientId = part.value
          else throw new HttpError(400, '上传字段有误')
        }
        if (!bytes?.length) throw new HttpError(400, '请选择一张照片')
        if (!isCalendarDay(day) || day < '1900-01-01' || day > '2199-12-31' || Array.from(caption).length > 300) throw new HttpError(400, '请检查拍摄日期和照片备注')
        if (clientId && !photoId.test(clientId)) throw new HttpError(400, '照片上传编号有误')
        if (clientId) {
          const previous = byClientId.get(author.id, clientId)
          if (previous?.deletedAt) throw new HttpError(409, '这次上传的照片已移除，请重新选择照片')
          if (previous) return reply.code(200).send(previous)
        }
        const images = await renderPreviews(bytes, options)
        const id = randomUUID()
        saved = mediaPaths(dataDir, id, images.extension)
        for (const [path, content] of [[saved.original, bytes], [saved.preview, images.preview], [saved.thumb, images.thumbnail]] as const) {
          await writeFile(path, content, { flag: 'wx', flush: true })
        }
        const photo = transaction(db, () => {
          const derivativeBytes = images.preview.length + images.thumbnail.length
          if (Number(used.get()?.bytes) + bytes.length + derivativeBytes > options.quotaMiB * mibi) {
            throw new HttpError(409, '相册空间已满，请清理旧照片或提高存储配额')
          }
          db.prepare(`INSERT INTO gallery_photos (id, author_id, extension, day, caption, width, height, original_bytes, derivative_bytes, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, author.id, images.extension, day, caption, images.width, images.height, bytes.length, derivativeBytes, Date.now(), clientId || null)
          return db.prepare(`SELECT ${selection} FROM gallery_photos WHERE id = ?`).get(id)
        })
        saved = undefined
        events.publish('gallery.asset.created.v1', { id, authorId: author.id })
        return reply.code(201).send(photo)
      } finally {
        if (saved) await removeMedia(saved).catch(error => logger.error({ err: error }, '上传临时文件清理失败'))
        uploadingAccounts.delete(author.id)
      }
    })
    routes.get<{ Params: { id: string; size: string } }>('/media/:id/:size', async (request, reply) => {
      const { id, size } = request.params
      if (!photoId.test(id) || (size !== 'thumb' && size !== 'thumb-jpeg' && size !== 'preview' && size !== 'original')) throw new HttpError(404, '照片不存在')
      if (size === 'original' && !options.allowOriginalDownload) throw new HttpError(403, '原图下载已关闭')
      const photo = byId.get(id)
      if (!photo) throw new HttpError(404, '照片不存在')
      const extension = photo.extension as Extension
      const paths = mediaPaths(dataDir, id, extension)
      if (size === 'thumb-jpeg') {
        // Encode a small compatible thumbnail only when the browser needs it.
        for (const source of [paths.thumb, paths.preview]) {
          try {
            const jpeg = await sharp(await readFile(source)).resize(480, 480, { fit: 'inside', withoutEnlargement: true })
              .flatten({ background: '#f6eee8' }).jpeg({ quality: 76 }).toBuffer()
            return reply.type('image/jpeg').send(jpeg)
          } catch { /* A rebuilt preview may still be available if the thumbnail is missing or invalid. */ }
        }
        throw new HttpError(404, '照片缩略图暂时不可用')
      }
      const path = paths[size]
      const info = await stat(path).catch(error => {
        if (error.code === 'ENOENT') throw new HttpError(404, '照片文件暂时不可用')
        throw error
      })
      if (size === 'original') reply.header('Content-Disposition', `attachment; filename="${id}.${extension === 'jpeg' ? 'jpg' : extension}"`)
      return reply.type(size === 'original' ? contentTypes[extension] : 'image/webp').header('Content-Length', info.size).send(createReadStream(path))
    })
    routes.put<{ Params: { id: string }; Body: { day: string; caption: string } }>('/:id', { schema: { body: {
      type: 'object', additionalProperties: false, required: ['day', 'caption'], properties: metadata,
    } } }, async request => {
      const { day, caption } = request.body
      if (!isCalendarDay(day) || day < '1900-01-01' || day > '2199-12-31') throw new HttpError(400, '请选择有效日期')
      const result = db.prepare('UPDATE gallery_photos SET day = ?, caption = ? WHERE id = ? AND author_id = ? AND deleted_at IS NULL')
        .run(day, caption.trim(), request.params.id, actor(request).id)
      if (!result.changes) throw new HttpError(403, '只能编辑自己上传的照片')
      events.publish('gallery.asset.updated.v1', { id: request.params.id })
      return db.prepare(`SELECT ${selection} FROM gallery_photos WHERE id = ?`).get(request.params.id)
    })
    routes.delete<{ Params: { id: string } }>('/:id', async request => {
      const result = db.prepare('UPDATE gallery_photos SET deleted_at = ? WHERE id = ? AND author_id = ? AND deleted_at IS NULL').run(Date.now(), request.params.id, actor(request).id)
      if (!result.changes) throw new HttpError(403, '只能移除自己上传的照片')
      events.publish('gallery.asset.removed.v1', { id: request.params.id })
      return { ok: true }
    })
  },
})
