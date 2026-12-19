import { PawPrint } from '@lucide/vue'
import type { ClientPlugin } from '../../src/client/lib/plugins.js'
import PetCard from './PetCard.vue'

export default {
  pages: [{ path: '/pet', label: '宠物', order: 12, icon: PawPrint, component: () => import('./Pet.vue').then(module => module.default) }],
  home: [{ area: 'quick', placement: 'together', order: 12, component: PetCard }],
} satisfies ClientPlugin
