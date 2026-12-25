import { describe, expect, it } from 'vitest'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { InstanceInfo, VrcFriend } from '@shared/types'
import { cvrFriend, instanceInfo, vrcFriend } from './__testutils__/friends'
import { FriendMoves, type FriendNews } from './friendMoves'

/** What an event meant, in words: "Ada: online, in-game World A", "2 in party". */
const inWords = ({ moves, hot }: FriendNews): string[] => [
  ...moves.map(({ displayName, kinds, place }) =>
    `${displayName}: ${kinds.join(', ')} ${place?.worldName ?? ''}`.trim()
  ),
  ...hot.map(({ friendCount, instanceId }) => `${friendCount} in ${instanceId}`)
]

function setup(names: Record<string, string> = {}): {
  moves: FriendMoves
  /** Hears these events, and says what each new one meant. */
  hear: (...events: BroadcastAdapterEvent[]) => string[]
  setThreshold: (threshold: number) => void
} {
  let threshold = 99
  const moves = new FriendMoves({
    nameOf: (_platform, id) => names[id] ?? null,
    hotThreshold: () => threshold
  })
  return {
    moves,
    hear: (...events) => events.flatMap((event) => inWords(moves.consume(event))),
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
const live = (platform: 'vrchat' | 'chilloutvr'): BroadcastAdapterEvent => ({
  type: 'connection',
  platform,
  health: 'live'
})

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

  it('takes no place from a friend who is not in a world', () => {
    const { hear } = setup()
    const stale = vrcFriend({ instance: room('Attic') })
    expect(hear(shown(stale), inside('Attic'))).toEqual(['Ada: online, in-game Attic'])
  })

  it('learns from the friends list who was offline, and what the events said stays', () => {
    const { moves, hear } = setup()
    hear(live('vrchat'), inside('Attic', 'usr_b'))
    moves.seedRoster('vrchat', [vrcFriend(), vrcFriend({ platformUserId: 'usr_b' })])
    expect(hear(inside('Attic', 'usr_b'))).toEqual([])
    expect(hear(active())).toEqual(['Ada: online'])
  })

  it.each([live('vrchat'), { type: 'auth-invalidated', platform: 'vrchat' } as const])(
    'starts over at $type: what happened meanwhile is not news',
    (event) => {
      const { hear } = setup()
      hear(offline())
      expect(hear(event, inside('Attic'))).toEqual([])
      expect(hear(offline())).toEqual(['Ada: offline'])
    }
  )

  it('forgets a friend who is no longer one', () => {
    const { hear } = setup()
    hear(offline())
    expect(
      hear({ type: 'friend-removed', platform: 'vrchat', platformUserId: 'usr_a' }, active())
    ).toEqual([])
  })

  it('names a friend as last heard, and never by their id', () => {
    const { hear } = setup()
    const gone: BroadcastAdapterEvent = {
      type: 'friend-offline',
      platform: 'vrchat',
      platformUserId: 'usr_a'
    }
    // Nobody said a name yet, and it is not told later either.
    hear(gone)
    expect(hear(active('usr_a', ' '))).toEqual([])
    expect(hear(active())).toEqual([])

    const renamed = vrcFriend({ displayName: 'Ada L.' })
    expect(hear({ type: 'friend-updated', platform: 'vrchat', friend: renamed })).toEqual([])
    expect(hear(gone)).toEqual(['Ada L.: offline'])
  })

  it('learns nobody from a new profile alone', () => {
    const { hear } = setup()
    const profile = { type: 'friend-updated', platform: 'vrchat', friend: vrcFriend() } as const
    expect(hear(profile, active())).toEqual([])
  })

  it('says that a friend who hides their place moved, not where', () => {
    const { hear } = setup()
    const hidden = { status: 'ask-me' } as const
    expect(hear(offline(), inside('Attic', 'usr_a', hidden))).toEqual(['Ada: online, in-game'])
    expect(hear(inside('Beach', 'usr_a', { status: 'dnd' }))).toEqual(['Ada: in-game'])
  })

  it('knows as many friends as the friends list has', () => {
    const { hear } = setup()
    const ids = Array.from({ length: 3_000 }, (_, index) => `usr_${index}`)
    hear(...ids.map((id) => offline(id)))
    expect(hear(active('usr_0'))).toEqual(['Ada: online'])
  })
})

