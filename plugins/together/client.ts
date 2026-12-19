import { CalendarHeart } from '@lucide/vue'
import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import TodayCard from './TodayCard.vue'
import { firstTogether, isTogetherOverview } from './first-page.js'
import './moment-outbox.js'

export default {
  pages: [{ path: '/together', label: '一起', order: 5, icon: CalendarHeart,
    component: () => import('./Together.vue').then(module => module.default),
    prepare: query => { if (isTogetherOverview(query.tab)) firstTogether.prepare() } }],
  home: [{ area: 'feature', order: 5, component: TodayCard }],
} satisfies ClientPlugin
