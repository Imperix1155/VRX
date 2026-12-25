/**
 * What main keeps on this computer for the signed-in account: stars and alert
 * choices. Only VRX changes it, so it is read once, and again after a change.
 */
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import {
  PLATFORMS,
  type AccountRef,
  type AccountSaveResult,
  type Friend,
  type Platform
} from '@shared/types'
import { signedInAccount, useSignedInAccount } from './auth'
import { askAgain } from './queryClient'

type ListName = 'alert-picks' | 'favorite-friends' | 'favorite-worlds'
export type SaveFailure = Extract<AccountSaveResult, { ok: false }>['reason']

/** A friend, or one account of a linked person. */
export type FriendAccount = Pick<Friend, 'platform' | 'platformUserId'>

/**
 * Null when main says the account is not signed in. `enabled` lets a page read
 * only while it shows the list, `rereadOnShow` reads again each time it does.
 */
export function useAccountList<List>(
  name: ListName,
  platform: Platform,
  read: (account: AccountRef) => Promise<List | null>,
  { enabled = true, rereadOnShow = false }: { enabled?: boolean; rereadOnShow?: boolean } = {}
): UseQueryResult<List | null, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: [name, platform, accountId],
    queryFn: () => read({ platform, accountId: accountId! }),
    enabled: accountId !== null && enabled,
    staleTime: Infinity,
    refetchOnMount: rereadOnShow ? 'always' : true,
    networkMode: 'always'
  })
}

/**
 * Saves a change to a list of the signed-in account. The list is read again
 * either way, so the window shows what main kept. Resolves to why the change
 * was refused, or null.
 */
export async function saveToList(
  client: QueryClient,
  name: ListName,
  platform: Platform,
  save: (account: AccountRef) => Promise<AccountSaveResult>
): Promise<SaveFailure | null> {
  const accountId = signedInAccount(client, platform)
  if (accountId === null) return 'stale'
  const result = await save({ platform, accountId }).catch(
    () => ({ ok: false, reason: 'invalid' }) as const
  )
  await askAgain(client, [name, platform, accountId])
  return result.ok ? null : result.reason
}

/** The same for friends, or all accounts of a linked person: one save per
 *  platform, and a refusal on one does not stop the other. */
export async function saveFriendsToList(
  client: QueryClient,
  name: ListName,
  friends: readonly FriendAccount[],
  save: (request: AccountRef & { friendIds: string[] }) => Promise<AccountSaveResult>
): Promise<SaveFailure | null> {
  const idsOn = (platform: Platform): string[] =>
    friends.filter((friend) => friend.platform === platform).map((friend) => friend.platformUserId)
  const failures = await Promise.all(
    PLATFORMS.filter((platform) => idsOn(platform).length > 0).map((platform) =>
      saveToList(client, name, platform, (account) =>
        save({ ...account, friendIds: idsOn(platform) })
      )
    )
  )
  return failures.find((failure) => failure !== null) ?? null
}
