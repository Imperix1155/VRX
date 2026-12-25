import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cvrFriend, instanceInfo, vrcFriend } from '@shared/__testutils__/friends'
import { numbers } from '@shared/__testutils__/numbers'
import type { BroadcastAdapterEvent, FriendsAnswer } from '@shared/ipc'
import type { Friend, InstanceInfo, Platform } from '@shared/types'
import log from '../logger'
import { RateLimitError } from './adapters/errors'
import type { FriendRoster, RosterCompleteness } from './adapters/IPlatformAdapter'
import { FriendLists } from './friendLists'

vi.mock('../logger', () => ({ default: { warn: vi.fn() } }))

beforeEach(() => vi.clearAllMocks())

const room = (name: string): InstanceInfo =>
  instanceInfo({ worldId: `wrld_${name}`, instanceId: name, worldName: name })
const inside = (friend: Friend, name: string): Friend => ({
  ...friend,
  presence: { state: 'in-game' },
  instance: room(name)
})

const ada = vrcFriend({ platformUserId: 'ada', displayName: 'Ada' })
const bea = vrcFriend({ platformUserId: 'bea', displayName: 'Bea' })
const kai = cvrFriend({ platformUserId: 'kai', displayName: 'Kai' })
const lee = cvrFriend({ platformUserId: 'lee', displayName: 'Lee' })

const connection = (
  platform: Platform,
  health: 'live' | 'reconnecting' = 'live'
): BroadcastAdapterEvent => ({ type: 'connection', platform, health })
const shown = (friend: Friend): BroadcastAdapterEvent => ({
  type: 'friend-presence',
  platform: friend.platform,
  friend
})
const removed = ({ platform, platformUserId }: Friend): BroadcastAdapterEvent => ({
  type: 'friend-removed',
  platform,
  platformUserId
})
/** ChilloutVR's list of who is online, and where. */
const online = (friends: Record<string, string> = {}): BroadcastAdapterEvent => ({
  type: 'presence-snapshot',
  platform: 'chilloutvr',
  entries: Object.entries(friends).map(([platformUserId, name]) => ({
    platformUserId,
    presence: { state: 'in-game' },
    instance: room(name)
  }))
})
const rosterChanged: BroadcastAdapterEvent = { type: 'roster-changed', platform: 'chilloutvr' }

/** A read an adapter was asked for. */
interface Read {
  platform: Platform
  /** Its first request goes out. */
  begin: () => void
  answer: (friends: Friend[], completeness?: RosterCompleteness) => Promise<void>
  fail: (error: Error) => Promise<void>
}

