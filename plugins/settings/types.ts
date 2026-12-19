export const backgroundSections = [
  'today', 'question', 'letters', 'wishes', 'pet', 'gallery', 'memory', 'dashboard', 'messages', 'wall', 'journal',
] as const

export type BackgroundSection = typeof backgroundSections[number]
export type Backgrounds = Partial<Record<BackgroundSection, string>>

export { configurableModules } from '../../src/shared/generated/plugins.js'

export interface Preferences {
  backgrounds: Backgrounds
  hiddenModules: string[]
}

export const settingsRefreshEvent = 'xiaowu:settings-refresh'

