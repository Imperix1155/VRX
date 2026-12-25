import type { AuthStatus, Platform } from '@shared/types'
import type { PlatformFilter } from '../stores/friends'
import { useAuthStatus } from '../queries/auth'

/**
 * Whether a platform's auth query says for certain that it is not signed in.
 *
 * Only a settled, successful check counts: a stale `unauthenticated` must not
 * flash the Connect card while the check after a sign-in runs, and a check that
 * failed says nothing about the sign-in. A saved VRChat session waiting for a
 * fresh code is not connected either; Accounts is where the code is entered.
 */
export function isNotConnectedAuth(auth: {
  data: AuthStatus | undefined
  isSuccess: boolean
  isFetching: boolean
}): boolean {
  return (
    auth.isSuccess &&
    (auth.data?.state === 'unauthenticated' || auth.data?.state === 'needs-2fa') &&
    !auth.isFetching
  )
}

/**
 * What a page about friends says before its content, for a filter on one
 * platform (All never gates): `notConnected` names the platform when it is not
 * signed in, and `isAuthStatusPending` is true until its first check answers.
 */
export function useNotConnectedGate(platformFilter: PlatformFilter): {
  isAuthStatusPending: boolean
  notConnected: Platform | null
} {
  const platform = platformFilter === 'all' ? null : platformFilter
  const auth = useAuthStatus(platform ?? 'vrchat')
  return {
    isAuthStatusPending: platform !== null && auth.isPending,
    notConnected: platform !== null && isNotConnectedAuth(auth) ? platform : null
  }
}
