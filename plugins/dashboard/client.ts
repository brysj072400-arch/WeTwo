import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import Hero from './Hero.vue'
import NextVisit from './NextVisit.vue'
import Milestones from './Milestones.vue'
import Quote from './Quote.vue'

export default {
  home: [
    { area: 'hero', order: 10, component: Hero },
    { area: 'quick', placement: 'together', order: 10, component: NextVisit },
    { area: 'details', placement: 'together', order: 10, component: Milestones },
    { area: 'footer', order: 10, component: Quote },
  ],
} satisfies ClientPlugin
