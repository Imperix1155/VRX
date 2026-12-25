import { z } from 'zod'
import type { AccountSession } from '../services/accountSession'
import type { GameFavoritesService } from '../services/gameFavorites'
import type { FavoriteWorldsExplore } from './favorites'
import { handle } from './handle'
import { account, exploreRef, platformId } from './schemas'

const readRequest = z.strictObject({ ...account, refresh: z.boolean().optional() })
const group = { ...account, groupKey: z.string().min(1).max(160), on: z.boolean() }
const changeRequest = z.discriminatedUnion('kind', [
  // The service checks the id against the platform.
  z.strictObject({ ...group, kind: z.literal('friend'), friendId: platformId }),
  z.strictObject({ ...group, kind: z.literal('world'), worldRef: exploreRef })
])

/**
 * The favorites in the user's own VRChat and ChilloutVR accounts. A world is
 * named by main's own Explore reference, never by a renderer-supplied id or
 * picture, and listing favorite worlds only issues references.
 */
export function registerGameFavoritesHandlers(
  service: GameFavoritesService,
  explore: FavoriteWorldsExplore,
  accountSession: AccountSession
): void {
  handle('get-game-favorites', readRequest, async ({ refresh, ...asked }) => {
    if (!accountSession.has(asked)) return { state: 'not-authenticated' }
    const result = await service.get(asked.platform, refresh)
    if (result.state !== 'ready') return result
    const { worldEvidence, ...view } = result.view
    const worldList = explore.adoptWorlds(asked.platform, worldEvidence)
    return { state: 'ready', favorites: { ...view, worldList } }
  })

  handle('set-game-favorite', changeRequest, (request) => {
    if (!accountSession.has(request)) return { ok: false, reason: 'stale' }
    const { platform, groupKey, on } = request
    if (request.kind === 'friend') {
      return service.set({ platform, kind: 'friend', id: request.friendId, groupKey, on })
    }
    const world = explore.worldEvidence(platform, request.worldRef)
    // An expired reference is a stale view; the renderer reads again.
    if (world === null || world.platform !== platform) return { ok: false, reason: 'stale' }
    return service.set({ platform, kind: 'world', id: world.worldId, groupKey, on, world })
  })
}
