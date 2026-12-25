import type { AccountRef, AccountSaveResult } from '@shared/types'
import { FAVORITE_WORLD_NAME_MAX } from '@shared/favorites'
import { withIds, type SocialData, type SocialStore } from './socialStore'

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
    private readonly socialStore: SocialStore,
    private readonly clock: () => number = () => Date.now()
  ) {}

  /** The account's favorite friends, or null while it is not signed in. */
  listFriends(account: AccountRef): string[] | null {
    const saved = this.socialStore.read(account, 'favorites')
    return saved && Object.keys(saved)
  }

  /** Star or unstar one or more friends in one write. */
  setFriends(account: AccountRef, friendIds: readonly string[], on: boolean): AccountSaveResult {
    return this.socialStore.update(account, 'favorites', (saved) => withIds(saved, friendIds, on))
  }

  /** The account's favorite worlds, newest first, or null while it is not signed in. */
  listWorlds(account: AccountRef): FavoriteWorld[] | null {
    const saved = this.socialStore.read(account, 'favoriteWorlds')
    return (
      saved &&
      Object.entries(saved)
        .map(([worldId, record]) => ({ worldId, ...record }))
        .sort((a, b) => b.addedAt - a.addedAt || a.worldId.localeCompare(b.worldId))
    )
  }

  /** Star a world from what main already knows about it (its own Explore record). */
  addWorld(
    account: AccountRef,
    { worldId, name, thumbnailUrl }: { worldId: string; name: string; thumbnailUrl: string | null }
  ): AccountSaveResult {
    return this.socialStore.update(account, 'favoriteWorlds', (saved) => ({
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
  removeWorld(account: AccountRef, worldId: string): AccountSaveResult {
    return this.socialStore.update(account, 'favoriteWorlds', (saved) => {
      const next = { ...saved }
      delete next[worldId]
      return next
    })
  }
}
