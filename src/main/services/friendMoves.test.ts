import { describe, expect, it } from 'vitest'
import { cvrFriend, instanceInfo, vrcFriend } from '@shared/__testutils__/friends'
import { applyFriendEvent } from '@shared/friendsList'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { Friend, InstanceInfo, Platform, VrcFriend } from '@shared/types'
import { FriendMoves, type FriendNews } from './friendMoves'

/** What an event meant, in words: "Ada: online, in-game World A", "2 in party". */
const inWords = ({ moves, hot }: FriendNews): string[] => [
  ...moves.map(({ displayName, kinds, place }) =>
    `${displayName}: ${kinds.join(', ')} ${place?.worldName ?? ''}`.trim()
  ),
  ...hot.map(({ friendCount, instanceId }) => `${friendCount} in ${instanceId}`)
]

function setup(known: { chilloutvr?: Friend[] } = {}): {
  moves: FriendMoves
  /** Hears one event, and gives what it meant. */
  take: (event: BroadcastAdapterEvent) => FriendNews
  /** Hears these events, and says what each new one meant. */
  hear: (...events: BroadcastAdapterEvent[]) => string[]
  setThreshold: (threshold: number) => void
} {
  let threshold = 99
  const moves = new FriendMoves(() => threshold)
  const lists: Record<Platform, Friend[]> = { vrchat: [], chilloutvr: [], ...known }
  const take = (event: BroadcastAdapterEvent): FriendNews => {
    const { platform } = event
    const before = lists[platform]
    lists[platform] = applyFriendEvent(before, event)
    return moves.between(platform, { before, after: lists[platform] })
  }
  return {
    moves,
    take,
    hear: (...events) => events.flatMap((event) => inWords(take(event))),
    setThreshold: (next) => {
      threshold = next
    }
  }
}

const shown = (friend: VrcFriend): BroadcastAdapterEvent => ({
  type: 'friend-presence',
  platform: 'vrchat',
  friend
})
const offline = (id = 'usr_a', name = 'Ada'): BroadcastAdapterEvent =>
  shown(vrcFriend({ platformUserId: id, displayName: name }))
const active = (id = 'usr_a', name = 'Ada'): BroadcastAdapterEvent =>
  shown(vrcFriend({ platformUserId: id, displayName: name, presence: { state: 'active' } }))
/** In the world and instance of this name, or on the way somewhere. */
const inside = (
  place: string | InstanceInfo | null,
  id = 'usr_a',
  facts: Partial<VrcFriend> = {}
): BroadcastAdapterEvent =>
  shown(
    vrcFriend({
      platformUserId: id,
      presence: { state: 'in-game' },
      instance: typeof place === 'string' ? room(place) : place,
      ...facts
    })
  )
const room = (name: string): InstanceInfo =>
  instanceInfo({ worldId: `wrld_${name}`, instanceId: name, worldName: name })

/** ChilloutVR's list of who is online, and where. */
const online = (friends: Record<string, InstanceInfo | null> = {}): BroadcastAdapterEvent => ({
  type: 'presence-snapshot',
  platform: 'chilloutvr',
  entries: Object.entries(friends).map(([platformUserId, instance]) => ({
    platformUserId,
    presence: { state: 'in-game' },
    instance
  }))
})
const kai = cvrFriend({ platformUserId: 'kai', displayName: 'Kai' })
const lee = cvrFriend({ platformUserId: 'lee', displayName: 'Lee' })

