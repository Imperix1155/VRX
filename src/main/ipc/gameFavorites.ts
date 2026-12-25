import { ipcMain } from 'electron'
import { z } from 'zod'
import type { IpcInvoke } from '@shared/ipc'
import type { GameFavoritesResult } from '@shared/gameFavorites'
import type { AccountSession } from '../services/accountSession'
import type { GameFavoritesService } from '../services/gameFavorites'
import type { FavoriteWorldsExplore } from './favorites'
import { account, platformId } from './schemas'
import { isTrustedIpcSender } from './security'

const getRequest = z.strictObject({ ...account, refresh: z.boolean().optional() })
const group = { ...account, groupKey: z.string().min(1).max(160), on: z.boolean() }
const setRequest = z.discriminatedUnion('kind', [
  // The service checks the id against the platform.
  z.strictObject({ ...group, kind: z.literal('friend'), friendId: platformId }),
  z.strictObject({ ...group, kind: z.literal('world'), worldRef: z.string().min(1).max(128) })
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
  ipcMain.handle(
    'get-game-favorites',
    async (event, req: IpcInvoke['get-game-favorites']['req']): Promise<GameFavoritesResult> => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      const parsed = getRequest.safeParse(req)
      if (!parsed.success) throw new Error('Invalid get-game-favorites request')
      const { refresh, ...asked } = parsed.data
      if (!accountSession.has(asked)) return { state: 'not-authenticated' }
      const result = await service.get(asked.platform, refresh)
      if (result.state !== 'ready') return result
      const { worldEvidence, ...view } = result.view
      const worldList = explore.adoptWorlds(asked.platform, worldEvidence)
      return { state: 'ready', favorites: { ...view, worldList } }
    }
  )

  ipcMain.handle('set-game-favorite', (event, req: IpcInvoke['set-game-favorite']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = setRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    const request = parsed.data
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
