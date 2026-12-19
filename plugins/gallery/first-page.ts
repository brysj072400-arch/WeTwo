import { firstPage } from '../../src/client/lib/first-page.js'
import type { PhotoList } from './types.js'

export const photoListPath = '/api/gallery/?offset=0'
export const firstPhotos = firstPage<PhotoList>(photoListPath, 'gallery')
