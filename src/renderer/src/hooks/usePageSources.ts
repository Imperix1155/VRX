import type { UseQueryResult } from '@tanstack/react-query'
import type { CommunityFailure } from '@shared/community'
import type { AuthStatus, Platform } from '@shared/types'
import { useAuthStatus } from '../queries/auth'
import { shownPlatforms, useFriendsStore } from '../stores/friends'
import type { Kept } from '../utils/community'
import { isNotConnectedAuth } from './useNotConnectedGate'

export type SourceFailure = CommunityFailure | 'cooldown' | 'invalid-query'
type Refused = { ok: false; reason: SourceFailure }
type Read<Loaded> = UseQueryResult<Kept<Loaded> | Refused, Error>

/**
 * What a page says about one platform. `idle`: nothing was asked, or the
 * sign-in check could not say who is signed in. `stale`: the answer that
 * loaded last still shows, because a later read of it failed; `rateLimited`
 * when the platform asked to slow down.
 */
export type SourceState =
  | { kind: 'idle' | 'auth-pending' | 'not-connected' | 'loading' | 'ready' }
  | { kind: 'failed'; reason: SourceFailure }
  | { kind: 'stale'; rateLimited: boolean }

export interface PageSource {
  platform: Platform
  state: SourceState
  query: Read<{ ok: true }>
}

function sourceState(
  auth: UseQueryResult<AuthStatus, Error>,
  query: Read<{ ok: true }>
): SourceState {
  if (auth.isPending) return { kind: 'auth-pending' }
  if (isNotConnectedAuth(auth)) return { kind: 'not-connected' }
  const answer = query.data
  // A failure being asked again (Retry, Search) reads as loading until the
  // platform answers, so a second refusal never looks like nothing happened.
  if (answer?.ok !== true && query.isFetching) return { kind: 'loading' }
  if (answer === undefined) {
    return query.isError ? { kind: 'failed', reason: 'unavailable' } : { kind: 'idle' }
  }
  if (!answer.ok) return { kind: 'failed', reason: answer.reason }
  return answer.refreshFailed
    ? { kind: 'stale', rateLimited: answer.refreshRateLimited === true }
    : { kind: 'ready' }
}

/**
 * For a page that asks both platforms the same thing (Search, Groups, Avatars,
 * Explore's lists): the platforms in the top bar's filter, VRChat first, with
 * what loaded and what to say about the rest.
 */
export function usePageSources<Loaded extends { ok: true }>(
  vrchat: Read<Loaded>,
  chilloutvr: Read<Loaded>
): {
  sources: PageSource[]
  loaded: Record<Platform, Loaded | null>
  /** Every shown platform answered or is not signed in. Only then is an empty
   *  list a real answer ("You aren't in any groups yet."), not one platform's
   *  while the other is still on its way or failed. */
  settled: boolean
} {
  const shown = shownPlatforms(useFriendsStore((state) => state.platformFilter))
  const auth = { vrchat: useAuthStatus('vrchat'), chilloutvr: useAuthStatus('chilloutvr') }
  const queries = { vrchat, chilloutvr }
  const sources = shown.map((platform) => ({
    platform,
    query: queries[platform],
    state: sourceState(auth[platform], queries[platform])
  }))
  const loaded = (platform: Platform): Loaded | null => {
    const answer = queries[platform].data
    return shown.includes(platform) && answer?.ok ? answer : null
  }
  return {
    sources,
    loaded: { vrchat: loaded('vrchat'), chilloutvr: loaded('chilloutvr') },
    settled: sources.every(
      ({ state }) => !['auth-pending', 'loading', 'failed'].includes(state.kind)
    )
  }
}