/** Lets everything that waits on a settled read run. */
const settle = async (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function setup(onRead = vi.fn()): {
  lists: FriendLists
  reads: Read[]
  onRead: typeof onRead
  hear: (...events: BroadcastAdapterEvent[]) => void
  /** Reads a list that answers with these friends. */
  readAll: (platform: Platform, friends: Friend[]) => Promise<void>
} {
  const reads: Read[] = []
  const adapter = (
    platform: Platform
  ): { getFriends: (begun?: () => void) => Promise<FriendRoster> } => ({
    getFriends: (begun) => {
      const { promise, resolve, reject } = Promise.withResolvers<FriendRoster>()
      const read: Read = {
        platform,
        begin: () => begun?.(),
        answer: async (friends, completeness = 'complete') => {
          read.begin()
          resolve({ friends, completeness })
          await settle()
        },
        fail: async (error) => {
          reject(error)
          await settle()
        }
      }
      reads.push(read)
      return promise
    }
  })
  const lists = new FriendLists(
    new Map([
      ['vrchat', adapter('vrchat')],
      ['chilloutvr', adapter('chilloutvr')]
    ]),
    onRead
  )
  return {
    lists,
    reads,
    onRead,
    hear: (...events) => events.forEach((event) => lists.consume(event)),
    readAll: async (platform, friends) => {
      const answer = lists.read(platform)
      await settle()
      await reads.at(-1)!.answer(friends)
      await answer
    }
  }
}

describe('FriendLists: a list that was read, and the live events', () => {
  it('puts what happened since the first request on top of the answer', async () => {
    const { lists, reads, hear, onRead } = setup()
    hear(connection('vrchat'), shown(inside(ada, 'Attic')))
    const answer = lists.read('vrchat')
    await settle()
    hear(shown(inside(ada, 'Beach')))
    reads[0]!.begin()
    // Later requests of the same read say so too, and only the first counts.
    hear(shown(inside(bea, 'Attic')))
    reads[0]!.begin()
    await reads[0]!.answer([inside(ada, 'Cellar'), bea])

    const friends = [inside(ada, 'Cellar'), inside(bea, 'Attic')]
    expect(await answer).toEqual({ friends, revision: lists.revision, isWhole: true })
    expect(lists.revision).toBe(4)
    expect(onRead.mock.calls).toEqual([['vrchat', friends, 'complete']])
  })

  it('does not bring back a friend who was removed during the read', async () => {
    const { lists, reads, hear } = setup()
    void lists.read('vrchat')
    await settle()
    reads[0]!.begin()
    hear(removed(ada))
    await reads[0]!.answer([ada, bea])
    expect(lists.friends('vrchat')).toEqual([bea])
    expect(lists.isFriend('vrchat', 'ada')).toBe(false)
  })

  it("puts ChilloutVR's latest list of who is online on every list that is read", async () => {
    const { lists, readAll, hear } = setup()
    hear(connection('chilloutvr'), online({ kai: 'Attic' }))
    await readAll('chilloutvr', [kai, lee])
    expect(lists.friends('chilloutvr')).toEqual([inside(kai, 'Attic'), lee])
    await readAll('chilloutvr', [kai, lee])
    expect(lists.friends('chilloutvr')).toEqual([inside(kai, 'Attic'), lee])

    // Without a connection nobody says who is online.
    hear(connection('chilloutvr', 'reconnecting'))
    await readAll('chilloutvr', [kai, lee])
    expect(lists.friends('chilloutvr')).toEqual([kai, lee])
  })

  it('keeps whoever a list that is not whole left out, and says so', async () => {
    const { lists, reads, readAll, onRead } = setup()
    const first = lists.read('vrchat')
    await settle()
    await reads[0]!.answer([ada], 'partial')
    expect(await first).toMatchObject({ friends: [ada], isWhole: false })
    expect(lists.friends('vrchat')).toEqual([ada])
    await readAll('vrchat', [ada, bea])

    const second = lists.read('vrchat')
    await settle()
    await reads[2]!.answer([inside(bea, 'Attic')], 'partial')
    // Everyone is known by now, whatever this one left out.
    expect(await second).toMatchObject({ friends: [ada, inside(bea, 'Attic')], isWhole: true })
    expect(onRead.mock.calls.map(([, , completeness]) => completeness as unknown)).toEqual([
      'partial',
      'complete',
      'partial'
    ])
  })

  it('answers although somebody could not take the list in', async () => {
    const { lists, readAll } = setup(
      vi.fn(() => {
        throw new Error('disk full')
      })
    )
    await readAll('vrchat', [ada])
    expect(lists.friends('vrchat')).toEqual([ada])
    expect(vi.mocked(log.warn).mock.calls).toEqual([
      [
        'a friends list was read but not taken in everywhere',
        { platform: 'vrchat', message: 'disk full' }
      ]
    ])
  })

  it('knows no list before the first one, only who it heard of', () => {
    const { lists, hear } = setup()
    expect(lists.friends('vrchat')).toBeNull()
    hear(shown(ada))
    expect(lists.friends('vrchat')).toBeNull()
    expect(lists.nameOf('vrchat', 'ada')).toBe('Ada')
    expect(lists.nameOf('vrchat', 'bea')).toBeNull()
    expect(lists.isFriend('chilloutvr', 'ada')).toBe(false)
  })
})

describe('FriendLists: one read at a time', () => {
  it('gives everyone who asks meanwhile the same answer', async () => {
    const { lists, reads } = setup()
    const first = lists.read('vrchat')
    await settle()
    reads[0]!.begin()
    expect(lists.read('vrchat')).toBe(first)
    await reads[0]!.answer([ada])
    expect(reads).toHaveLength(1)
    void lists.read('vrchat')
    await settle()
    expect(reads).toHaveLength(2)
  })

  it.each([
    ['a new connection', 'vrchat', connection('vrchat')],
    ['a changed list', 'chilloutvr', rosterChanged]
  ] as const)('reads once more for whoever asks after %s', async (_what, platform, event) => {
    const { lists, reads, hear } = setup()
    const friends = platform === 'vrchat' ? [ada] : [kai]
    const first = lists.read(platform)
    await settle()
    reads[0]!.begin()
    hear(event)
    const second = lists.read(platform)
    // The next read has not begun either, so it covers this change too.
    hear(event)
    expect(lists.read(platform)).toBe(second)
    await settle()
    expect(reads).toHaveLength(1)

    await reads[0]!.answer([])
    expect((await first).friends).toEqual([])
    expect(reads).toHaveLength(2)
    await reads[1]!.answer(friends)
    expect((await second).friends).toEqual(friends)
  })

  it('needs no other read for a change before the first request', async () => {
    const { lists, reads, hear } = setup()
    const first = lists.read('vrchat')
    await settle()
    hear(connection('vrchat'))
    expect(lists.read('vrchat')).toBe(first)
    await reads[0]!.answer([ada])
    expect(lists.locate('vrchat', 'ada')).toEqual({ ok: true, friend: ada })
  })

  it('answers with the list from a moment ago when the next read is refused', async () => {
    const { lists, reads, hear } = setup()
    void lists.read('vrchat')
    await settle()
    reads[0]!.begin()
    hear(connection('vrchat'))
    const second = lists.read('vrchat')
    await reads[0]!.answer([ada])
    hear(shown(inside(ada, 'Attic')))
    await reads[1]!.fail(new RateLimitError(1_000))
    expect(await second).toEqual({
      friends: [inside(ada, 'Attic')],
      revision: lists.revision,
      isWhole: true
    })
  })

  it('fails when nothing was read just before, and reads again for the next one', async () => {
    const { lists, reads, hear } = setup()
    const first = lists.read('vrchat')
    first.catch(() => undefined)
    await settle()
    reads[0]!.begin()
    hear(connection('vrchat'))
    const second = lists.read('vrchat')
    await reads[0]!.fail(new Error('offline'))
    await expect(first).rejects.toThrow('offline')
    const refused = expect(second).rejects.toThrow(RateLimitError)
    await reads[1]!.fail(new RateLimitError(1_000))
    await refused
    expect(lists.friends('vrchat')).toBeNull()

    const third = lists.read('vrchat')
    await settle()
    await reads[2]!.answer([ada])
    expect((await third).friends).toEqual([ada])
  })

  it('keeps the two platforms apart', async () => {
    const { lists, reads, hear } = setup()
    void lists.read('vrchat')
    void lists.read('chilloutvr')
    await settle()
    reads.forEach((read) => read.begin())
    hear(rosterChanged)
    await reads[0]!.answer([ada])
    await reads[1]!.answer([kai])
    expect(reads.map(({ platform }) => platform)).toEqual(['vrchat', 'chilloutvr'])
    expect(lists.friends('vrchat')).toEqual([ada])
    expect(lists.friends('chilloutvr')).toEqual([kai])
  })
})

describe('FriendLists: when the session or the account is gone', () => {
  it('holds nothing any more, and takes nothing from a read that still ran', async () => {
    const { lists, reads, hear, onRead } = setup()
    hear(connection('vrchat'), shown(inside(ada, 'Attic')))
    const before = lists.read('vrchat')
    const gone = expect(before).rejects.toThrow('Session ended')
    await settle()
    lists.clearPlatform('vrchat')
    expect(lists.isFriend('vrchat', 'ada')).toBe(false)

    // The next account's read waits for nothing.
    const next = lists.read('vrchat')
    await settle()
    await reads[0]!.answer([ada])
    await gone
    expect(onRead).not.toHaveBeenCalled()
    await reads[1]!.answer([bea])
    expect((await next).friends).toEqual([bea])
  })

  it('ends a read that was still waiting', async () => {
    const { lists, reads, hear } = setup()
    void lists.read('vrchat')
    await settle()
    reads[0]!.begin()
    hear(connection('vrchat'))
    const waiting = expect(lists.read('vrchat')).rejects.toThrow('Session ended')
    lists.clearPlatform('vrchat')
    await reads[0]!.fail(new Error('Session ended')).catch(() => undefined)
    await waiting
    expect(reads).toHaveLength(1)
  })

  it('does not answer with the list from a moment ago', async () => {
    const { lists, reads, hear } = setup()
    void lists.read('vrchat')
    await settle()
    reads[0]!.begin()
    hear(connection('vrchat'))
    const second = expect(lists.read('vrchat')).rejects.toThrow('Session ended')
    await reads[0]!.answer([ada])
    lists.clearPlatform('vrchat')
    await reads[1]!.fail(new RateLimitError(1_000))
    await second
  })
})

describe('FriendLists: where a friend is', () => {
  const stale = { ok: false, reason: 'stale' }

  it('is sure of a VRChat friend read or heard of over the open connection', async () => {
    const { lists, readAll, hear } = setup()
    await readAll('vrchat', [inside(ada, 'Attic'), bea])
    expect(lists.locate('vrchat', 'ada')).toEqual(stale)

    hear(connection('vrchat'))
    expect(lists.locate('vrchat', 'ada')).toEqual(stale)
    hear(shown(inside(ada, 'Beach')))
    expect(lists.locate('vrchat', 'ada')).toEqual({ ok: true, friend: inside(ada, 'Beach') })
    expect(lists.locate('vrchat', 'bea')).toEqual(stale)
    await readAll('vrchat', [inside(ada, 'Beach'), bea])
    expect(lists.locate('vrchat', 'bea')).toEqual({ ok: true, friend: bea })

    hear(connection('vrchat', 'reconnecting'))
    expect(lists.locate('vrchat', 'ada')).toEqual(stale)
    hear(connection('vrchat'), {
      type: 'friend-offline',
      platform: 'vrchat',
      platformUserId: 'ada'
    })
    expect(lists.locate('vrchat', 'ada')).toMatchObject({ ok: true, friend: { instance: null } })
  })

  it('is not sure of what a read says that began under the connection before', async () => {
    const { lists, reads, hear } = setup()
    hear(connection('vrchat'))
    void lists.read('vrchat')
    await settle()
    reads[0]!.begin()
    hear(connection('vrchat', 'reconnecting'), connection('vrchat'))
    await reads[0]!.answer([inside(ada, 'Attic')])
    expect(lists.locate('vrchat', 'ada')).toEqual(stale)
  })

  it('is sure only of the friends a list that is not whole has', async () => {
    const { lists, reads, readAll, hear } = setup()
    await readAll('vrchat', [ada, bea])
    hear(connection('vrchat'))
    void lists.read('vrchat')
    await settle()
    await reads[1]!.answer([ada], 'partial')
    expect(lists.locate('vrchat', 'ada')).toEqual({ ok: true, friend: ada })
    expect(lists.locate('vrchat', 'bea')).toEqual(stale)
  })

  it('is sure of everyone on ChilloutVR once it said who is online', async () => {
    const { lists, readAll, hear } = setup()
    hear(connection('chilloutvr'))
    await readAll('chilloutvr', [kai, lee])
    expect(lists.locate('chilloutvr', 'lee')).toEqual(stale)
    hear(online({ kai: 'Attic' }))
    expect(lists.locate('chilloutvr', 'kai')).toEqual({ ok: true, friend: inside(kai, 'Attic') })
    expect(lists.locate('chilloutvr', 'lee')).toEqual({ ok: true, friend: lee })
    hear(connection('chilloutvr', 'reconnecting'))
    expect(lists.locate('chilloutvr', 'kai')).toEqual(stale)
  })

  it('knows who is no friend once a whole list was read', async () => {
    const { lists, reads, readAll } = setup()
    expect(lists.locate('vrchat', 'nobody')).toEqual(stale)
    void lists.read('vrchat')
    await settle()
    await reads[0]!.answer([ada], 'partial')
    expect(lists.locate('vrchat', 'nobody')).toEqual(stale)
    await readAll('vrchat', [ada])
    expect(lists.locate('vrchat', 'nobody')).toEqual({ ok: false, reason: 'unknown-friend' })
  })
})

describe('FriendLists: what one event changed', () => {
  const names = ({ before, after }: ReturnType<FriendLists['consume']>): string[][] =>
    [before, after].map((friends) =>
      friends.map(({ displayName, instance }) => `${displayName} ${instance?.worldName ?? '-'}`)
    )

  it('has only friends it was sure about, so a first sight is no change', async () => {
    const { lists, readAll, hear } = setup()
    await readAll('vrchat', [ada, bea])
    hear(connection('vrchat'))
    expect(names(lists.consume(shown(inside(ada, 'Attic'))))).toEqual([[], ['Ada Attic']])
    expect(names(lists.consume(shown(inside(ada, 'Beach'))))).toEqual([
      ['Ada Attic'],
      ['Ada Beach']
    ])
    await readAll('vrchat', [inside(ada, 'Beach'), bea])
    expect(names(lists.consume(shown(inside(bea, 'Beach'))))).toEqual([
      ['Ada Beach', 'Bea -'],
      ['Ada Beach', 'Bea Beach']
    ])
    expect(names(lists.consume(connection('vrchat')))).toEqual([['Ada Beach', 'Bea Beach'], []])
  })

  it("takes ChilloutVR's first list of who is online for how things stand", async () => {
    const { lists, readAll, hear } = setup()
    hear(connection('chilloutvr'))
    await readAll('chilloutvr', [kai, lee])
    expect(names(lists.consume(online({ kai: 'Attic' })))).toEqual([[], ['Kai Attic', 'Lee -']])
    expect(names(lists.consume(online({ lee: 'Attic' })))).toEqual([
      ['Kai Attic', 'Lee -'],
      ['Kai -', 'Lee Attic']
    ])
  })
})

describe('FriendLists: whatever order things happen in', () => {
  const byId = (friends: Iterable<Friend>): Friend[] =>
    [...friends].sort((a, b) => a.platformUserId.localeCompare(b.platformUserId))

  it('ends with what VRChat has, also when friends move between the pages of a read', async () => {
    for (let seed = 1; seed <= 200; seed++) {
      const next = numbers(seed)
      const { lists, reads, hear } = setup()
      const people = Array.from({ length: 6 }, (_, index) =>
        vrcFriend({ platformUserId: `usr_${index}`, displayName: `Friend ${index}` })
      )
      const truth = new Map(people.slice(0, 3).map((friend) => [friend.platformUserId, friend]))
      const answers: Promise<FriendsAnswer>[] = []
      let page: Friend[] | null = null
      hear(connection('vrchat'))
      for (let step = 0; step < 40; step++) {
        const friend = people[next(people.length)]!
        const id = friend.platformUserId
        const read = reads.at(-1)
        switch (next(5)) {
          case 0:
          case 1: {
            const now = inside(friend, `Room ${next(4)}`)
            truth.set(id, now as typeof friend)
            hear({ type: 'friend-presence', platform: 'vrchat', friend: now })
            break
          }
          case 2:
            truth.delete(id)
            hear(removed(friend))
            break
          case 3:
            if (page !== null) {
              // One more page: friends as they are at this moment.
              const seen = truth.get(id)
              if (seen !== undefined)
                page = [...page.filter((row) => row.platformUserId !== id), seen]
            } else {
              answers.push(lists.read('vrchat'))
              await settle()
              reads.at(-1)!.begin()
              page = byId(truth.values())
            }
            break
          case 4:
            if (page !== null) await read!.answer(page)
            page = null
        }
      }
      if (page !== null) await reads.at(-1)!.answer(page)
      await Promise.all(answers)
      if (answers.length === 0) continue
      expect(byId(lists.friends('vrchat')!), `seed ${seed}`).toEqual(byId(truth.values()))
    }
  })
})
