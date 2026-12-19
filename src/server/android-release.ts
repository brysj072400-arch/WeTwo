import { open, readFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { AndroidRelease } from '../shared/protocol.js'
import { actor } from './auth.js'
import { HttpError } from './sdk.js'

type ReleaseRecord = AndroidRelease & { sha256: string; size: number }
const unavailable = () => new HttpError(404, '小屋安卓安装包暂不可用')

async function readRelease(directory: string): Promise<ReleaseRecord | null> {
  let raw: string
  try { raw = await readFile(join(directory, 'release.json'), 'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  let value: Partial<ReleaseRecord> | null
  try { value = JSON.parse(raw) }
  catch { throw unavailable() }
  if (!value || typeof value.versionName !== 'string' || !/^\d{1,9}(?:\.\d{1,9}){1,3}$/.test(value.versionName)
    || !Number.isInteger(value.versionCode) || value.versionCode! < 1 || value.versionCode! > 2_147_483_647
    || !Number.isInteger(value.minSdk) || value.minSdk! < 1
    || typeof value.notes !== 'string' || value.notes.length > 240
    || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)
    || !Number.isSafeInteger(value.size) || value.size! < 1) throw unavailable()
  return value as ReleaseRecord
}

async function openApk(directory: string, release: ReleaseRecord | null): Promise<FileHandle> {
  const file = await open(join(directory, release ? `${release.sha256}.apk` : 'xiaowu.apk'), 'r').catch(() => { throw unavailable() })
  try {
    const info = await file.stat()
    if (!info.isFile() || !info.size || (release && info.size !== release.size)) throw unavailable()
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}

export function addAndroidDownloads(app: FastifyInstance, directory: string): void {
  app.get('/api/downloads/android/release', async request => {
    actor(request)
    const release = await readRelease(directory)
    if (!release) return { release: null }
    const file = await openApk(directory, release)
    await file.close()
    const { versionName, versionCode, minSdk, notes } = release
    return { release: { versionName, versionCode, minSdk, notes } satisfies AndroidRelease }
  })

  app.get<{ Querystring: { version?: string } }>('/api/downloads/android', async (request, reply) => {
    actor(request)
    const release = await readRelease(directory)
    const { version } = request.query
    if (version !== undefined && (!release || version !== String(release.versionCode))) {
      throw new HttpError(409, '安装包已更新，请返回小屋重新检查版本')
    }
    const file = await openApk(directory, release)
    const filename = release ? `xiaowu-${release.versionName}.apk` : 'xiaowu.apk'
    return reply.type('application/vnd.android.package-archive')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(file.createReadStream())
  })
}
