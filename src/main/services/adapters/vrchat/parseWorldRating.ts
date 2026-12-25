import { isWorldRatingValue, type WorldRating } from '@shared/worldRating'
import { PlatformDataError } from '../errors'
import { record } from '../replyFields'

/**
 * `GET`, `PUT` and `DELETE /worlds/{worldId}/rating` all answer
 * `{ value: "like" | "dislike" | null }`.
 */
export function parseWorldRating(value: unknown): WorldRating {
  const rating = record(value)?.value
  if (rating === null || isWorldRatingValue(rating)) return rating
  throw new PlatformDataError('Unreadable world rating')
}
