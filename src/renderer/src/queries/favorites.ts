import { useCallback, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { IpcInvoke } from '@shared/ipc'
import type { ExploreWorld } from '@shared/explore'
import { PLATFORMS, type AccountSaveResult, type Friend, type Platform } from '@shared/types'
import { signedInAccount, useSignedInAccount } from './auth'
import { saveShown } from './queryClient'

type FavoriteFriends = IpcInvoke['get-favorite-friends']['res']
type FavoriteWorlds = IpcInvoke['get-favorite-worlds']['res']
export type FavoriteSaveFailure = Extract<AccountSaveResult, { ok: false }>['reason']

const NO_FRIENDS: FavoriteFriends = { friendIds: [] }
const NO_WORLDS: FavoriteWorlds = { worlds: [] }

function friendsKey(
  platform: Platform,
  accountId: string | null
): readonly ['favorite-friends', Platform, string | null] {
  return ['favorite-friends', platform, accountId] as const
}

function worldsKey(
  platform: Platform,
  accountId: string | null
): readonly ['favorite-worlds', Platform, string | null] {
  return ['favorite-worlds', platform, accountId] as const
}

async function fetchFriends(
  platform: Platform,
  accountId: string | null
): Promise<FavoriteFriends> {
  const result = await window.vrx.getFavoriteFriends({ platform })
  // An account swap can land between the key and the reply. Never keep
  // another account's stars or revision under this account's key.
  return result.revision?.platformAccountId === accountId ? result : NO_FRIENDS
}

async function fetchWorlds(platform: Platform, accountId: string | null): Promise<FavoriteWorlds> {
  const result = await window.vrx.getFavoriteWorlds({ platform })
  return result.revision?.platformAccountId === accountId ? result : NO_WORLDS
}

/**
 * The signed-in account's favorite friends on one platform. Local data that
 * only VRX writes, so it never goes stale on its own; the identity boundary
 * in useLiveFriendEvents clears it and the account id keys it.
 */
export function useFavoriteFriends(platform: Platform): {
  accountId: string | null
  favorites: ReadonlySet<string>
  writable: boolean
} {
  const accountId = useSignedInAccount(platform)
  const { data } = useQuery({
    queryKey: friendsKey(platform, accountId),
    queryFn: () => fetchFriends(platform, accountId),
    enabled: accountId !== null,
    staleTime: Infinity,
    networkMode: 'always'
  })
  const ids = data?.friendIds
  const favorites = useMemo(() => new Set(ids ?? []), [ids])
  return { accountId, favorites, writable: data?.revision !== undefined }
}

/** Both platforms' favorite friends as `platform:friendId` keys. */
export function useFavoriteFriendKeys(): ReadonlySet<string> {
  const vrc = useFavoriteFriends('vrchat').favorites
  const cvr = useFavoriteFriends('chilloutvr').favorites
  return useMemo(
    () =>
      new Set([
        ...[...vrc].map((id) => `vrchat:${id}`),
        ...[...cvr].map((id) => `chilloutvr:${id}`)
      ]),
    [vrc, cvr]
  )
}

/** Whether any of these accounts is starred (a linked person is one star). */
export function isFavoriteAccount(
  keys: ReadonlySet<string>,
  accounts: readonly Pick<Friend, 'platform' | 'platformUserId'>[]
): boolean {
  return accounts.some((account) => keys.has(`${account.platform}:${account.platformUserId}`))
}

/**
 * Star or unstar a friend, or every account of a linked person together.
 * Resolves to the failure reason, or null (`saveShown`).
 */
export function useSetFavoriteFriends(): (
  accounts: readonly Pick<Friend, 'platform' | 'platformUserId'>[],
  favorite: boolean
) => Promise<FavoriteSaveFailure | null> {
  const client = useQueryClient()
  return useCallback(
    async (accounts, favorite) => {
      let failure: FavoriteSaveFailure | null = null
      for (const platform of PLATFORMS) {
        const friendIds = accounts
          .filter((account) => account.platform === platform)
          .map((account) => account.platformUserId)
        if (friendIds.length === 0) continue
        const key = friendsKey(platform, signedInAccount(client, platform))
        const revision = client.getQueryData<FavoriteFriends>(key)?.revision
        const reason =
          revision === undefined
            ? 'not-authenticated'
            : await saveShown(
                client,
                key,
                (shown: FavoriteFriends) => {
                  const others = shown.friendIds.filter((id) => !friendIds.includes(id))
                  return { ...shown, friendIds: favorite ? [...others, ...friendIds] : others }
                },
                () => window.vrx.setFavoriteFriend({ platform, friendIds, favorite, revision })
              )
        failure ??= reason
      }
      return failure
    },
    [client]
  )
}

/**
 * The signed-in account's favorite worlds on one platform, newest first, with
 * references main issued for the shared world sheet. Reading them makes no
 * platform request. `enabled` lets a page read them only while it shows them.
 */
export function useFavoriteWorlds(
  platform: Platform,
  { enabled = true, rereadOnShow = false }: { enabled?: boolean; rereadOnShow?: boolean } = {}
): {
  accountId: string | null
  worlds: readonly ExploreWorld[]
  ids: ReadonlySet<string>
  writable: boolean
  isLoading: boolean
  /** The read failed: the list is not known to be empty. */
  isError: boolean
  refetch: () => Promise<readonly ExploreWorld[]>
} {
  const accountId = useSignedInAccount(platform)
  const reads = accountId !== null && enabled
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: worldsKey(platform, accountId),
    queryFn: () => fetchWorlds(platform, accountId),
    enabled: reads,
    staleTime: Infinity,
    // The Favorites list reads again each time it shows, so its world
    // references are fresh (a local read; no platform request).
    refetchOnMount: rereadOnShow ? 'always' : true,
    networkMode: 'always'
  })
  const worlds = data?.worlds ?? NO_WORLDS.worlds
  const ids = useMemo(() => new Set(worlds.map((world) => world.worldId)), [worlds])
  const reread = useCallback(async () => (await refetch()).data?.worlds ?? [], [refetch])
  return {
    accountId,
    worlds,
    ids,
    writable: data?.revision !== undefined,
    isLoading: reads && isPending,
    isError: reads && isError,
    refetch: reread
  }
}

