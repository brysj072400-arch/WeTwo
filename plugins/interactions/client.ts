import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import Nudge from './Nudge.vue'
export default { home: [{ area: 'quick', placement: 'home', order: 1, component: Nudge }] } satisfies ClientPlugin
