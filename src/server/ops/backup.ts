import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdtemp, link, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { PassThrough, Readable, Transform } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { pipeline } from 'node:stream/promises'
import { Decrypter, Encrypter, generateIdentity, identityToRecipient } from 'age-encryption'
import tar from 'tar-stream'
import { defaultSizes, extensions, mediaPaths, prepareMediaDirs, rebuildPreviews, type Extension } from '../media/media.js'
import { readConfig } from '../config.js'
import { plugins } from '../generated/plugins.js'
import { databaseFile, migrate, openDatabase } from '../storage.js'

const snapshotName = `data/${databaseFile}`
const originalEntry = /^data\/originals\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(jpeg|png|webp|heic|avif)$/
const maxEntries = 250_000
const maxTotalBytes = 112 * 1024 ** 3
interface Digest { bytes: number; sha256: string }
interface PhotoRow { id: string; extension: Extension; original_bytes: number }
interface Manifest { format: 1; createdAt: string; files: Record<string, Digest> }

function asWeb(stream: Readable): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>
}
function hashStream() {
  const hash = createHash('sha256')
  let bytes = 0
  return {
    stream: new Transform({ transform(chunk: Buffer, _encoding, callback) { bytes += chunk.length; hash.update(chunk); callback(null, chunk) } }),
    digest: () => ({ bytes, sha256: hash.digest('hex') }),
  }
}
async function removeStaging(parent: string, staging: string) {
  const root = await realpath(parent)
  const folder = await realpath(staging)
  const child = relative(root, folder)
  if (!child.startsWith('.xiaowu-') || child.includes(sep) || isAbsolute(child)) throw new Error('临时目录路径校验失败')
  await rm(folder, { recursive: true, force: true })
}
function photos(db: DatabaseSync): PhotoRow[] {
  const exists = db.prepare("SELECT 1 AS found FROM sqlite_schema WHERE type = 'table' AND name = 'gallery_photos'").get()
  return exists ? db.prepare('SELECT id, extension, original_bytes FROM gallery_photos WHERE deleted_at IS NULL ORDER BY id').all() as unknown as PhotoRow[] : []
}
async function checkNewPath(path: string) {
  try { await lstat(path) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
  throw new Error(`目标已存在 ${path}`)
}

export async function createBackupIdentity(identityFile: string): Promise<string> {
  const identity = await generateIdentity()
  await writeFile(identityFile, `${identity}\n`, { flag: 'wx', mode: 0o600 })
  return identityToRecipient(identity)
}

export async function makeBackup(dataDir: string, configPath: string, output: string, recipient: string): Promise<number> {
  if (!output.endsWith('.age')) throw new Error('请使用 .age 备份文件名')
  output = resolve(output)
  await checkNewPath(output)
  const encrypter = new Encrypter()
  encrypter.addRecipient(recipient)
  const parent = resolve(dataDir)
  const staging = await mkdtemp(join(parent, '.xiaowu-backup-'))
  const temporary = join(dirname(output), `.${basename(output)}.${randomUUID()}.part`)
  const manifest: Manifest = { format: 1, createdAt: new Date().toISOString(), files: {} }
  try {
    const copiedConfig = join(staging, 'config.yaml')
    await writeFile(copiedConfig, await readFile(configPath), { flag: 'wx', mode: 0o600 })
    await readConfig(copiedConfig)
    const snapshotFile = join(staging, databaseFile)
    const source = new DatabaseSync(join(dataDir, databaseFile), { readOnly: true, timeout: 5000 })
    try { await backup(source, snapshotFile) }
    finally { source.close() }
    const snapshot = new DatabaseSync(snapshotFile)
    let originals: PhotoRow[]
    try {
      snapshot.exec('PRAGMA journal_mode = DELETE; DELETE FROM sessions;')
      originals = photos(snapshot)
      if (snapshot.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'gallery_photos'").get()) {
        snapshot.exec('DELETE FROM gallery_photos WHERE deleted_at IS NOT NULL;')
      }
    } finally { snapshot.close() }
    const archive = tar.pack()
    const contents = new PassThrough()
    archive.on('error', error => contents.destroy(error))
    archive.pipe(contents)
    const sink = (async () => {
      const encrypted = await encrypter.encrypt(asWeb(contents))
      await pipeline(Readable.fromWeb(encrypted as unknown as NodeReadableStream<Uint8Array>), createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
    })()
    void sink.catch(error => { archive.destroy(error) })
    try {
      async function append(name: string, path: string, expected?: number) {
        const file = await stat(path)
        if (!file.isFile() || (expected !== undefined && file.size !== expected)) throw new Error(`备份快照缺少媒体文件 ${name}`)
        const hash = hashStream()
        await pipeline(createReadStream(path), hash.stream, archive.entry({ name, size: file.size, mode: 0o600, type: 'file' }))
        manifest.files[name] = hash.digest()
      }
      await append('config.yaml', copiedConfig)
      await append(snapshotName, snapshotFile)
      for (const photo of originals) {
        const path = mediaPaths(dataDir, photo.id, photo.extension).original
        await append(`data/originals/${basename(path)}`, path, photo.original_bytes)
      }
      archive.entry({ name: 'manifest.json', mode: 0o600, type: 'file' }, JSON.stringify(manifest))
      archive.finalize()
      await sink
    } catch (error) {
      archive.destroy()
      await sink.catch(() => {})
      throw error
    }
    // Link in the same target directory publishes a complete backup without overwriting an existing one.
    await link(temporary, output)
    return originals.length
  } finally {
    try { await unlink(temporary) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    finally { await removeStaging(parent, staging) }
  }
}

export async function restoreBackup(archiveFile: string, identityFile: string, target: string): Promise<number> {
  target = resolve(target)
  await checkNewPath(target)
  const parent = dirname(target)
  const staging = await mkdtemp(join(parent, '.xiaowu-restore-'))
  let moved = false
  try {
    const dataDir = join(staging, 'data')
    await prepareMediaDirs(dataDir)
    const decrypter = new Decrypter()
    const contents = await readFile(identityFile, 'utf8')
    const identity = contents.split(/\r?\n/).map(line => line.trim()).find(line => line.startsWith('AGE-SECRET-KEY-'))
    if (!identity) throw new Error('私钥文件缺少 age 恢复私钥')
    decrypter.addIdentity(identity)
    const archive = tar.extract()
    const seen = new Map<string, Digest>()
    let bytes = 0
    archive.on('entry', (header, stream, next) => {
      const unpack = async () => {
        const { name, type, size = 0 } = header
        const allowed = name === 'config.yaml' || name === snapshotName || name === 'manifest.json' || originalEntry.test(name)
        bytes += size
        if (type !== 'file' || !allowed || seen.has(name) || seen.size >= maxEntries || bytes > maxTotalBytes ||
            ((name === 'config.yaml' || name === 'manifest.json') && size > 64 * 1024 ** 2) ||
            (originalEntry.test(name) && size > 48 * 1024 ** 2)) throw new Error(`备份文件清单异常 ${name}`)
        const hash = hashStream()
        await pipeline(stream, hash.stream, createWriteStream(join(staging, name), { flags: 'wx', mode: 0o600 }))
        seen.set(name, hash.digest())
      }
      void unpack().then(() => next(), error => { archive.destroy(error) })
    })
    const input = createReadStream(archiveFile)
    try {
      const decrypted = await decrypter.decrypt(asWeb(input))
      await pipeline(Readable.fromWeb(decrypted as unknown as NodeReadableStream<Uint8Array>), archive)
    } finally { input.destroy() }
    const manifest = JSON.parse(await readFile(join(staging, 'manifest.json'), 'utf8')) as Manifest
    seen.delete('manifest.json')
    if (manifest.format !== 1 || typeof manifest.files !== 'object' || !manifest.files || Object.keys(manifest.files).length !== seen.size || !seen.has('config.yaml') || !seen.has(snapshotName)) {
      throw new Error('备份版本或校验清单不完整')
    }
    for (const [name, digest] of seen) {
      const expected = manifest.files[name]
      if (digest.bytes !== expected?.bytes || digest.sha256 !== expected?.sha256) throw new Error(`备份校验失败 ${name}`)
    }
    const config = await readConfig(join(staging, 'config.yaml'))
    if (!(await stat(join(staging, snapshotName))).size) throw new Error('数据库快照为空')
    const db = await openDatabase(dataDir)
    let restored = 0
    try {
      if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('备份数据库检查失败')
      const counts = db.prepare('SELECT count(*) AS count FROM accounts').get()
      if (Number(counts?.count) !== 2) throw new Error('备份中需要两个完整账号')
      for (const { manifest, definition } of plugins) {
        if (config.plugins[manifest.id]?.enabled) migrate(db, manifest.id, definition.migrations ?? [])
      }
      db.exec('DELETE FROM sessions;')
      const originals = photos(db)
      if (originals.length !== seen.size - 2) throw new Error('照片记录与备份清单不匹配')
      const options = { ...defaultSizes, ...config.plugins.gallery?.options }
      for (const photo of originals) {
        if (!extensions.includes(photo.extension)) throw new Error('未知照片格式')
        const path = mediaPaths(dataDir, photo.id, photo.extension).original
        const digest = seen.get(`data/originals/${basename(path)}`)
        if (digest?.bytes !== photo.original_bytes) throw new Error('缺少照片原图')
        const info = await rebuildPreviews(dataDir, photo.id, photo.extension, options)
        db.prepare('UPDATE gallery_photos SET width = ?, height = ?, derivative_bytes = ? WHERE id = ?').run(info.width, info.height, info.derivativeBytes, photo.id)
      }
      restored = originals.length
    } finally { db.close() }
    await checkNewPath(target)
    await rename(staging, target)
    moved = true
    return restored
  } finally { if (!moved) await removeStaging(parent, staging) }
}