/**
 * Star a world (by the reference on its sheet) or unstar it. Main stores the
 * name and picture from its own record. Resolves to the failure reason, or
 * null (`saveShown`).
 */
export function useSetFavoriteWorld(): (
  world: ExploreWorld,
  favorite: boolean
) => Promise<FavoriteSaveFailure | null> {
  const client = useQueryClient()
  return useCallback(
    async (world, favorite) => {
      const { platform, worldId, worldRef } = world
      const accountId = signedInAccount(client, platform)
      if (accountId === null) return 'not-authenticated'
      const key = worldsKey(platform, accountId)
      let list: FavoriteWorlds
      try {
        // The star can be pressed before the list was ever read. A failed read
        // (a rate-limited bridge) is a refused change, never a throw, so the
        // star stays pressable.
        list = await client.fetchQuery({
          queryKey: key,
          queryFn: () => fetchWorlds(platform, accountId),
          staleTime: Infinity,
          retry: false
        })
      } catch {
        return 'invalid'
      }
      const { revision } = list
      if (revision === undefined) return 'not-authenticated'
      return saveShown(
        client,
        key,
        (shown: FavoriteWorlds) => {
          const others = shown.worlds.filter((other) => other.worldId !== worldId)
          return { ...shown, worlds: favorite ? [world, ...others] : others }
        },
        () =>
          window.vrx.setFavoriteWorld(
            favorite
              ? { platform, favorite, worldRef, revision }
              : { platform, favorite, worldId, revision }
          )
      )
    },
    [client]
  )
}
