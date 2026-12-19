export interface Milestone {
  id: number
  title: string
  day: string
  yearly: boolean
  nextDay: string
  daysUntil: number
  remind: boolean
}

export interface DashboardData {
  coverId?: string | null
  today: string
  togetherSince: string | null
  daysTogether: number | null
  nextVisit: string | null
  visitDays: number | null
  milestones: Milestone[]
  quote: string | null
}
