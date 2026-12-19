import { SlidersHorizontal } from '@lucide/vue'
import type { ClientPlugin } from '../../src/client/lib/plugins.js'

export default {
  pages: [{ path: '/settings', label: '设置', order: 90, secondary: true, icon: SlidersHorizontal, component: () => import('./Preferences.vue').then(module => module.default) }],
} satisfies ClientPlugin
