import { Images } from '@lucide/vue'
import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import { firstPhotos } from './first-page.js'
import HomeMemory from './HomeMemory.vue'

export default {
  pages: [{ path: '/gallery', label: '相册', order: 20, icon: Images, component: () => import('./Gallery.vue').then(module => module.default), prepare: firstPhotos.prepare }],
  home: [{ area: 'quick', placement: 'together', order: 11, component: HomeMemory }],
} satisfies ClientPlugin
