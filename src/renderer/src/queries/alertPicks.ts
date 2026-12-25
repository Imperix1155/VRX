import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { AlertChoice, AlertPicks } from '@shared/alertPicks'
import type { Platform } from '@shared/types'
import { saveFriendsToList, useAccountList, type SaveFailure } from './accountLists'
import type { FriendAccount } from '../utils/friendKey'

/** The signed-in account's alert choices, or null or undefined until they are known. */
export function useAlertPicks(platform: Platform): AlertPicks | null | undefined {
  return useAccountList('alert-picks', platform, (account) => window.vrx.getAlertPicks(account))
    .data
}

/** Turns one choice on or off for these friends. Resolves to why main refused, or null. */
export function saveAlertPick(
  client: QueryClient,
  friends: readonly FriendAccount[],
  choice: AlertChoice,
  on: boolean
): Promise<SaveFailure | null> {
  return saveFriendsToList(client, 'alert-picks', friends, (request) =>
    window.vrx.setAlertPick({ ...request, choice, on })
  )
}

export interface FriendAlertEditor {
  picks: Record<Platform, AlertPicks | null | undefined>
  /** Every account's choices are known, and none is being saved. */
  isReady: boolean
  /** Why the last change was refused, until the next one. */
  failure: SaveFailure | null
  set: (choice: AlertChoice, on: boolean) => void
}

/** The alert choices of one friend, or of a linked person's accounts together. */
export function useFriendAlertEditor(friends: readonly FriendAccount[]): FriendAlertEditor {
  const client = useQueryClient()
  const picks = { vrchat: useAlertPicks('vrchat'), chilloutvr: useAlertPicks('chilloutvr') }
  const change = useMutation({
    // Another friend starts without this one's save and its answer.
    mutationKey: ['alert-picks', ...friends.map((friend) => friend.platformUserId)],
    mutationFn: ({ choice, on }: { choice: AlertChoice; on: boolean }) =>
      saveAlertPick(client, friends, choice, on)
  })
  return {
    picks,
    isReady: !change.isPending && friends.every(({ platform }) => picks[platform] != null),
    failure: change.data ?? null,
    set: (choice, on) => change.mutate({ choice, on })
  }
}
