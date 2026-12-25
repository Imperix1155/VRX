import { useEffect } from 'react'
import {
  queryOptions,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult
} from '@tanstack/react-query'
import { create } from 'zustand'
import {
  matchesActivityFilter,
  type ActivityEntry,
  type ActivityFilter,
  type ActivityFriendRef,
  type ActivityPage,
  type ActivityPageRequest,
  type FriendHistoryFacts
} from '@shared/activity'
import type { Platform } from '@shared/types'
import { queryClient } from './queryClient'

/** Not persisted in the renderer: only the `friends` namespace survives a
 *  restart here (cache.ts). Main saves activity itself. */
export const activityKey = ['activity'] as const

/** One page of older saved activity, or of one friend's, straight from main.
 *  Local only: it reads this computer's history, never a platform. */
export async function fetchActivityPage(request: ActivityPageRequest): Promise<ActivityPage> {
  if (typeof window.vrx?.getActivityPage !== 'function') return { entries: [], hasMore: false }
  return window.vrx.getActivityPage(request)
}

/** What VRX has saved about a friendship (friends since, earlier names), for
 *  one friend or a linked person's two accounts. Local only. */
export async function fetchFriendHistory(
  friends: ActivityFriendRef[]
): Promise<FriendHistoryFacts[]> {
  if (typeof window.vrx?.getFriendHistory !== 'function') return []
  return window.vrx.getFriendHistory({ friends })
}

const useMoves = create<{ moves: number }>()(() => ({ moves: 0 }))

/** The list as it was last read, for the Friends list's Recent order only.
 *  Forgotten by `historyMoved`, so it never outlives its account. */
let lastRead: ActivityEntry[] | undefined

/** The newest activity main keeps per platform, newest first. Main pushes a change
 *  notice; this query never polls and reading it makes no platform request. */
const activityOptions = queryOptions({
  queryKey: activityKey,
  queryFn: async (): Promise<ActivityEntry[]> => {
    if (typeof window.vrx?.getActivity !== 'function') return []
    const { moves } = useMoves.getState()
    const entries = await window.vrx.getActivity()
    // A read from before the history moved is not the list to remember.
    if (useMoves.getState().moves === moves) lastRead = entries
    return entries
  },
  staleTime: Infinity,
  // Not kept once no view shows it: a list kept from before may hold rows a
  // Clear, a restore or a shorter Kept choice deleted since.
  gcTime: 0,
  retry: false,
  // Local IPC: never pause while the browser reports offline.
  networkMode: 'always'
})

const canReadActivity = (): boolean =>
  typeof window !== 'undefined' && typeof window.vrx?.getActivity === 'function'

export function useActivity(): UseQueryResult<ActivityEntry[], Error> {
  return useQuery({ ...activityOptions, enabled: canReadActivity() })
}

/** The same list for the Friends list's Recent order. It uses the shared
 *  client directly (like the favorites hooks) so the list renders without a
 *  provider, and reads nothing until `enabled`. Until that read answers, it
 *  gives the last one, so the page does not open in one order and jump to
 *  another. */
export function useActivityForFriendsOrder(
  enabled: boolean
): UseQueryResult<ActivityEntry[], Error> {
  return useQuery(
    {
      ...activityOptions,
      enabled: enabled && canReadActivity(),
      placeholderData: () => lastRead
    },
    queryClient
  )
}

/** Saved rows of any age went, came or changed owner: a Clear, a restore, an
 *  import, an account change. Every view that holds older rows starts over,
 *  whichever page is open by then. The list is put right first, because older
 *  pages continue below it. */
export function historyMoved(): void {
  lastRead = undefined
  useMoves.setState(({ moves }) => ({ moves: moves + 1 }))
}

/** Counts `historyMoved`. A view that holds older saved rows puts it in its
 *  reset, beside `useAppliedKeepFor`. */
export function useHistoryMoves(): number {
  return useMoves((state) => state.moves)
}

/** A restore or an import ended: the list is read again from nothing. That read
 *  starts at once and is the new history's, so the count goes up before it; no
 *  view draws in between. */
export function historyReplaced(): void {
  historyMoved()
  void queryClient.resetQueries({ queryKey: activityKey })
}

/** Drop entries that are no longer the page's to show, at once. A read that
 *  began before could bring them back, so it is stopped: the caller asks again. */
function dropEntries(client: QueryClient, gone: (entry: ActivityEntry) => boolean): void {
  void client.cancelQueries({ queryKey: activityKey })
  client.setQueryData<ActivityEntry[]>(activityKey, (entries) =>
    entries?.filter((entry) => !gone(entry))
  )
  historyMoved()
}

/** Change pushes re-read the list. An account change drops that platform's
 *  entries at once, before main's coalesced notice arrives. */
export function subscribeActivity(client: QueryClient): () => void {
  const invalidate = (): void => {
    void client.invalidateQueries({ queryKey: activityKey })
    // The same notice covers the instance log (a view that is open reads again).
    void client.invalidateQueries({ queryKey: ['instance-log'] })
    void client.invalidateQueries({ queryKey: ['friend-history'] })
  }
  const changed = window.vrx?.onActivityChanged?.(invalidate)
  const boundary = window.vrx?.onIdentityBoundary?.(({ platform }) => {
    dropEntries(client, (entry) => entry.platform === platform)
    invalidate()
  })
  return () => {
    changed?.()
    boundary?.()
  }
}

/** Mounted once by App, like the other app-wide pushes. */
export function useActivityEvents(): void {
  const client = useQueryClient()
  useEffect(() => subscribeActivity(client), [client])
}

/** What Clear takes away: the platforms in the filter and the shown kind. */
export interface ActivityClearScope {
  platforms: Platform[]
  filter: ActivityFilter
}

/** Clear what the page shows in main, and drop it here at once; the change
 *  push refreshes every view. Entries outside the scope stay. */
export async function clearActivity(client: QueryClient, scope: ActivityClearScope): Promise<void> {
  if (typeof window.vrx?.clearActivity !== 'function') return
  await window.vrx.clearActivity({ platforms: scope.platforms, filter: scope.filter })
  dropEntries(
    client,
    (entry) =>
      scope.platforms.includes(entry.platform) && matchesActivityFilter(entry.kind, scope.filter)
  )
  void client.invalidateQueries({ queryKey: activityKey })
}
