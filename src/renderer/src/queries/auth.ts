import {
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult
} from '@tanstack/react-query'
import type { AuthState, AuthStatus, Platform } from '@shared/types'

/** Per-platform query key for auth status (mirrors `friendsQueryKey`, VRX-37). */
export function authStatusQueryKey(platform: Platform): readonly ['auth-status', Platform] {
  return ['auth-status', platform] as const
}

/**
 * Signed in, or a check that failed: the session may still be alive then, so
 * the account counts as there and VRX never asks for the password over it.
 */
export function isSignedIn(state: AuthState | undefined): boolean {
  return state === 'authenticated' || state === 'error'
}

/**
 * Whether a platform's sign-in check failed, also while one that failed with
 * nothing loaded runs again: TanStack Query reports that run as pending, not
 * as an error, until it answers. App keeps the shell, and the account notice
 * keeps its Retry, through that run.
 */
export function isAuthCheckFailing({
  isError,
  status,
  errorUpdatedAt
}: Pick<UseQueryResult<AuthStatus, Error>, 'isError' | 'status' | 'errorUpdatedAt'>): boolean {
  return isError || (status === 'pending' && errorUpdatedAt > 0)
}

/** How often an `error` auth status is re-checked (see useAuthStatus). */
export const AUTH_ERROR_RECHECK_MS = 60_000

/**
 * Auth status query (VRX-158). Drives the auth gate in App.tsx. Extended (VRX-37)
 * to take a platform param — the Accounts settings page uses it for ChilloutVR.
 *
 * - Auth is invalidation-driven (on login success), not polled: polling would
 *   hammer the unofficial API and risk rate-limiting/account flags. The only
 *   interval is the slow re-check of an `error` status below.
 * - staleTime: Infinity so observer MOUNTS never refetch. Each VRChat check is
 *   a real GET /auth/user, and Friends, Hot Instances and Dashboard each mount
 *   an observer, so a finite window (30 s until 2026-10) turned ordinary page
 *   switches into sign-in checks VRCX never sends. Freshness is
 *   invalidation-driven: login/verify-2fa/logout and the auth-invalidated event
 *   all explicitly invalidate this key, which bypasses staleTime.
 */
export function useAuthStatus(platform: Platform): UseQueryResult<AuthStatus, Error> {
  const queryClient = useQueryClient()
  // Read at render: every holder re-renders when a check settles (its data or
  // fetch state changes), and the interval reads the option at each tick.
  const unreachable =
    queryClient.getQueryData<AuthStatus>(authStatusQueryKey(platform))?.unreachable === true
  return useQuery({
    queryKey: authStatusQueryKey(platform),
    queryFn: () => window.vrx.getAuthStatus({ platform }),
    staleTime: Infinity,
    // The one exception to "not polled": an `error` status (the check failed,
    // e.g. VRX started offline or during an outage) is re-checked once a
    // minute while the window shows. Until a check succeeds, a restored session
    // never becomes usable and the friends list fails without ever reaching the
    // network.
    refetchInterval: (query) =>
      query.state.data?.state === 'error' ? AUTH_ERROR_RECHECK_MS : false,
    // While the window is hidden in the tray, only a check that got no answer
    // at all repeats (offline, or no reply in time): only a successful check
    // starts a restored session's live connection, which friend alerts need. A
    // platform that answered and refused is not asked again until it shows.
    refetchIntervalInBackground: unreachable,
    // Recovery surfaces mount after failure; mounting them must not restart
    // the initial check and send App back through its pending gate.
    retryOnMount: false,
    // A local IPC read: main decides reachability. Pausing it while the OS
    // reports offline left sign-in and sign-out results off screen.
    networkMode: 'always'
  })
}

function accountIn(auth: AuthStatus | undefined): string | null {
  return auth?.state === 'authenticated' ? (auth.accountId ?? null) : null
}

/** The signed-in account a platform's data belongs to, or null. */
export function useSignedInAccount(platform: Platform): string | null {
  return accountIn(useAuthStatus(platform).data)
}

/** The same at this moment, for a press or an answer that just came in. */
export function signedInAccount(client: QueryClient, platform: Platform): string | null {
  return accountIn(client.getQueryData<AuthStatus>(authStatusQueryKey(platform)))
}
