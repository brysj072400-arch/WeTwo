import { BookHeart } from '@lucide/vue'
import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import HomeJournal from './HomeJournal.vue'

export default {
  pages: [{ path: '/journal', label: '小本子', order: 15, secondary: true, icon: BookHeart,
    component: () => import('./JournalPage.vue').then(module => module.default) }],
  home: [{ area: 'quick', order: 20, component: HomeJournal }],
} satisfies ClientPlugin
