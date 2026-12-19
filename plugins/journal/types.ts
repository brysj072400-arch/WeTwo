export const diaryMoods = ['sunny', 'warm', 'calm', 'low', 'tired'] as const
export type DiaryMood = typeof diaryMoods[number]

export interface SharedNote {
  id: string
  title: string
  content: string
  authorId: number
  authorName: string
  createdAt: number
  updatedAt: number
  pinned: boolean
}

export interface DiaryEntry {
  day: string
  title: string
  content: string
  mood: DiaryMood | null
  createdAt: number
  updatedAt: number
}

export interface Collection<T> {
  items: T[]
  more: boolean
}
