import { useMemo } from 'react'
import type { QueryClient, UseQueryResult } from '@tanstack/react-query'
import type { ExploreWorld } from '@shared/explore'
import type { Platform } from '@shared/types'
import { friendKey, type FriendAccount } from '../utils/friendKey'
import { saveFriendsToList, saveToList, useAccountList, type SaveFailure } from './accountLists'

/** The friends the signed-in account starred in VRX, or null or undefined until they are known. */
export function useFavoriteFriends(platform: Platform): string[] | null | undefined {
  return useAccountList('favorite-friends', platform, (account) =>
    window.vrx.getFavoriteFriends(account)
  ).data
}

/** Both platforms' favorite friends, each as a `friendKey`. */
export function useFavoriteFriendKeys(): ReadonlySet<string> {
  const vrc = useFavoriteFriends('vrchat')
  const cvr = useFavoriteFriends('chilloutvr')
  return useMemo(
    () =>
      new Set([
        ...(vrc ?? []).map((id) => friendKey({ platform: 'vrchat', platformUserId: id })),
        ...(cvr ?? []).map((id) => friendKey({ platform: 'chilloutvr', platformUserId: id }))
      ]),
    [vrc, cvr]
  )
}

/** Whether any of these accounts is starred (a linked person is one star). */
export function isFavoriteAccount(
  keys: ReadonlySet<string>,
  accounts: readonly FriendAccount[]
): boolean {
  return accounts.some((account) => keys.has(friendKey(account)))
}

/** Star or unstar a friend, or every account of a linked person together.
 *  Resolves to why main refused, or null. */
export function saveFavoriteFriends(
  client: QueryClient,
  friends: readonly FriendAccount[],
  on: boolean
): Promise<SaveFailure | null> {
  return saveFriendsToList(client, 'favorite-friends', friends, (request) =>
    window.vrx.setFavoriteFriend({ ...request, on })
  )
}

/**
 * The worlds the signed-in account starred in VRX, newest first, with
 * references main issued for the shared world sheet. Reading them makes no
 * platform request.
 */
export function useFavoriteWorlds(
  platform: Platform,
  options?: { enabled?: boolean; rereadOnShow?: boolean }
): UseQueryResult<ExploreWorld[] | null, Error> {
  return useAccountList(
    'favorite-worlds',
    platform,
    (account) => window.vrx.getFavoriteWorlds(account),
    options
  )
}

/** Star a world, by the reference on its sheet, or unstar it. Main keeps the
 *  name and picture it knows. Resolves to why main refused, or null. */
export function saveFavoriteWorld(
  client: QueryClient,
  { platform, worldId, worldRef }: ExploreWorld,
  on: boolean
): Promise<SaveFailure | null> {
  return saveToList(client, 'favorite-worlds', platform, (account) =>
    window.vrx.setFavoriteWorld({ ...account, ...(on ? { on, worldRef } : { on, worldId }) })
  )
}
