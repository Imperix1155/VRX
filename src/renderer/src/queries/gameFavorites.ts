import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { ExploreWorld } from '@shared/explore'
import type {
  GameFavoriteKind,
  GameFavorites,
  GameFavoritesResult,
  GameFavoritesUnavailable,
  GameFavoriteWriteFailure
} from '@shared/gameFavorites'
import type { Platform } from '@shared/types'
import { useSettingsStore } from '../stores/settings'
import { signedInAccount, useSignedInAccount } from './auth'
import { friendKey } from '../utils/friendKey'

/** Prefix key for every account's game favorites on one platform (boundary clearing). */
export function gameFavoritesPlatformKey(
  platform: Platform
): readonly ['game-favorites', Platform] {
  return ['game-favorites', platform] as const
}

function gameFavoritesKey(
  platform: Platform,
  accountId: string | null
): readonly ['game-favorites', Platform, string | null] {
  return ['game-favorites', platform, accountId] as const
}

/**
 * A Refresh press: main reads the account again once its cooldown passed,
 * and otherwise answers from memory. The list keeps what it had on a failure.
 */
export async function refreshGameFavorites(client: QueryClient, platform: Platform): Promise<void> {
  const accountId = signedInAccount(client, platform)
  if (accountId === null) return
  try {
    const next = await window.vrx.getGameFavorites({ platform, accountId, refresh: true })
    const key = gameFavoritesKey(platform, accountId)
    const before = client.getQueryData<GameFavoritesResult>(key)
    // A refused Refresh (the cooldown, a busy line) never hides what shows.
    if (next.state !== 'ready' && before?.state === 'ready') return
    client.setQueryData(key, next)
  } catch {
    // The press can be tried again.
  }
}

export interface GameFavoritesState {
  /** `loading` until the first answer; `hidden` while signed out. */
  state: 'loading' | 'hidden' | 'ready' | GameFavoritesUnavailable
  favorites: GameFavorites | null
  /** A Refresh press: main reads the account again after its cooldown. */
  refresh: () => Promise<void>
  /**
   * Asks main again without a platform request (it answers from memory), so
   * the favorite worlds get fresh Explore references. Resolves to the list.
   */
  reread: () => Promise<readonly ExploreWorld[]>
}

/**
 * The favorites in the signed-in user's own account on one platform. Main
 * reads the account once per sign-in and answers from memory after that, so
 * this never polls; Settings → Use my game favorites turns it off.
 */
export function useGameFavorites(
  platform: Platform,
  { enabled = true, rereadOnShow = false }: { enabled?: boolean; rereadOnShow?: boolean } = {}
): GameFavoritesState {
  const client = useQueryClient()
  const accountId = useSignedInAccount(platform)
  const on = useSettingsStore((s) => s.settings.useGameFavorites) === true
  const query = useQuery({
    queryKey: gameFavoritesKey(platform, accountId),
    queryFn: () => window.vrx.getGameFavorites({ platform, accountId: accountId! }),
    enabled: accountId !== null && on && enabled,
    // Explore → Favorites asks again each time it shows, so its world
    // references are fresh. Main answers from memory (no platform request).
    refetchOnMount: rereadOnShow ? 'always' : true
  })
  const refresh = useCallback(() => refreshGameFavorites(client, platform), [client, platform])
  const live = accountId !== null && on
  const refetch = query.refetch
  const reread = useCallback(async (): Promise<readonly ExploreWorld[]> => {
    if (!live) return []
    const next = await refetch()
    return next.data?.state === 'ready' ? next.data.favorites.worldList : []
  }, [live, refetch])
  const data = live ? query.data : undefined
  return {
    state:
      accountId === null
        ? 'hidden'
        : !on
          ? 'off'
          : (data?.state ?? (query.isError ? 'unavailable' : 'loading')),
    favorites: data?.state === 'ready' ? data.favorites : null,
    refresh,
    reread
  }
}

