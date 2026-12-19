export const species = ['cat', 'rabbit', 'fox'] as const
export type Species = typeof species[number]
export const careKinds = ['treat', 'cuddle', 'story'] as const
export type CareKind = typeof careKinds[number]
export const petOutfits = ['plain', 'bandana', 'bow', 'flower'] as const
export type PetOutfit = typeof petOutfits[number]

export interface PetProfile {
  name: string
  species: Species
  adoptedAt: number
  outfit?: PetOutfit
}
export interface CareEvent {
  day: string
  authorId: number
  authorName: string
  action: CareKind
  createdAt: number
}
export interface PetSnapshot {
  pet: PetProfile | null
  today: string
  growth: { points: number; stage: number; stageName: string; progress: number; remaining: number }
  todayCare: { authorId: number; action: CareKind }[]
  recentCare: CareEvent[]
}
