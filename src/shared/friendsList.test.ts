import { describe, expect, it } from 'vitest'
import { cvrFriend, instanceInfo, vrcFriend } from './__testutils__/friends'
import { applyFriendEvent, withFriendsRead } from './friendsList'
import type { BroadcastAdapterEvent } from './ipc'
import type { Friend, InstanceInfo } from './types'

const room = (name: string, facts: Partial<InstanceInfo> = {}): InstanceInfo =>
  instanceInfo({ worldId: `wrld_${name}`, instanceId: name, worldName: name, ...facts })

const ada = vrcFriend({
  platformUserId: 'usr_ada',
  displayName: 'Ada',
  presence: { state: 'in-game' },
  status: 'join-me',
  statusDescription: 'Come over',
  instance: room('Attic')
})
const bea = vrcFriend({ platformUserId: 'usr_bea', displayName: 'Bea' })
const cy = vrcFriend({ platformUserId: 'usr_cy', displayName: 'Cy' })

/** The list after these events, in words: "Ada in-game Attic", "Bea offline". */
function after(friends: Friend[], ...events: BroadcastAdapterEvent[]): string[] {
  const before = structuredClone(friends)
  const next = events.reduce(applyFriendEvent, friends)
  expect(friends).toEqual(before)
  return next.map(({ displayName, presence, instance }) =>
    [displayName, presence.state, instance?.worldName].filter(Boolean).join(' ')
  )
}

describe('applyFriendEvent', () => {
  it.each(['friend-presence', 'friend-added'] as const)(
    'takes the friend of a %s as they are now, in their place on the list or at its end',
    (type) => {
      const arrived = { ...bea, presence: { state: 'in-game' }, instance: room('Beach') } as Friend
      const event = { type, platform: 'vrchat', friend: arrived } as const
      expect(after([ada, bea, cy], event)).toEqual([
        'Ada in-game Attic',
        'Bea in-game Beach',
        'Cy offline'
      ])
      expect(after([ada, cy], event)).toEqual([
        'Ada in-game Attic',
        'Cy offline',
        'Bea in-game Beach'
      ])
    }
  )

  it('takes only the profile from a friend-updated, and nobody new', () => {
    const profile = {
      ...ada,
      displayName: 'Ada L.',
      presence: { state: 'offline' },
      instance: null
    }
    const event = { type: 'friend-updated', platform: 'vrchat', friend: profile as Friend } as const
    expect(after([ada, bea], event)).toEqual(['Ada L. in-game Attic', 'Bea offline'])
    expect(after([bea], event)).toEqual(['Bea offline'])
  })

  it('leaves someone who went offline their profile and nothing else', () => {
    const event = { type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_ada' } as const
    expect(applyFriendEvent([ada, bea], event)).toEqual([
      {
        ...ada,
        presence: { state: 'offline' },
        status: null,
        statusDescription: null,
        instance: null
      },
      bea
    ])
    expect(after([bea], event)).toEqual(['Bea offline'])
  })

  it('takes a friend who is none any more off the list', () => {
    const event = { type: 'friend-removed', platform: 'vrchat', platformUserId: 'usr_ada' } as const
    expect(after([ada, bea], event, event)).toEqual(['Bea offline'])
  })

  it('takes a presence-snapshot for everyone who is online, and puts nobody on the list', () => {
    const kai = cvrFriend({ platformUserId: 'kai', displayName: 'Kai' })
    const lee = cvrFriend({ platformUserId: 'lee', displayName: 'Lee' })
    const online = (friends: Record<string, InstanceInfo>): BroadcastAdapterEvent => ({
      type: 'presence-snapshot',
      platform: 'chilloutvr',
      entries: Object.entries(friends).map(([platformUserId, instance]) => ({
        platformUserId,
        presence: { state: 'in-game' },
        instance
      }))
    })
    const first = online({ kai: room('Attic'), stranger: room('Attic') })
    expect(after([kai, lee], first)).toEqual(['Kai in-game Attic', 'Lee offline'])
    expect(after([kai, lee], first, online({ lee: room('Beach') }))).toEqual([
      'Kai offline',
      'Lee in-game Beach'
    ])
  })

  it('names a world or group only where a friend is in it now', () => {
    const inGroup = (id: string): Friend => ({ ...ada, instance: room('Attic', { groupId: id }) })
    const world = {
      type: 'world-metadata',
      platform: 'vrchat',
      worldId: 'wrld_Attic',
      worldName: 'The Attic',
      thumbnailUrl: 'https://api.vrchat.cloud/attic.png'
    } as const
    const group = {
      type: 'group-metadata',
      platform: 'vrchat',
      groupId: 'grp_1',
      groupName: 'Pixel Pals',
      groupImageUrl: null
    } as const
    const elsewhere = { ...cy, instance: room('Beach') }
    expect(applyFriendEvent([ada, bea, elsewhere], world)).toEqual([
      {
        ...ada,
        instance: { ...ada.instance, worldName: 'The Attic', thumbnailUrl: world.thumbnailUrl }
      },
      bea,
      elsewhere
    ])
    expect(applyFriendEvent([inGroup('grp_1'), inGroup('grp_2'), bea], group)).toEqual([
      { ...ada, instance: room('Attic', { groupId: 'grp_1', groupName: 'Pixel Pals' }) },
      inGroup('grp_2'),
      bea
    ])
  })

  it.each([
    { type: 'connection', platform: 'vrchat', health: 'live' },
    { type: 'roster-changed', platform: 'vrchat' },
    { type: 'auth-invalidated', platform: 'vrchat' }
  ] as const)('leaves the list alone at $type', (event) => {
    const friends = [ada, bea]
    expect(applyFriendEvent(friends, event)).toBe(friends)
  })
})

describe('withFriendsRead', () => {
  const moved = { ...bea, displayName: 'Bea B.' }

  it('is what a whole list says, with friends where they were before', () => {
    expect(withFriendsRead([ada, bea], [cy, moved], true)).toEqual([moved, cy])
    expect(withFriendsRead([], [cy, bea], true)).toEqual([cy, bea])
  })

  it('keeps whoever a list that is not whole left out', () => {
    expect(withFriendsRead([ada, bea], [cy, moved], false)).toEqual([ada, moved, cy])
  })
})