/** Both platforms' friends in a game favorite group, each as a `friendKey`. */
export function useGameFavoriteFriendKeys(): ReadonlySet<string> {
  const vrc = useGameFavorites('vrchat').favorites?.friends
  const cvr = useGameFavorites('chilloutvr').favorites?.friends
  return useMemo(
    () =>
      new Set([
        ...Object.keys(vrc ?? {}).map((id) =>
          friendKey({ platform: 'vrchat', platformUserId: id })
        ),
        ...Object.keys(cvr ?? {}).map((id) =>
          friendKey({ platform: 'chilloutvr', platformUserId: id })
        )
      ]),
    [vrc, cvr]
  )
}

export type GameFavoriteTarget =
  | { platform: Platform; kind: 'friend'; friendId: string }
  | { platform: Platform; kind: 'world'; world: ExploreWorld }

function targetId(target: GameFavoriteTarget): string {
  return target.kind === 'friend' ? target.friendId : target.world.worldId
}

function bucket(kind: GameFavoriteKind): 'friends' | 'worlds' {
  return kind === 'friend' ? 'friends' : 'worlds'
}

/** The favorites with one item's groups replaced, counts and world list kept in step. */
function withGroups(
  favorites: GameFavorites,
  target: GameFavoriteTarget,
  groups: readonly string[]
): GameFavorites {
  const id = targetId(target)
  const field = bucket(target.kind)
  const before = favorites[field][id] ?? []
  const items = { ...favorites[field] }
  if (groups.length > 0) items[id] = [...groups]
  else delete items[id]
  const delta = (key: string): number =>
    (groups.includes(key) ? 1 : 0) - (before.includes(key) ? 1 : 0)
  const counted = favorites.groups[target.kind].map((group) => ({
    ...group,
    count: Math.max(0, group.count + delta(group.key))
  }))
  let worldList = favorites.worldList
  if (target.kind === 'world') {
    // A new favorite goes first, as in main; one already listed keeps its place.
    const listed = worldList.some((world) => world.worldId === id)
    if (groups.length === 0) worldList = worldList.filter((world) => world.worldId !== id)
    else if (!listed) worldList = [target.world, ...worldList]
  }
  return {
    ...favorites,
    [field]: items,
    groups: { ...favorites.groups, [target.kind]: counted },
    worldList
  }
}

/**
 * Put a friend or world in one of the account's own favorite groups, or take
 * it out. One press is one write in main, which can take a few seconds, so
 * the change shows at once and rolls back if main refuses it. Resolves to the
 * failure reason, or null.
 */
export async function setGameFavorite(
  client: QueryClient,
  target: GameFavoriteTarget,
  groupKey: string,
  on: boolean
): Promise<GameFavoriteWriteFailure | null> {
  const { platform } = target
  const accountId = signedInAccount(client, platform)
  if (accountId === null) return 'not-authenticated'
  const queryKey = gameFavoritesKey(platform, accountId)
  const known = client.getQueryData<GameFavoritesResult>(queryKey)
  if (known?.state !== 'ready') return 'stale'
  const show = (groups: readonly string[]): void => {
    client.setQueryData<GameFavoritesResult>(queryKey, (shown) =>
      shown?.state === 'ready'
        ? { ...shown, favorites: withGroups(shown.favorites, target, groups) }
        : shown
    )
  }
  const before = known.favorites[bucket(target.kind)][targetId(target)] ?? []
  const others = before.filter((key) => key !== groupKey)
  await client.cancelQueries({ queryKey })
  show(on ? [...others, groupKey] : others)
  const item =
    target.kind === 'friend'
      ? { kind: target.kind, friendId: target.friendId }
      : { kind: target.kind, worldRef: target.world.worldRef }
  const result = await window.vrx
    .setGameFavorite({ platform, accountId, groupKey, on, ...item })
    .catch(() => ({ ok: false, reason: 'invalid' }) as const)
  show(result.ok ? result.groups : before)
  return result.ok ? null : result.reason
}
