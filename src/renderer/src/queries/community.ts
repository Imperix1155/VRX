/**
 * Read-only community lookups: full profiles, search, Explore's New and
 * Recently updated lists, players online, and the user's own groups. Each
 * query is keyed by the signed-in account and runs only while its page or
 * panel shows; nothing refetches on a timer, window focus or reconnect. Main
 * caches every answer for 5 minutes, so these queries match that.
 */
import { useCallback } from 'react'
import {
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult
} from '@tanstack/react-query'
import {
  COMMUNITY_CACHE_MS,
  type CommunitySearchResult,
  type MyGroupsResult,
  type PlayersOnlineResult,
  type ProfileGroupsResult,
  type ProfileResult,
  type ProfileWorldsResult,
  type WorldList,
  type WorldListResult,
  type BlockedResult
} from '@shared/community'
import type { Platform } from '@shared/types'
import { keepShown, type Kept } from '../utils/community'
import { signedInAccount, useSignedInAccount } from './auth'

type CommunityKind =
  | 'profile'
  | 'profile-worlds'
  | 'profile-groups'
  | 'community-search'
  | 'world-list'
  | 'players-online'
  | 'my-groups'
  | 'blocked'

/** Account-keyed, so an old account's answers can never show under a new one. */
export function communityQueryKey(
  kind: CommunityKind,
  platform: Platform,
  accountId: string | null,
  detail: string = ''
): readonly [CommunityKind, Platform, string | null, string] {
  return [kind, platform, accountId, detail] as const
}

/** How often, and how many times, a friend main doesn't know yet is asked again. */
export const PROFILE_WAIT_MS = 2_000
export const PROFILE_WAIT_TRIES = 10

/**
 * A profile that gave up waiting for its person to show up in a roster asks
 * again once a roster read lands, so a friend's open profile never stays on
 * "search for this person again".
 */
export function askAgainForUnknownPeople(client: QueryClient, platform: Platform): void {
  void client.invalidateQueries({
    queryKey: ['profile', platform],
    predicate: (query) => notReadyYet(query.state.data as ProfileResult | undefined)
  })
}

/**
 * Just after launch, or after a session check, main may not have the friends
 * list or the session back yet, and refuses a friend's profile. Those answers
 * must not stick for the usual five minutes: they are asked again on the next
 * open.
 */
function notReadyYet(data: ProfileResult | undefined): boolean {
  return (
    data !== undefined &&
    !data.ok &&
    (data.reason === 'unknown-person' || data.reason === 'not-authenticated')
  )
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
  })
}

/** A person's full profile, read once when their profile opens. */
export function useProfile(
  platform: Platform,
  userId: string | null
): UseQueryResult<ProfileResult, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('profile', platform, accountId, userId ?? ''),
    queryFn: async ({ signal }) => {
      // "Unknown person" is decided in main with no request. While the friends
      // list is still loading, the profile keeps saying it is loading and is
      // asked again every couple of seconds, so it appears on its own.
      for (let tries = 1; ; tries += 1) {
        const result = await window.vrx.getProfile({ platform, userId: userId! })
        const waiting = !result.ok && result.reason === 'unknown-person'
        if (!waiting || tries >= PROFILE_WAIT_TRIES || signal.aborted) return result
        await pause(PROFILE_WAIT_MS, signal)
        // A close or account switch ends the pause early: ask nothing more.
        if (signal.aborted) return result
      }
    },
    enabled: accountId !== null && userId !== null,
    staleTime: (query) => (notReadyYet(query.state.data) ? 0 : COMMUNITY_CACHE_MS)
  })
}

/** Their public worlds, read only after the user asks to see them. */
export function useProfileWorlds(
  platform: Platform,
  userId: string | null,
  enabled: boolean
): UseQueryResult<ProfileWorldsResult, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('profile-worlds', platform, accountId, userId ?? ''),
    queryFn: () => window.vrx.getProfileWorlds({ platform, userId: userId! }),
    enabled: enabled && accountId !== null && userId !== null,
    staleTime: COMMUNITY_CACHE_MS
  })
}

/** Their groups, read only after the user asks to see them. */
export function useProfileGroups(
  platform: Platform,
  userId: string | null,
  enabled: boolean
): UseQueryResult<ProfileGroupsResult, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('profile-groups', platform, accountId, userId ?? ''),
    queryFn: () => window.vrx.getProfileGroups({ platform, userId: userId! }),
    enabled: enabled && accountId !== null && userId !== null,
    staleTime: COMMUNITY_CACHE_MS
  })
}

/** People and worlds for a submitted search. `query` is null until Enter. */
export function useCommunitySearch(
  platform: Platform,
  query: string | null,
  enabled: boolean
): UseQueryResult<CommunitySearchResult, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('community-search', platform, accountId, query?.toLowerCase()),
    queryFn: () => window.vrx.searchCommunity({ platform, query: query! }),
    enabled: enabled && accountId !== null && query !== null,
    // World references expire in main after 5 minutes; a shorter life keeps
    // the cards openable.
    staleTime: 2 * 60_000
  })
}

