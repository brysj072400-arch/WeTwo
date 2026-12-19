import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
import sharp from 'sharp'

interface PixelData { data: Uint8ClampedArray; width: number; height: number }
interface HeifImage {
  get_width(): number
  get_height(): number
  display(data: PixelData, callback: (result: PixelData | null) => void): void
}
const { HeifDecoder } = createRequire(import.meta.url)('libheif-js/wasm-bundle.js') as { HeifDecoder: new () => { decode(buffer: Uint8Array): HeifImage[] } }
const { bytes, maxPixels, maxPreview } = workerData as { bytes: Uint8Array; maxPixels: number; maxPreview: number }
const [image] = new HeifDecoder().decode(bytes)
if (!image) throw new Error('这张 HEIC 照片无法解码')
const width = image.get_width()
const height = image.get_height()
if (!width || !height || width * height > maxPixels) throw new Error('照片像素超过限制')
const pixels = await new Promise<PixelData>((resolve, reject) => {
  image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, result => {
    if (result) resolve(result)
    else reject(new Error('这张 HEIC 照片无法解码'))
  })
})
const decoded = await sharp(Buffer.from(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength), { raw: { width, height, channels: 4 } })
  .resize({ width: maxPreview, height: maxPreview, fit: 'inside', withoutEnlargement: true })
  .webp({ quality: 88 }).toBuffer()
parentPort?.postMessage(decoded)
