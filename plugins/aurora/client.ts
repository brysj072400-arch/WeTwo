import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import Aurora from './Aurora.vue'

export default {
  home: [{ area: 'quick', placement: 'together', order: 2, component: Aurora }],
} satisfies ClientPlugin