describe('FriendMoves', () => {
  it('tells each change once, and nothing about a friend it sees for the first time', () => {
    const { hear } = setup()
    expect(hear(inside('Attic'))).toEqual([])
    expect(hear(inside('Attic'))).toEqual([])
    expect(hear(inside('Beach'))).toEqual(['Ada: in-game Beach'])
    expect(hear(active())).toEqual([])
    expect(hear(inside('Beach'))).toEqual(['Ada: in-game Beach'])
    expect(hear(offline(), offline())).toEqual(['Ada: offline'])
    expect(hear(active(), active())).toEqual(['Ada: online'])
  })

  it('tells coming online straight into a world as both, in order', () => {
    const { hear } = setup()
    expect(hear(offline(), inside('Attic'))).toEqual(['Ada: online, in-game Attic'])
  })

  it('knows no more than "online" of a friend whose instance VRChat does not say', () => {
    const { hear } = setup()
    expect(hear(offline(), inside(null))).toEqual(['Ada: online'])
  })

  it('takes a new world for a move, also when the instance ids are the same', () => {
    const { hear } = setup()
    const at = (worldId: string): BroadcastAdapterEvent =>
      inside(instanceInfo({ worldId, instanceId: '123', worldName: worldId }))
    expect(hear(at('wrld_a'), at('wrld_b'))).toEqual(['Ada: in-game wrld_b'])
  })

  it('tells one move for a friend who travels, and none when they land where they were', () => {
    const { hear } = setup()
    hear(inside('Attic'))
    expect(hear(inside(null), inside('Beach'))).toEqual(['Ada: in-game Beach'])
    expect(hear(inside(null), inside(null), inside('Beach'))).toEqual([])
  })

  it('remembers where a friend set out from only until they arrive somewhere', () => {
    const { hear } = setup()
    hear(inside('Attic'), inside(null), inside('Beach'))
    // After a reconnect the first thing seen of them is that they are on their way.
    hear({ type: 'friend-removed', platform: 'vrchat', platformUserId: 'usr_a' }, inside(null))
    expect(hear(inside('Attic'))).toEqual(['Ada: in-game Attic'])
  })

  it('forgets where friends set out from when the account is gone', () => {
    const { moves, hear } = setup()
    hear(inside('Attic'), inside(null))
    moves.clearPlatform('vrchat')
    expect(hear(inside('Attic'))).toEqual(['Ada: in-game Attic'])
  })

  it('takes no place from a friend who is not in a world', () => {
    const { hear } = setup()
    const stale = vrcFriend({ instance: room('Attic') })
    expect(hear(shown(stale), inside('Attic'))).toEqual(['Ada: online, in-game Attic'])
  })

  it('forgets a friend who is no longer one', () => {
    const { hear } = setup()
    hear(offline())
    expect(
      hear({ type: 'friend-removed', platform: 'vrchat', platformUserId: 'usr_a' }, active())
    ).toEqual([])
  })

  it('names a friend as last heard', () => {
    const { hear } = setup()
    hear(active())
    const renamed = vrcFriend({ displayName: 'Ada L.' })
    expect(hear({ type: 'friend-updated', platform: 'vrchat', friend: renamed })).toEqual([])
    expect(hear({ type: 'friend-offline', platform: 'vrchat', platformUserId: 'usr_a' })).toEqual([
      'Ada L.: offline'
    ])
  })

  it('says that a friend who hides their place moved, not where', () => {
    const { hear } = setup()
    const hidden = { status: 'ask-me' } as const
    expect(hear(offline(), inside('Attic', 'usr_a', hidden))).toEqual(['Ada: online, in-game'])
    expect(hear(inside('Beach', 'usr_a', { status: 'dnd' }))).toEqual(['Ada: in-game'])
  })
})

describe("FriendMoves and ChilloutVR's list of who is online", () => {
  it('tells what is different from the list before', () => {
    const { hear } = setup({ chilloutvr: [kai, lee] })
    const both = online({ kai: room('Attic'), lee: room('Beach') })
    expect(hear(both)).toEqual(['Kai: online, in-game Attic', 'Lee: online, in-game Beach'])
    expect(hear(both)).toEqual([])
    expect(hear(online({ kai: room('Beach') }))).toEqual(['Kai: in-game Beach', 'Lee: offline'])
  })

  it('gives no world until ChilloutVR says which it is, and then takes it for no move', () => {
    const { hear } = setup({ chilloutvr: [kai] })
    const at = (worldId: string, worldName: string): BroadcastAdapterEvent =>
      online({ kai: instanceInfo({ worldId, instanceId: 'i-1', worldName }) })
    hear(online({ kai: room('Attic') }))
    expect(hear(at('i-1', "Kai's room (#42)"))).toEqual(['Kai: in-game'])
    expect(hear(at('w-1', 'Sunset Bay'))).toEqual([])
  })
})

