import { z } from 'zod'
import type { ExploreWorld } from '@shared/explore'
import type { Platform } from '@shared/types'
import type { ExploreWorldEvidence } from '../services/adapters/ExploreAdapter'
import type { FavoriteWorld, Favorites } from '../services/favorites'
import { handle } from './handle'
import { account, exploreRef, friendIds, platformId } from './schemas'

const accountRequest = z.strictObject(account)
const friendsRequest = z.strictObject({ ...account, friendIds, on: z.boolean() })
const worldRequest = z.discriminatedUnion('on', [
  z.strictObject({ ...account, on: z.literal(true), worldRef: exploreRef }),
  z.strictObject({ ...account, on: z.literal(false), worldId: platformId })
])

/** The two Explore calls favorites need, so tests can stand in for the service. */
export interface FavoriteWorldsExplore {
  adoptWorlds(platform: Platform, evidence: readonly ExploreWorldEvidence[]): ExploreWorld[]
  worldEvidence(platform: Platform, worldRef: string): ExploreWorldEvidence | null
}

/** A stored favorite as Explore evidence. Counts are unknown until its sheet reads it. */
function asEvidence(platform: Platform, world: FavoriteWorld, index: number): ExploreWorldEvidence {
  return {
    platform,
    worldId: world.worldId,
    name: world.name,
    thumbnailUrl: world.thumbnailUrl,
    activity: { state: 'unknown', value: null, source: 'unknown' },
    visibleRoomCount: { state: 'unknown', value: null, source: 'unknown' },
    popularity: null,
    sourceOrder: index
  }
}

/**
 * Favorite friends and worlds. Local to VRX: nothing here reaches a platform.
 * World stars take main's own Explore reference, never a renderer-named
 * picture, and listing favorites only issues references (no request).
 */
export function registerFavoritesHandlers(
  favorites: Favorites,
  explore: FavoriteWorldsExplore
): void {
  handle('get-favorite-friends', accountRequest, (asked) => favorites.listFriends(asked))

  handle('set-favorite-friend', friendsRequest, ({ friendIds, on, ...asked }) =>
    favorites.setFriends(asked, friendIds, on)
  )

  handle('get-favorite-worlds', accountRequest, (asked) => {
    const worlds = favorites.listWorlds(asked)
    return (
      worlds &&
      explore.adoptWorlds(
        asked.platform,
        worlds.map((world, index) => asEvidence(asked.platform, world, index))
      )
    )
  })

  handle('set-favorite-world', worldRequest, (request) => {
    if (!request.on) return favorites.removeWorld(request, request.worldId)
    const evidence = explore.worldEvidence(request.platform, request.worldRef)
    // An expired reference is a stale view; the renderer reads again.
    if (evidence === null || evidence.platform !== request.platform) {
      return { ok: false, reason: 'stale' }
    }
    return favorites.addWorld(request, evidence)
  })
}
