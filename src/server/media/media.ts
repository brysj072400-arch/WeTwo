import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { HttpError } from '../sdk.js'

export const photoId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export const extensions = ['jpeg', 'png', 'webp', 'heic', 'avif'] as const
export type Extension = typeof extensions[number]
export interface Sizes { previewPixels: number; thumbnailPixels: number }
export const maxPixels = 60_000_000
export const defaultSizes: Sizes = { previewPixels: 1800, thumbnailPixels: 640 }

export function mediaPaths(dataDir: string, id: string, extension: Extension) {
  if (!photoId.test(id) || !extensions.includes(extension)) throw new Error('媒体路径有误')
  return {
    original: join(dataDir, 'originals', `${id}.${extension}`),
    preview: join(dataDir, 'previews', `${id}.webp`),
    thumb: join(dataDir, 'thumbs', `${id}.webp`),
  }
}

export async function prepareMediaDirs(dataDir: string): Promise<void> {
  await Promise.all(['originals', 'previews', 'thumbs'].map(name => mkdir(join(dataDir, name), { recursive: true })))
}

function decodeHeic(bytes: Buffer, maxPreview: number): Promise<Buffer> {
  const worker = new Worker(new URL('./heif-worker.js', import.meta.url), { workerData: { bytes, maxPixels, maxPreview }, execArgv: [] })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      void worker.terminate()
      reject(new Error('照片处理时间过长'))
    }, 30_000)
    worker.once('message', (output: Uint8Array) => { clearTimeout(timer); resolve(Buffer.from(output)) })
    worker.once('error', error => { clearTimeout(timer); reject(error) })
    worker.once('exit', () => { clearTimeout(timer); reject(new Error('照片解码提前结束')) })
  })
}

export async function renderPreviews(input: Buffer, sizes: Sizes) {
  try {
    const options = { limitInputPixels: maxPixels, failOn: 'error' as const }
    const metadata = await sharp(input, options).metadata()
    const { width, height } = metadata
    if (!width || !height || width * height > maxPixels) throw new HttpError(413, '照片像素超过 6000 万')
    const format = metadata.format === 'heif' ? (metadata.compression === 'hevc' ? 'heic' : 'avif') : metadata.format
    if (!extensions.includes(format as Extension)) throw new HttpError(415, '请选择 JPEG、PNG、WebP、AVIF 或 HEIC 照片')
    if (metadata.pages && metadata.pages > 1) throw new HttpError(415, '请选择一张静态照片')
    const source = format === 'heic' ? await decodeHeic(input, sizes.previewPixels) : input
    const image = sharp(source, options).autoOrient()
    const preview = await image.clone().resize({ width: sizes.previewPixels, height: sizes.previewPixels, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 }).toBuffer({ resolveWithObject: true })
    const thumbnail = await image.resize({ width: sizes.thumbnailPixels, height: sizes.thumbnailPixels, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 }).toBuffer()
    return { extension: format as Extension, preview: preview.data, thumbnail, width: preview.info.width, height: preview.info.height }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(415, '这张照片无法解码，请尝试 JPEG 或 PNG')
  }
}

export async function rebuildPreviews(dataDir: string, id: string, extension: Extension, sizes: Sizes) {
  const file = mediaPaths(dataDir, id, extension)
  const images = await renderPreviews(await readFile(file.original), sizes)
  if (images.extension !== extension) throw new Error('照片内容与备份清单不一致')
  await Promise.all([writeFile(file.preview, images.preview, { flag: 'wx' }), writeFile(file.thumb, images.thumbnail, { flag: 'wx' })])
  return { width: images.width, height: images.height, derivativeBytes: images.preview.length + images.thumbnail.length }
}

export async function removeMedia(paths: ReturnType<typeof mediaPaths>): Promise<void> {
  await Promise.all(Object.values(paths).map(path => unlink(path).catch(error => {
    if (error?.code !== 'ENOENT') throw error
  })))
}
