const compressionThreshold = 1.5 * 1024 * 1024
const maximumEdge = 2048

export async function preparePhoto(file: File): Promise<File> {
  const supported = /^image\/(jpeg|heic|heif)$/i.test(file.type)
    || (!file.type && /\.(jpe?g|heic|heif)$/i.test(file.name))
  if (file.size < compressionThreshold || !supported || !globalThis.createImageBitmap) return file

  const canvas = document.createElement('canvas')
  let image: ImageBitmap | undefined
  try {
    image = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, maximumEdge / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) return file
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const output = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84))
    if (!output || output.type !== 'image/jpeg' || output.size >= file.size * 0.9) return file
    return new File([output], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: output.type, lastModified: file.lastModified })
  } catch {
    return file
  } finally {
    image?.close()
    canvas.width = canvas.height = 0
  }
}
