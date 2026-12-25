import type { LinkedProfile } from '@shared/linkedProfiles'
import type { Friend, PresenceState } from '@shared/types'
import type { ResolvedProfile } from '../utils/projectLinkedFriends'
import type { FriendsAnswer } from '@shared/ipc'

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

/** That friend in another state. ChilloutVR has no `active`; VRX sorts it all the same. */
export function withPresence(friend: Friend, state: PresenceState): Friend {
  return { ...friend, presence: { state } } as Friend
}

/** These friends as one linked person. Null: that account is not signed in. */
export function linkedPerson(
  vrchat: Friend | null,
  chilloutvr: Friend | null,
  more: Partial<LinkedProfile> = {}
): LinkedProfile {
  return {
    id: 'pair',
    friendIds: {
      vrchat: vrchat?.platformUserId ?? null,
      chilloutvr: chilloutvr?.platformUserId ?? null
    },
    customName: null,
    defaultName: 'Saved name',
    preferredPlatform: 'vrchat',
    pictureMode: 'preferred',
    sharedNote: '',
    ...more
  }
}

/** What friend details show for one friend who is not linked. */
export function detailsOf(friend: Friend): ResolvedProfile {
  return {
    person: null,
    combined: false,
    accounts: [friend],
    header: friend,
    name: friend.displayName
  }
}

/** What main answers a window that asks for its list. */
export function friendsAnswer(
  friends: Friend[],
  more: Partial<Omit<FriendsAnswer, 'friends'>> = {}
): FriendsAnswer {
  return { friends, revision: 0, isWhole: true, ...more }
}
