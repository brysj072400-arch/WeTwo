import { liveTopics } from './generated/plugins.js'

export type Identity = { id: number; handle: string; name: string }
export { liveTopics }
export type LiveTopic = typeof liveTopics[number]

export interface Theme {
  background: string
  surface: string
  ink: string
  muted: string
  accent: string
  soft: string
  border: string
  radius: number
  touchSize: number
  font: 'system' | 'serif'
  shadow: 'gentle' | 'flat'
}

export interface Bootstrap {
  app: { name: string; timezone: string; welcome: string }
  theme: Theme
  user: Identity | null
  partner: Identity | null
  csrf: string | null
  setupNeeded: boolean
  plugins: { id: string; options: Record<string, unknown> }[]
  moduleCatalog: { id: string; name: string; serviceEnabled: boolean }[]
  hiddenModules: string[]
  backgrounds: Record<string, string>
}

export interface AndroidRelease {
  versionName: string
  versionCode: number
  minSdk: number
  notes: string
}

export const datePattern = '^\\d{4}-\\d{2}-\\d{2}$'

const dayFormats = new Map<string, Intl.DateTimeFormat>()
export function calendarDay(date: Date, timeZone: string): string {
  let format = dayFormats.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    dayFormats.set(timeZone, format)
  }
  const parts = format.formatToParts(date)
  return ['year', 'month', 'day'].map(part => parts.find(item => item.type === part)?.value).join('-')
}

export function dayNumber(day: string): number {
  return new Date(`${day}T00:00:00.000Z`).getTime() / 86_400_000
}

export function isCalendarDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}

