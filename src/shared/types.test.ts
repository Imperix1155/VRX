import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  mergeShownOrder,
  normalizeSidebarOrder,
  SIDEBAR_PAGES,
  type CvrFriend,
  type Friend,
  type InstanceInfo,
  type InstanceType,
  type PresenceState,
  type UserStatus,
  type VrcFriend
} from './types'

const vrchatFriend = {
  platformUserId: 'usr_fixture',
  platform: 'vrchat',
  displayName: 'VRChat Friend',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: 'join-me',
  statusDescription: 'Come hang out!',
  instance: {
    worldId: 'wrld_fixture',
    instanceId: 'instance_fixture',
    worldName: 'Fixture World',
    thumbnailUrl: null,
    type: 'public',
    openness: 'public',
    isGroup: false,
    groupName: null,
    groupId: null,
    groupImageUrl: null,

    region: null,
    userCount: null
  },
  trustRank: 'trusted'
} satisfies Friend

const chilloutvrFriend = {
  platformUserId: 'cvr-fixture',
  platform: 'chilloutvr',
  displayName: 'ChilloutVR Friend',
  avatarUrl: null,
  presence: { state: 'offline' },
  status: null,
  statusDescription: null,
  instance: null,
  trustRank: null
} satisfies Friend

describe('Friend contract', () => {
  it('keeps platform-true instance type distinct from normalized openness', () => {
    expectTypeOf<InstanceInfo['type']>().toEqualTypeOf<InstanceType>()
    expectTypeOf<InstanceInfo['type']>().not.toEqualTypeOf<InstanceInfo['openness']>()
    expect(vrchatFriend.instance.type).toBe('public')
  })

  it('keeps system presence and user status as distinct axes', () => {
    expectTypeOf<Friend['presence']['state']>().toEqualTypeOf<PresenceState>()
    expectTypeOf<Friend['status']>().toEqualTypeOf<UserStatus>()
    expectTypeOf<Extract<Friend, { platform: 'vrchat' }>>().toEqualTypeOf<VrcFriend>()
    expect(vrchatFriend.presence.state).toBe('in-game')
    expect(vrchatFriend.status).toBe('join-me')
  })

  it('represents unavailable ChilloutVR-only fields with null', () => {
    expectTypeOf<Extract<Friend, { platform: 'chilloutvr' }>>().toEqualTypeOf<CvrFriend>()
    expectTypeOf<CvrFriend['presence']['state']>().toEqualTypeOf<'in-game' | 'offline'>()
    expectTypeOf<CvrFriend['status']>().toEqualTypeOf<null>()
    expect(chilloutvrFriend.status).toBeNull()
    expect(chilloutvrFriend.statusDescription).toBeNull()
    expect(chilloutvrFriend.trustRank).toBeNull()
  })
})

describe('sidebar order', () => {
  it('holds every page once: known ones as given, missing ones at the end', () => {
    expect(SIDEBAR_PAGES).not.toContain('settings')
    expect(
      normalizeSidebarOrder(['avatars', 'settings', 'friends', 'avatars', 'nope', 7, null])
    ).toEqual([
      'avatars',
      'friends',
      ...SIDEBAR_PAGES.filter((page) => page !== 'avatars' && page !== 'friends')
    ])
  })

  it('reorders only the entries on screen and leaves hidden ones in their slots', () => {
    // b and d are hidden; the shown a, c, e were dragged into e, a, c.
    const moved = mergeShownOrder(['a', 'b', 'c', 'd', 'e'], ['e', 'a', 'c'])
    expect(moved).toEqual(['e', 'b', 'a', 'd', 'c'])
    expect(mergeShownOrder(['a', 'b'], ['b', 'a'])).toEqual(['b', 'a'])
    // Anything that is not a reorder of real entries changes nothing.
    expect(mergeShownOrder(['a', 'b'], ['a', 'a'])).toEqual(['a', 'b'])
    expect(mergeShownOrder(['a', 'b'], ['a', 'x'])).toEqual(['a', 'b'])
  })
})
