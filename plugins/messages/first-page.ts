import { firstPage } from '../../src/client/lib/first-page.js'
import type { Message, MessageList } from './types.js'

export const firstMessages = firstPage<MessageList>('/api/messages/', 'messages')
export const recentMessages = firstPage<{ items: Message[]; unread: number }>('/api/messages/summary', 'messages')
