import { z } from 'zod'
import { COMMUNITY_QUERY_MAX_LENGTH, WORLD_LISTS } from '@shared/community'
import type { CommunityService } from '../services/communityService'
import { handle } from './handle'
import { person, platform, platformRequest } from './schemas'

const personRequest = z.strictObject(person)
const refresh = z.boolean().optional()
// The service trims and checks the length again before anything is sent.
const searchRequest = z.strictObject({
  platform,
  query: z.string().max(COMMUNITY_QUERY_MAX_LENGTH * 4)
})
const listRequest = z.strictObject({ platform, list: z.enum(WORLD_LISTS), refresh })

/** Read-only lookups. The renderer names a platform and, at most, a person or
 *  search text; main owns every request, cache and world reference. */
export function registerCommunityHandlers(service: CommunityService): void {
  handle('get-profile', personRequest, ({ platform, userId }) =>
    service.getProfile(platform, userId)
  )
  handle('get-profile-worlds', personRequest, ({ platform, userId }) =>
    service.getProfileWorlds(platform, userId)
  )
  handle('get-profile-groups', personRequest, ({ platform, userId }) =>
    service.getProfileGroups(platform, userId)
  )
  handle('get-blocked', personRequest, ({ platform, userId }) =>
    service.getBlocked(platform, userId)
  )
  handle('search-community', searchRequest, ({ platform, query }) =>
    service.search(platform, query)
  )
  handle('get-world-list', listRequest, ({ platform, list, refresh }) =>
    service.getWorldList(platform, list, refresh)
  )
  handle('get-players-online', platformRequest, ({ platform }) =>
    service.getPlayersOnline(platform)
  )
  handle('get-my-groups', z.strictObject({ platform, refresh }), ({ platform, refresh }) =>
    service.getMyGroups(platform, refresh)
  )
}