/**
 * A Search press. A refused answer (searches too close together, a busy
 * line, no connection) is never kept as that text's answer: the press asks
 * main again, once, on each platform it names. A good answer stays in use
 * for its 2 minutes, so pressing Search again for it sends nothing.
 */
export function useSearchAgainIfRefused(): (query: string, platforms: readonly Platform[]) => void {
  const client = useQueryClient()
  return useCallback(
    (query: string, platforms: readonly Platform[]) => {
      for (const platform of platforms) {
        const accountId = signedInAccount(client, platform)
        // The shown search reads again now; one about to show reads on arrival.
        void client.invalidateQueries(
          {
            queryKey: communityQueryKey(
              'community-search',
              platform,
              accountId,
              query.toLowerCase()
            ),
            exact: true,
            predicate: (entry) =>
              (entry.state.data as CommunitySearchResult | undefined)?.ok === false
          },
          { cancelRefetch: false }
        )
      }
    },
    [client]
  )
}

/**
 * Explore's New or Recently updated list, read when its tab opens. A later
 * read that fails keeps the list that loaded (`keepShown`).
 */
export function useWorldList(
  platform: Platform,
  list: WorldList,
  enabled: boolean
): UseQueryResult<Kept<WorldListResult>, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('world-list', platform, accountId, list),
    queryFn: async ({ client, queryKey }) =>
      keepShown(
        client.getQueryData<Kept<WorldListResult>>(queryKey),
        await window.vrx.getWorldList({ platform, list })
      ),
    enabled: enabled && accountId !== null,
    staleTime: 2 * 60_000
  })
}

/**
 * A Refresh press for the New or Recently updated list. Main re-reads at most
 * once every 30 s and otherwise answers from its cache. The answer lands in
 * the cache only under the account it was asked for.
 */
export function useRefreshWorldList(): (platform: Platform, list: WorldList) => Promise<void> {
  const refresh = useCommunityRefresh()
  return useCallback(
    (platform: Platform, list: WorldList) =>
      refresh('world-list', platform, list, () =>
        window.vrx.getWorldList({ platform, list, refresh: true })
      ),
    [refresh]
  )
}

/** Everyone playing the platform now, for the Dashboard. */
export function usePlayersOnline(
  platform: Platform,
  enabled: boolean
): UseQueryResult<PlayersOnlineResult, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('players-online', platform, accountId),
    queryFn: () => window.vrx.getPlayersOnline({ platform }),
    enabled: enabled && accountId !== null,
    staleTime: COMMUNITY_CACHE_MS
  })
}

/**
 * The signed-in user's groups, read when the Groups page opens. A later read
 * that fails keeps the groups that loaded (`keepShown`).
 */
export function useMyGroups(
  platform: Platform,
  enabled: boolean
): UseQueryResult<Kept<MyGroupsResult>, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('my-groups', platform, accountId),
    queryFn: async ({ client, queryKey }) =>
      keepShown(
        client.getQueryData<Kept<MyGroupsResult>>(queryKey),
        await window.vrx.getMyGroups({ platform })
      ),
    enabled: enabled && accountId !== null,
    staleTime: COMMUNITY_CACHE_MS
  })
}

/** A Refresh press on the Groups page, like `useRefreshWorldList`. */
export function useRefreshMyGroups(): (platform: Platform) => Promise<void> {
  const refresh = useCommunityRefresh()
  return useCallback(
    (platform: Platform) =>
      refresh('my-groups', platform, '', () => window.vrx.getMyGroups({ platform, refresh: true })),
    [refresh]
  )
}

/** A failed Refresh keeps what shows, marked `refreshFailed` (`keepShown`). */
function useCommunityRefresh(): (
  kind: CommunityKind,
  platform: Platform,
  detail: string,
  read: () => Promise<{ ok: boolean }>
) => Promise<void> {
  const client = useQueryClient()
  return useCallback(
    async (kind, platform, detail, read) => {
      const accountId = signedInAccount(client, platform)
      if (accountId === null) return
      const key = communityQueryKey(kind, platform, accountId, detail)
      await client.cancelQueries({ queryKey: key, exact: true })
      const result = await read()
      client.setQueryData<Kept<{ ok: boolean }>>(key, (previous) => keepShown(previous, result))
    },
    [client]
  )
}

/** Whether the user blocks someone, read when a profile's Unfriend or block opens. */
export function useBlocked(
  platform: Platform,
  userId: string,
  enabled: boolean
): UseQueryResult<BlockedResult, Error> {
  const accountId = useSignedInAccount(platform)
  return useQuery({
    queryKey: communityQueryKey('blocked', platform, accountId, userId),
    queryFn: () => window.vrx.getBlocked({ platform, userId }),
    enabled: enabled && accountId !== null,
    // A failed or unanswered check is asked again the next time the options
    // open, so one bad moment doesn't stick for minutes.
    staleTime: ({ state: { data } }) =>
      data?.ok === true && data.blocked !== null ? COMMUNITY_CACHE_MS : 0
  })
}
