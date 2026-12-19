import type { DatabaseSync } from 'node:sqlite'
import { calendarDay } from '../../src/shared/protocol.js'
import type { NightReview } from '../together/types.js'

export function buildNightlyReview(db: DatabaseSync, timezone: string, at = Date.now(), completed: readonly string[] = []): { review: NightReview; created: boolean } | undefined {
  const instant = new Date(at)
  const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
  if (localTime < '00:10') return undefined
  const day = calendarDay(instant, timezone)
  const existing = db.prepare('SELECT day, wish_ids AS wishIds, created_at AS createdAt FROM together_night_reviews WHERE day = ?').get(day)
  if (existing) return { review: { ...existing, wishIds: JSON.parse(String(existing.wishIds)) } as unknown as NightReview, created: false }

  const candidates = db.prepare(`WITH previouslyReviewed AS (
    SELECT entry.value AS id, max(review.day) AS last_day
    FROM together_night_reviews review, json_each(review.wish_ids) entry GROUP BY entry.value
  )
  SELECT w.id FROM together_hut_wishes w JOIN together_hut_wish_votes v ON v.wish_id = w.id
  LEFT JOIN previouslyReviewed history ON history.id = w.id
  WHERE w.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM json_each(?) done WHERE done.value = w.id)
  GROUP BY w.id HAVING count(v.user_id) = 2
  ORDER BY history.last_day ASC, w.created_at ASC, w.id ASC LIMIT 3`).all(JSON.stringify(completed))
  const wishIds = candidates.map(row => String(row.id))
  const inserted = db.prepare('INSERT OR IGNORE INTO together_night_reviews (day, wish_ids, created_at) VALUES (?, ?, ?)')
    .run(day, JSON.stringify(wishIds), at)
  const row = db.prepare('SELECT day, wish_ids AS wishIds, created_at AS createdAt FROM together_night_reviews WHERE day = ?').get(day)
  return { review: { ...row, wishIds: JSON.parse(String(row?.wishIds ?? '[]')) } as unknown as NightReview, created: Boolean(inserted.changes) }
}