describe('FriendMoves and hot instances', () => {
  /** Ada, Bea and Cy, all offline, with the number of friends that makes a crowd. */
  function crowd(threshold = 2): ReturnType<typeof setup> {
    const world = setup()
    world.setThreshold(threshold)
    world.hear(offline('usr_a'), offline('usr_b'), offline('usr_c'))
    return world
  }
  /** Only the instances that became hot. */
  const hotIn = (told: string[]): string[] => told.filter((line) => /^\d+ in /.test(line))

  it('tells an instance when it reaches the number, not while it stays above it', () => {
    const { take, hear } = crowd()
    expect(hotIn(hear(inside('party', 'usr_a')))).toEqual([])
    expect(take(inside('party', 'usr_b')).hot).toEqual([
      { platform: 'vrchat', instanceId: 'party', friendCount: 2, worldName: 'party' }
    ])
    expect(hotIn(hear(inside('party', 'usr_b'), inside('party', 'usr_c')))).toEqual([])

    // Below the number, and up to it again.
    hear(offline('usr_a'), offline('usr_b'))
    expect(hotIn(hear(inside('party', 'usr_a')))).toEqual(['2 in party'])
  })

  it('reads the number when the friend arrives', () => {
    const { hear, setThreshold } = crowd(3)
    hear(inside('party', 'usr_a'))
    setThreshold(2)
    expect(hotIn(hear(inside('party', 'usr_b')))).toEqual(['2 in party'])
  })

  it('does not tell a group again that was only on its way back', () => {
    const { hear } = crowd()
    hear(inside('party', 'usr_a'), inside('party', 'usr_b'))
    expect(hotIn(hear(inside(null, 'usr_b'), inside('party', 'usr_b')))).toEqual([])
    expect(
      hotIn(
        hear(
          inside(null, 'usr_a'),
          inside(null, 'usr_b'),
          inside('party', 'usr_a'),
          inside('party', 'usr_b')
        )
      )
    ).toEqual([])
  })

  it('tells a group that a friend travels to from somewhere else', () => {
    const { hear } = crowd()
    hear(inside('party', 'usr_a'), inside('elsewhere', 'usr_b'), inside(null, 'usr_b'))
    expect(hotIn(hear(inside('party', 'usr_b')))).toEqual(['2 in party'])
  })

  it('does not count a friend who hides their place, from the moment they do', () => {
    const { hear } = crowd()
    const statusOf = (status: VrcFriend['status']): BroadcastAdapterEvent => ({
      type: 'friend-updated',
      platform: 'vrchat',
      friend: vrcFriend({ platformUserId: 'usr_b', status })
    })
    hear(inside('party', 'usr_a'))
    expect(hotIn(hear(inside('party', 'usr_b', { status: 'dnd' })))).toEqual([])
    expect(hotIn(hear(statusOf('online')))).toEqual(['2 in party'])
    expect(hotIn(hear(statusOf('ask-me'), statusOf('join-me')))).toEqual(['2 in party'])
  })

  it('tells no group out of friends it sees for the first time', () => {
    for (const threshold of [1, 2]) {
      const { hear, setThreshold } = setup()
      setThreshold(threshold)
      expect(hear(inside('party', 'usr_a'), inside('party', 'usr_b'))).toEqual([])
    }
  })

  it('keeps instances of two worlds apart', () => {
    const { hear } = crowd()
    const same = (worldId: string): InstanceInfo => instanceInfo({ worldId, instanceId: 'same' })
    expect(hotIn(hear(inside(same('wrld_a'), 'usr_a'), inside(same('wrld_b'), 'usr_b')))).toEqual(
      []
    )
  })

  it('compares whole ChilloutVR lists, so two friends who swap places are no crowd', () => {
    const { hear, setThreshold } = setup({ chilloutvr: [kai, lee] })
    setThreshold(2)
    hear(online({ kai: room('Attic'), lee: room('Beach') }))
    expect(hotIn(hear(online({ kai: room('Beach'), lee: room('Attic') })))).toEqual([])
    expect(hotIn(hear(online({ kai: room('Beach'), lee: room('Beach') })))).toEqual(['2 in Beach'])
  })

  it('names the world as soon as one friend there knows it', () => {
    const unnamed = instanceInfo({ worldId: 'i-1', instanceId: 'i-1', worldName: 'Label' })
    const named = instanceInfo({ worldId: 'w-1', instanceId: 'i-1', worldName: 'Sunset Bay' })
    const hotWith = (kaiIn: InstanceInfo, leeIn: InstanceInfo): FriendNews['hot'] => {
      const { take, setThreshold } = setup({ chilloutvr: [kai, lee] })
      setThreshold(2)
      return take(online({ kai: kaiIn, lee: leeIn })).hot
    }
    expect(hotWith(unnamed, unnamed)).toMatchObject([{ friendCount: 2, worldName: null }])
    expect(hotWith(unnamed, named)).toMatchObject([{ friendCount: 2, worldName: 'Sunset Bay' }])
  })
})
