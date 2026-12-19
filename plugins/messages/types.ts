import type { JourneyRef } from '../../src/shared/journey.js'

export interface Message {
  journey?: JourneyRef & { title: string }
  id: number
  clientId?: string
  senderId: number
  text: string
  createdAt: number
  readAt: number | null
  editedAt: number | null
  deletedAt: number | null
  replyTo?: { id: number; senderId: number; text: string | null }
}
export interface MessageList { items: Message[]; hasMore: boolean; unread: number }
