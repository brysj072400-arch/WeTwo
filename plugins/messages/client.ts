import { MessageCircle } from '@lucide/vue'
import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import { firstMessages } from './first-page.js'
import RecentMessages from './RecentMessages.vue'
import './outbox.js'

export default {
  pages: [{ path: '/messages', label: '留言', order: 10, icon: MessageCircle, component: () => import('./Messages.vue').then(module => module.default), prepare: firstMessages.prepare }],
  home: [{ area: 'details', order: 20, component: RecentMessages }],
} satisfies ClientPlugin
