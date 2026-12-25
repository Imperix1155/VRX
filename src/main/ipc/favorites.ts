import { ipcMain } from 'electron'
import { z } from 'zod'
import type { IpcInvoke } from '@shared/ipc'
import type { ExploreWorld } from '@shared/explore'
import type { Platform } from '@shared/types'
import type { ExploreWorldEvidence } from '../services/adapters/ExploreAdapter'
import type { FavoriteWorld, Favorites } from '../services/favorites'
import { account, friendIds, platformId } from './schemas'
import { isTrustedIpcSender } from './security'

const listRequest = z.strictObject(account)
const friendsRequest = z.strictObject({ ...account, friendIds, on: z.boolean() })
const worldRequest = z.discriminatedUnion('on', [
  z.strictObject({ ...account, on: z.literal(true), worldRef: z.string().min(1).max(128) }),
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
  ipcMain.handle('get-favorite-friends', (event, req: IpcInvoke['get-favorite-friends']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = listRequest.safeParse(req)
    if (!parsed.success) throw new Error('Invalid get-favorite-friends request')
    return favorites.listFriends(parsed.data)
  })

  ipcMain.handle('set-favorite-friend', (event, req: IpcInvoke['set-favorite-friend']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = friendsRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    return favorites.setFriends(parsed.data, parsed.data.friendIds, parsed.data.on)
  })

  ipcMain.handle('get-favorite-worlds', (event, req: IpcInvoke['get-favorite-worlds']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = listRequest.safeParse(req)
    if (!parsed.success) throw new Error('Invalid get-favorite-worlds request')
    const { platform } = parsed.data
    const worlds = favorites.listWorlds(parsed.data)
    return (
      worlds &&
      explore.adoptWorlds(
        platform,
        worlds.map((world, index) => asEvidence(platform, world, index))
      )
    )
  })

  ipcMain.handle('set-favorite-world', (event, req: IpcInvoke['set-favorite-world']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = worldRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    const request = parsed.data
    if (!request.on) return favorites.removeWorld(request, request.worldId)
    const evidence = explore.worldEvidence(request.platform, request.worldRef)
    // An expired reference is a stale view; the renderer reads again.
    if (evidence === null || evidence.platform !== request.platform) {
      return { ok: false, reason: 'stale' }
    }
    return favorites.addWorld(request, evidence)
  })
}
