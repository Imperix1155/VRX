import type { Friend } from '@shared/types'
import type { ResolvedProfile } from '../utils/projectLinkedFriends'

/**
 * Schema-complete, platform-true Friend fixture for persisted-cache tests.
 * Typed as Friend WITHOUT a cast so the compiler keeps it in sync with the
 * real type — the persisted-cache deserializer validates strictly, and a
 * platform-wrong field (e.g. a VRChat presence on a CVR friend) makes the
 * whole envelope discard (CVR presence allows only 'in-game' | 'offline').
 */
export function fullFriend(name: string, platform: Friend['platform']): Friend {
  const base = {
    platformUserId: `usr_${name.toLowerCase().replace(/\s+/g, '_')}`,
    displayName: name,
    avatarUrl: null,
    instance: null
  }
  if (platform === 'chilloutvr') {
    return {
      ...base,
      platform,
      presence: { state: 'in-game' },
      status: null,
      statusDescription: null,
      trustRank: null
    }
  }
  return {
    ...base,
    platform,
    presence: { state: 'active' },
    status: null,
    statusDescription: null,
    trustRank: null
  }
}

/** What friend details show for one friend who is not linked. */
export function detailsOf(friend: Friend): ResolvedProfile {
  return {
    target: {
      kind: 'account',
      account: { platform: friend.platform, friendId: friend.platformUserId },
      personId: null
    },
    profile: null,
    accounts: [friend],
    header: friend,
    name: friend.displayName
  }
}
