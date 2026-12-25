import type { AccountRevision, AccountSaveResult, Platform } from '@shared/types'
import { FAVORITE_WORLD_NAME_MAX } from '@shared/favorites'
import type { AccountSession } from './accountSession'
import type { SocialData, SocialStore } from './socialStore'

/** A stored favorite world, newest first when listed. */
export type FavoriteWorld = SocialData<'favoriteWorlds'>[string] & { worldId: string }

/**
 * Favorite friends and worlds for each signed-in account (owner, 2026-11-01).
 * Stored only on this computer (`favorites` for friends, `favoriteWorlds` for
 * worlds); nothing is sent to a platform. A world keeps the name and picture
 * address VRX already had when it was starred, so the Favorites list shows
 * without asking the platform for anything.
 */
export class Favorites {
  constructor(
    private readonly accountSession: AccountSession,
    private readonly socialStore: SocialStore,
    private readonly clock: () => number = () => Date.now()
  ) {}

  /** The current account's favorite friends, or none with no revision while signed out. */
  listFriends(platform: Platform): { friendIds: string[]; revision?: AccountRevision } {
    const revision = this.accountSession.resolve(platform)
    if (revision === null) return { friendIds: [] }
    const saved = this.socialStore.read(platform, revision.platformAccountId, 'favorites')
    return { friendIds: Object.keys(saved), revision }
  }

  /** Star or unstar one or more friends in one write. */
  setFriends(
    platform: Platform,
    friendIds: readonly string[],
    favorite: boolean,
    revision: AccountRevision | undefined
  ): AccountSaveResult {
    return this.socialStore.update(platform, revision, 'favorites', (saved) => {
      const next = { ...saved }
      for (const id of friendIds) {
        if (favorite) next[id] = true
        else delete next[id]
      }
      return next
    })
  }

  /** The current account's favorite worlds, newest first. */
  listWorlds(platform: Platform): { worlds: FavoriteWorld[]; revision?: AccountRevision } {
    const revision = this.accountSession.resolve(platform)
    if (revision === null) return { worlds: [] }
    const saved = this.socialStore.read(platform, revision.platformAccountId, 'favoriteWorlds')
    const worlds = Object.entries(saved)
      .map(([worldId, record]) => ({ worldId, ...record }))
      .sort((a, b) => b.addedAt - a.addedAt || a.worldId.localeCompare(b.worldId))
    return { worlds, revision }
  }

  /** Star a world from what main already knows about it (its own Explore record). */
  addWorld(
    platform: Platform,
    world: { worldId: string; name: string; thumbnailUrl: string | null },
    revision: AccountRevision | undefined
  ): AccountSaveResult {
    const { worldId, name, thumbnailUrl } = world
    return this.socialStore.update(platform, revision, 'favoriteWorlds', (saved) => ({
      // Starring again keeps the first time.
      [worldId]: {
        name: name.slice(0, FAVORITE_WORLD_NAME_MAX),
        thumbnailUrl: thumbnailUrl !== null && thumbnailUrl.length <= 2_048 ? thumbnailUrl : null,
        addedAt: Math.max(0, Math.floor(this.clock()))
      },
      ...saved
    }))
  }

  /** Unstar a world by its id. Unstarring one that is not starred is fine. */
  removeWorld(
    platform: Platform,
    worldId: string,
    revision: AccountRevision | undefined
  ): AccountSaveResult {
    return this.socialStore.update(platform, revision, 'favoriteWorlds', (saved) => {
      const next = { ...saved }
      delete next[worldId]
      return next
    })
  }
}
