import type { Friend, Platform } from '@shared/types'
import { useCombinedFriends, useFriends, type CombinedFriends } from '../queries/friends'
import { useFriendsStore, type PlatformFilter } from '../stores/friends'
import { useNotConnectedGate } from './useNotConnectedGate'

export interface FriendSummary extends Omit<CombinedFriends, 'friends'> {
  platformFilter: PlatformFilter
  friends: Friend[]
  /** One of the lists is there. */
  hasData: boolean
  isAuthStatusPending: boolean
  /** The platform the filter shows alone, while it is not signed in. */
  notConnected: Platform | null
}

const NOBODY: Friend[] = []

/** What the Dashboard and Hot Instances read from both friends lists under the
 *  global platform filter. */
export function useFriendSummary(): FriendSummary {
  const platformFilter = useFriendsStore((s) => s.platformFilter)
  const combined = useCombinedFriends(
    platformFilter,
    useFriends('vrchat'),
    useFriends('chilloutvr')
  )
  return {
    ...combined,
    platformFilter,
    friends: combined.friends ?? NOBODY,
    hasData: combined.friends !== undefined,
    ...useNotConnectedGate(platformFilter)
  }
}
