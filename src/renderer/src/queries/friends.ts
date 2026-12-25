import { useMemo } from 'react'
import { useQuery, type QueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { FriendEvent } from '@shared/ipc'
import type { Friend, Platform } from '@shared/types'
import { RECONCILE_INTERVAL_MS } from '@shared/constants'
import { applyFriendEvent, withFriendsRead } from '@shared/friendsList'
import { shownPlatforms, type PlatformFilter } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { isSignedIn, useAuthStatus } from './auth'

const RECONCILE_JITTER_FRACTION = 0.1
/** Shortest wait once a reconcile is due, so an overdue one runs promptly. */
const RECONCILE_OVERDUE_MS = 1_000

/** When each platform's last roster read started, and that run's jitter. */
const reconcileRuns: Partial<Record<Platform, { startedAt: number; factor: number }>> = {}

/** A roster read is starting: the next background reconcile counts from now,
 *  ±10% (one draw per run, docs/api-policy.md). */
function startReconcileRun(platform: Platform): void {
  reconcileRuns[platform] = {
    startedAt: Date.now(),
    factor: 1 - RECONCILE_JITTER_FRACTION + Math.random() * RECONCILE_JITTER_FRACTION * 2
  }
}

/**
 * Time left until the next background reconcile. TanStack restarts an
 * observer's interval timer on every cache write (each live event) and on
 * re-renders, so a plain interval would start over each time and never fire
 * while events keep arriving. Counting down to a deadline fixed when the last
 * read started keeps the cadence whatever restarts the timer.
 */
function reconcileDelay(platform: Platform, intervalMs: number): number {
  const run = reconcileRuns[platform]
  if (run === undefined) return intervalMs
  const due = run.startedAt + Math.round(intervalMs * run.factor)
  return Math.max(RECONCILE_OVERDUE_MS, due - Date.now())
}

/** Per-platform query key for the friends list. */
export function friendsQueryKey(platform: Platform): readonly ['friends', Platform] {
  return ['friends', platform] as const
}

/** The newest live event that was in each list main answered with. */
const newestInList: Record<Platform, number> = { vrchat: 0, chilloutvr: 0 }

/**
 * The list as main has it, with the live events already on it. Its answer and
 * the events reach the window on separate pipes, so either can come first: an
 * event that came early is put on the answer here, and one that comes late does
 * not go on top of something newer (`applyLiveEvent`).
 */
async function readFriends(client: QueryClient, platform: Platform): Promise<Friend[]> {
  const heard: FriendEvent[] = []
  const stopListening = window.vrx.onFriendEvent((event) => {
    if (event.platform === platform) heard.push(event)
  })
  try {
    const { friends, revision, isWhole } = await window.vrx.getFriends({ platform })
    newestInList[platform] = revision
    const known = client.getQueryData<Friend[]>(friendsQueryKey(platform)) ?? []
    return heard
      .filter((event) => event.revision > revision)
      .reduce(applyFriendEvent, withFriendsRead(known, friends, isWhole))
  } finally {
    stopListening()
  }
}

/** Puts a live event on the list the window has, if it has one. */
export function applyLiveEvent(client: QueryClient, event: FriendEvent): void {
  if (event.revision <= newestInList[event.platform]) return
  client.setQueryData<Friend[]>(
    friendsQueryKey(event.platform),
    (friends) => friends && applyFriendEvent(friends, event)
  )
}

/**
 * Friends query (VRX-22). The TanStack Query cache is the single source of truth
 * for server-side friends data (the Zustand store holds only view state).
 *
 * - Initial load on mount + a slow reconcile (`refetchInterval`); the WS is the
 *   live path, so this is a safety-net cadence, not a poll. Manual cadence uses
 *   infinite staleness so time alone cannot reconcile on a later remount.
 * - Stale-while-revalidate: a failed background refetch keeps the last good
 *   `data` and surfaces `error` separately — never blanks data on error.
 */
export function useFriends(platform: Platform): UseQueryResult<Friend[], Error> {
  const reconcileInterval = useSettingsStore((s) => s.settings.reconcileInterval)
  const reconcileIntervalMs = RECONCILE_INTERVAL_MS[reconcileInterval]
  // Auth-gated: an unauthenticated platform must not fetch — otherwise every
  // mount/interval/cache-removal wakes a doomed request whose 401 re-broadcasts
  // auth-invalidated (observed end-to-end on logout, VRX-191 review round 2).
  // `error` DOES fetch (VRX-201): on API drift the session cookie is typically
  // still valid, so the fetch just works instead of hanging social views on an
  // indefinite isPending (disabled + no auth polling = never converges). No doom
  // loop on a genuinely dead session either: the fetch 401s, the adapter clears
  // the session (existing behavior), auth converges to `unauthenticated`, and
  // the query re-disables — the VRX-191 gating reason was unauthenticated loops.
  const auth = useAuthStatus(platform)
  return useQuery({
    queryKey: friendsQueryKey(platform),
    queryFn: ({ client }) => {
      startReconcileRun(platform)
      return readFriends(client, platform)
    },
    staleTime: reconcileIntervalMs === false ? Infinity : reconcileIntervalMs,
    refetchInterval:
      reconcileIntervalMs === false ? false : () => reconcileDelay(platform, reconcileIntervalMs),
    // The network is back: a list older than the interval is read again.
    refetchOnReconnect: true,
    enabled: isSignedIn(auth.data?.state)
  })
}

/**
 * Someone as the friends list has them: null when they are not on it, undefined
 * until there is a list. The one answer to "are we friends?".
 */
export function useFriend(platform: Platform, userId: string): Friend | null | undefined {
  const { data } = useFriends(platform)
  return data && (data.find(({ platformUserId }) => platformUserId === userId) ?? null)
}

/** What the pages use of a friends query. */
export type FriendQuery = Pick<
  UseQueryResult<Friend[], Error>,
  'data' | 'isPending' | 'isError' | 'isFetching' | 'isEnabled' | 'refetch'
>

/** A platform whose last read failed. */
export interface FriendSourceFailure {
  platform: Platform
  /** `missing`: nothing was read yet; `stale`: the last good list still shows. */
  kind: 'missing' | 'stale'
  /** This platform's own list is being read (a retry or a background refresh). */
  isFetching: boolean
  retry: () => void
}

export interface CombinedFriends {
  /** Undefined until one of the lists is there, so nothing looks empty while it
   *  still loads. Stays the same array while neither list changed. */
  friends: Friend[] | undefined
  /** One of the lists is not there yet and has not failed. */
  isLoading: boolean
  isFetching: boolean
  failures: FriendSourceFailure[]
  refetch: () => void
}

/** The friends of the platforms the filter shows, as one list. */
export function useCombinedFriends(
  filter: PlatformFilter,
  vrchat: FriendQuery,
  chilloutvr: FriendQuery
): CombinedFriends {
  const shown = shownPlatforms(filter)
  const friends = useMemo(() => {
    const data = { vrchat: vrchat.data, chilloutvr: chilloutvr.data }
    const lists = shown.flatMap((platform) =>
      data[platform] === undefined ? [] : [data[platform]]
    )
    return lists.length === 0 ? undefined : lists.flat()
  }, [shown, vrchat.data, chilloutvr.data])

  const queries = { vrchat, chilloutvr }
  // Nobody is signed in to the others: those stay pending for good, and a
  // refetch would get past their gate.
  const asked = shown.filter((platform) => queries[platform].isEnabled)
  return {
    friends,
    isLoading: asked.some((platform) => queries[platform].isPending),
    isFetching: asked.some((platform) => queries[platform].isFetching),
    failures: asked.flatMap((platform) => {
      const { data, isError, isFetching, refetch } = queries[platform]
      if (!isError) return []
      const kind = data === undefined ? 'missing' : 'stale'
      return [{ platform, kind, isFetching, retry: () => void refetch() }]
    }),
    refetch: () => {
      for (const platform of asked) void queries[platform].refetch()
    }
  }
}
