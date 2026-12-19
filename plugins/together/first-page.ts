import { firstPage } from '../../src/client/lib/first-page.js'
import type { TogetherData } from './types.js'

export const firstTogether = firstPage<TogetherData>('/api/together/', 'together')

export function isTogetherOverview(tab: unknown): boolean {
  return tab === 'question' || tab === 'letters' || tab === 'wishes'
}
