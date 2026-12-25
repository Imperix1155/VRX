import type { GameFavoriteGroup, GameFavoriteKind } from '@shared/gameFavorites'
import type { Platform } from '@shared/types'
import type { ExploreWorldEvidence } from './ExploreAdapter'
import type { RequestPriority } from './ApiAdmissionController'
import type { LeasedAdapter } from './IPlatformAdapter'
import { isUserId, isWorldId } from '@shared/platformIds'

/** One group an item sits in. `entryId` is VRChat's favorite record id. */
export interface GameFavoriteMembership {
  key: string
  entryId: string | null
}

/** A group as the platform describes it; VRX counts what is in it. */
export type GameFavoriteGroupInfo = Omit<GameFavoriteGroup, 'count'>

/** One sign-in's read of the account's favorites. */
export interface GameFavoritesRead {
  oneGroupPerItem: boolean
  groups: Record<GameFavoriteKind, GameFavoriteGroupInfo[]>
  /** Null on ChilloutVR: its friends' categories come with the roster
   *  (`friendFavoriteGroups`). */
  friends: Map<string, GameFavoriteMembership[]> | null
  worlds: Map<string, GameFavoriteMembership[]>
  /** Favorite worlds as Explore evidence, in the game's order. */
  worldEvidence: ExploreWorldEvidence[]
}

export interface GameFavoriteChange {
  kind: GameFavoriteKind
  /** The friend's or world's platform id; the service checked its shape. */
  id: string
  group: GameFavoriteGroupInfo
  on: boolean
  /** What VRX knows the item sits in now. */
  current: readonly GameFavoriteMembership[]
  /** Every group of this kind (ChilloutVR keeps only these on a write). */
  groups: readonly GameFavoriteGroupInfo[]
}

/**
 * Main-only access to the favorites in the signed-in user's own account. Kept
 * apart from the read-only adapters because it writes. Every write follows a
 * press, waits in the platform's shared admission line, and is never resent.
 */
export interface GameFavoritesAdapter extends LeasedAdapter {
  /** Automatic reads wait behind the user's own presses (`background`). */
  readGameFavorites(lease: AbortSignal, priority?: RequestPriority): Promise<GameFavoritesRead>
  /** Send the one write. Returns the item's groups after it. */
  writeGameFavorite(
    change: GameFavoriteChange,
    lease: AbortSignal
  ): Promise<GameFavoriteMembership[]>
  /**
   * ChilloutVR only: friend id → categories, live from the roster and VRX's
   * own writes, so a friend list read after the favorites read still counts.
   */
  friendFavoriteGroups?(): ReadonlyMap<string, readonly string[]>
}

/** Shape check for an item id, so nothing else can reach a request path. */
export function isGameFavoriteId(
  platform: Platform,
  kind: GameFavoriteKind,
  value: unknown
): value is string {
  return kind === 'friend' ? isUserId(platform, value) : isWorldId(platform, value)
}