describe("FriendMoves and ChilloutVR's list of who is online", () => {
  const names = { kai: 'Kai', lee: 'Lee' }

  it('tells what is different from the list before, and nothing from the first', () => {
    const { hear } = setup(names)
    expect(hear(online({ kai: room('Attic') }))).toEqual([])
    expect(hear(online())).toEqual(['Kai: offline'])
    expect(hear(online({ kai: room('Beach') }))).toEqual(['Kai: online, in-game Beach'])
  })

  it('takes the first list after connecting for how things stand', () => {
    const { moves, hear } = setup(names)
    hear(online(), live('chilloutvr'))
    // What the friends list said is older than the first list.
    moves.seedRoster('chilloutvr', [
      cvrFriend({ platformUserId: 'kai', presence: { state: 'in-game' }, instance: room('Attic') }),
      cvrFriend({ platformUserId: 'lee' })
    ])
    expect(hear(online({ lee: room('Attic') }))).toEqual([])
    expect(hear(online({ kai: room('Attic') }))).toEqual([
      'Lee: offline',
      'Kai: online, in-game Attic'
    ])
  })

  it('tells nothing of friends it never saw, however many arrive at once', () => {
    const { hear } = setup(names)
    const both = online({ kai: room('Attic'), lee: room('Beach') })
    expect(hear(online(), both)).toEqual([])
    expect(hear(online(), both)).toEqual([
      'Kai: offline',
      'Lee: offline',
      'Kai: online, in-game Attic',
      'Lee: online, in-game Beach'
    ])
  })

  it('gives no world until ChilloutVR says which it is, and then takes it for no move', () => {
    const { hear } = setup(names)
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
    const { moves, hear } = crowd()
    expect(hotIn(hear(inside('party', 'usr_a')))).toEqual([])
    expect(moves.consume(inside('party', 'usr_b')).hot).toEqual([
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

  it('keeps instances of two worlds, and of two platforms, apart', () => {
    const { hear } = crowd()
    const same = (worldId: string): InstanceInfo => instanceInfo({ worldId, instanceId: 'same' })
    hear(online(), { type: 'friend-offline', platform: 'chilloutvr', platformUserId: 'kai' })
    expect(
      hotIn(
        hear(
          inside(same('wrld_a'), 'usr_a'),
          inside(same('wrld_b'), 'usr_b'),
          online({ kai: same('wrld_a') })
        )
      )
    ).toEqual([])
  })

  it('compares whole ChilloutVR lists, so two friends who swap places are no crowd', () => {
    const { hear, setThreshold } = setup()
    setThreshold(2)
    hear(online({ kai: room('Attic'), lee: room('Beach') }))
    expect(hear(online({ kai: room('Beach'), lee: room('Attic') }))).toEqual([])
  })

  it('names the world as soon as one friend there knows it', () => {
    const { moves, setThreshold, hear } = setup()
    setThreshold(2)
    const unnamed = instanceInfo({ worldId: 'i-1', instanceId: 'i-1', worldName: 'Label' })
    const named = instanceInfo({ worldId: 'w-1', instanceId: 'i-1', worldName: 'Sunset Bay' })
    const hotWith = (kai: InstanceInfo, lee: InstanceInfo): FriendNews['hot'] => {
      hear(live('chilloutvr'), online({ kai: null, lee: null }))
      return moves.consume(online({ kai, lee })).hot
    }
    expect(hotWith(unnamed, unnamed)).toMatchObject([{ friendCount: 2, worldName: null }])
    expect(hotWith(unnamed, named)).toMatchObject([{ friendCount: 2, worldName: 'Sunset Bay' }])
  })

  it('counts nobody from the account before', () => {
    const { moves, hear } = crowd()
    hear(inside('party', 'usr_a'))
    moves.clearPlatform('vrchat')
    hear(offline('usr_b'), offline('usr_c'))
    expect(hotIn(hear(inside('party', 'usr_b')))).toEqual([])
    expect(hotIn(hear(inside('party', 'usr_c')))).toEqual(['2 in party'])
  })
})
