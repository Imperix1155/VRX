import { z } from 'zod'
import { ACTIVITY_FILTERS, ACTIVITY_SEARCH_MAX_LENGTH } from '@shared/activity'
import { ACTIVITY_MAX_SAVED_ROWS } from '@shared/constants'
import type { History } from '../services/history'
import { handle } from './handle'
import { platform, platformId, platforms } from './schemas'

const filter = z.enum(ACTIVITY_FILTERS)
/** One friend, or a linked person's two accounts. */
const friends = z
  .array(z.strictObject({ platform, friendId: platformId }))
  .min(1)
  .max(2)
const moment = z.number().int()
const listRequest = z.strictObject({
  platforms,
  query: z
    .strictObject({
      text: z.string().trim().max(ACTIVITY_SEARCH_MAX_LENGTH).optional(),
      from: moment.optional(),
      to: moment.optional()
    })
    .optional(),
  count: z.number().int().min(1).max(ACTIVITY_MAX_SAVED_ROWS)
})
const activityRequest = listRequest.extend({ filter, friends: friends.optional() })
const visitRequest = z.strictObject({ platform, visitId: z.number().int().positive() })

/** Main owns the lists. A request names platforms and what to look for, and
 *  main reads it for the accounts signed in right now, never for one the
 *  renderer names. Clear names only what the page shows (one or two platforms
 *  and the Show kind), never an entry. */
export function registerActivityHandlers(history: History): void {
  handle('get-activity', activityRequest, (request) => history.activity.list(request))
  handle('get-friend-history', z.strictObject({ friends }), ({ friends }) =>
    friends.map(({ platform, friendId }) => history.friendFacts(platform, friendId))
  )
  handle('get-instance-visits', listRequest, (request) => history.rooms.list(request))
  handle('get-instance-visit-people', visitRequest, ({ platform, visitId }) =>
    history.rooms.people(platform, visitId)
  )
  handle('clear-instance-log', z.strictObject({ platforms }), ({ platforms }) =>
    history.clearRooms(platforms)
  )
  handle('clear-activity', z.strictObject({ platforms, filter }), ({ platforms, filter }) =>
    history.clearActivity(platforms, filter)
  )
}
