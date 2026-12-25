/**
 * Saved history as the window shows it: the activity list, the instance log
 * and what is known about one friend. Every read is this computer's own
 * history through main (`history.ts`), for the accounts signed in right now,
 * and never asks a platform.
 *
 * A list is one answer: the newest rows, as many as are open. Show older asks
 * for more of them, and main's notice asks for the same again, so nothing that
 * was deleted, renamed or filled in meanwhile stays on screen.
 */
import { useEffect, useState } from 'react'
import { hashKey, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type {
  ActivityEntry,
  ActivityFriendRef,
  ActivityListRequest,
  FriendHistoryFacts,
  HistoryList,
  HistoryListRequest
} from '@shared/activity'
import { HISTORY_LIST_STEP } from '@shared/constants'
import type { InstanceVisit, InstanceVisitPerson } from '@shared/instanceLog'
import { PLATFORMS, type Platform } from '@shared/types'
import { askAgain, queryClient } from './queryClient'

/** Not persisted in the renderer: only the `friends` namespace survives a
 *  restart here (cache.ts). Main saves history itself. */
const historyKey = ['history'] as const

const localRead = {
  staleTime: Infinity,
  // Not kept once no view shows it: it may hold rows that were deleted since.
  gcTime: 0,
  retry: false,
  // Local IPC: never pause while the browser reports offline.
  networkMode: 'always'
} as const

export interface OpenHistoryList<Row> {
  rows: readonly Row[]
  /** The answer to what is asked now has not come yet. */
  isReading: boolean
  failed: boolean
  /** Older rows match too. */
  hasMore: boolean
  showOlder: () => void
  retry: () => void
}

interface OpenOptions {
  /** Whether the list is on screen. */
  enabled?: boolean
  /** Main does not know the account yet: nothing it answers says "empty". */
  isSigningIn?: boolean
}

function useOpenList<Request extends Omit<HistoryListRequest, 'count'>, Row>(
  list: string,
  request: Request,
  read: (request: Request & { count: number }) => Promise<HistoryList<Row>>,
  { enabled = true, isSigningIn = false }: OpenOptions
): OpenHistoryList<Row> {
  // Goes up when an account changes: the rows on screen are the last one's.
  const [accounts, setAccounts] = useState(0)
  useEffect(() => window.vrx.onIdentityBoundary(() => setAccounts((count) => count + 1)), [])
  // What is asked. Another question opens at its newest rows, also one asked
  // before.
  const scope = hashKey([list, request, isSigningIn, accounts])
  const [open, setOpen] = useState({ scope, count: HISTORY_LIST_STEP })
  if (open.scope !== scope) setOpen({ scope, count: HISTORY_LIST_STEP })
  const count = open.scope === scope ? open.count : HISTORY_LIST_STEP
  const { data, isPending, isPlaceholderData, isLoadingError, refetch } = useQuery({
    queryKey: [...historyKey, accounts, scope, count],
    queryFn: () => read({ ...request, count }),
    // The rows from before stay until these come, but never another account's.
    placeholderData: (rows, query) => (query?.queryKey[1] === accounts ? rows : undefined),
    enabled,
    ...localRead
  })
  return {
    rows: data?.rows ?? [],
    isReading: isSigningIn || isPending || isPlaceholderData,
    failed: isLoadingError,
    hasMore: data?.hasMore ?? false,
    showOlder: () => setOpen({ scope, count: count + HISTORY_LIST_STEP }),
    retry: () => void refetch()
  }
}

export function useActivityList(
  request: Omit<ActivityListRequest, 'count'>,
  options: OpenOptions = {}
): OpenHistoryList<ActivityEntry> {
  return useOpenList('activity', request, (asked) => window.vrx.getActivity(asked), options)
}

export function useInstanceVisits(
  request: Omit<HistoryListRequest, 'count'>,
  options: OpenOptions = {}
): OpenHistoryList<InstanceVisit> {
  return useOpenList('visits', request, (asked) => window.vrx.getInstanceVisits(asked), options)
}

/** The newest activity of each platform, for the Friends list's Recent order.
 *  It uses the shared client directly (like the favorites hooks) so the list
 *  renders without a provider, and reads nothing until `enabled`. It is kept
 *  while no view shows it, so the page does not open in one order and jump to
 *  another. */
export function useActivityForFriendsOrder(enabled: boolean): ActivityEntry[] | undefined {
  return useQuery(
    {
      ...localRead,
      queryKey: [...historyKey, 'friends-order'],
      queryFn: async () => {
        const lists = await Promise.all(
          PLATFORMS.map((platform) =>
            window.vrx.getActivity({
              platforms: [platform],
              filter: 'all',
              count: HISTORY_LIST_STEP
            })
          )
        )
        return lists.flatMap((list) => list.rows)
      },
      gcTime: Infinity,
      enabled
    },
    queryClient
  ).data
}

/** What VRX has saved about a friendship (friends since, earlier names, rooms
 *  together), for one friend or a linked person's two accounts. */
export function useFriendHistory(friends: ActivityFriendRef[]): FriendHistoryFacts[] {
  return (
    useQuery({
      queryKey: [...historyKey, 'friend', friends],
      queryFn: () => window.vrx.getFriendHistory({ friends }),
      ...localRead
    }).data ?? []
  )
}

/** Who was there during one visit; read when its row is opened. */
export function useVisitPeople(
  platform: Platform,
  visitId: number
): { people: InstanceVisitPerson[] | undefined; failed: boolean } {
  const { data, isLoadingError } = useQuery({
    queryKey: [...historyKey, 'people', platform, visitId],
    queryFn: () => window.vrx.getInstanceVisitPeople({ platform, visitId }),
    ...localRead
  })
  return { people: data, failed: isLoadingError }
}

/** Main says when any of it changed, and everything on screen is read again.
 *  Another account's rows go at once, before that read answers. */
export function subscribeHistory(client: QueryClient): () => void {
  const changed = window.vrx.onHistoryChanged(() => void askAgain(client, historyKey))
  const boundary = window.vrx.onIdentityBoundary(() => {
    void client.resetQueries({ queryKey: historyKey })
  })
  return () => {
    changed()
    boundary()
  }
}

/** Mounted once by App, like the other app-wide pushes. */
export function useHistoryEvents(): void {
  const client = useQueryClient()
  useEffect(() => subscribeHistory(client), [client])
}
