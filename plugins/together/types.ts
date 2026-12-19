import type { JourneyState } from '../../src/shared/journey.js'

export interface Answer {
  day: string
  prompt: string
  ownAnswer: string | null
  partnerAnswer: string | null
  partnerAnswered: boolean
  ownReply?: string | null
  partnerReply?: string | null
}

export interface LetterDraft { title: string; text: string; openDay: string }
export interface Letter {
  id: string
  title: string
  authorId: number
  openDay: string
  openedAt: number | null
}
export type OpenLetter = Letter & { text: string }

export interface WishDraft { title: string; note: string; day: string | null; time?: string | null }
export type PlanReply = 'yes' | 'change' | 'pending'
export type PlanReminder = 0 | 30 | 120 | 1440
export interface PlanState {
  version: number
  mine: PlanReply
  partner: PlanReply
  reminder: PlanReminder | null
  journey?: JourneyState
}
export interface Wish extends WishDraft {
  id: string
  authorId: number
  completedAt: number | null
  plan?: PlanState
}

export interface TogetherSummary {
  lights?: { mine: boolean; partner: boolean }
  mealReady?: boolean
  mealChosen?: boolean
  today: string
  question: Answer
  readyLetters: number
  wishCount: number
  moments: { incoming: number; newReplies: number }
  nextPlan: { id?: string; title: string; day: string; time?: string | null; confirmed?: boolean; version?: number; journey?: JourneyState } | null
  planToAnswer?: { id: string; title: string; day: string; time: string | null } | null
}

export const momentKinds = ['good', 'listen', 'thanks', 'memory'] as const
export type MomentKind = typeof momentKinds[number]
export interface Moment {
  drawing?: string | null
  replyDrawing?: string | null
  id: string
  kind: MomentKind
  authorId: number
  text: string
  photoId: string | null
  createdAt: number
  response: string | null
  respondedAt: number | null
  seenAt: number | null
}
export interface Collection<T> { items: T[]; more: boolean }
export interface HutWish {
  id: string
  title: string
  detail: string
  authorId: number
  authorName: string
  createdAt: number
  voteCount: number
  voted: boolean
  progress?: 'queued' | 'verified' | 'published'
}
export interface NightReview { day: string; wishIds: string[]; createdAt: number }
export interface MealSelection {
  day: string
  mine: string | null
  partnerReady: boolean
  partner: string | null
  pick: string | null
}
export interface DailyRoutine {
  meal?: MealSelection
  day: string
  lights: { mine: boolean; partner: boolean }
  study: { mine: boolean; partner: boolean }
  reminderTime: string | null
}
export interface TogetherData extends TogetherSummary {
  history: Collection<Answer>
  letters: Collection<Letter>
  wishes: Collection<Wish>
}

export const sectionSize = 10
export const maxSectionSize = 1000
