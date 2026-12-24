import { Snowflake } from '@lucide/vue'
import type { Season } from '../season.js'
import WinterScene from './WinterScene.vue'
import Snowfall from './Snowfall.vue'

export default {
  id: 'christmas', label: '圣诞', icon: Snowflake, night: true,
  scene: WinterScene, overlay: Snowfall,
  matches: (month, day) => month === 12 && day >= 24 && day <= 26,
  greeting: (month, day) => month === 12 && day === 24 ? '平安夜快乐' :
    month === 12 && day === 26 ? '冬日安好' : '圣诞快乐',
} satisfies Season
