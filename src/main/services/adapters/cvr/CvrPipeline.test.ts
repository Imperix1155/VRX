import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PERSON_ACTIONS } from '@shared/personActions'
import type { AdapterEvent } from '@shared/types'
import { FakeSocket } from '../__testutils__/fakeSocket'
import { CvrPipeline, MAX_UNUSABLE_FULL_SET_RESYNCS } from './CvrPipeline'

const KAI = '11111111-1111-1111-1111-111111111111'
const LOU = '22222222-2222-2222-2222-222222222222'
const NEW = '33333333-3333-3333-3333-333333333333'
const HEADERS = { Username: 'trinity', AccessKey: 'key-1' }
const kai = { Id: KAI, IsOnline: true }
const lou = { Id: LOU, IsOnline: true }

type Entry = Extract<AdapterEvent, { type: 'presence-snapshot' }>['entries'][number]

interface Rig {
  pipeline: CvrPipeline
  sockets: FakeSocket[]
  dialed: [url: string, headers: Record<string, string>][]
  /** Says one thing on the newest connection, and what came of it. */
  say: (frame: unknown) => AdapterEvent | undefined
  /** Says who is online; the answer is everyone who is, or undefined. */
  online: (Data: unknown) => Entry[] | undefined
  /** The connection drops, or was dropped, and the next one opens. */
  reconnect: () => Promise<void>
}

let running: CvrPipeline

async function connected(): Promise<Rig> {
  const sockets: FakeSocket[] = []
  const dialed: Rig['dialed'] = []
  const events: AdapterEvent[] = []
  const pipeline = new CvrPipeline({
    headers: HEADERS,
    onEvent: (event) => events.push(event),
    socketFactory: (url, headers) => {
      const socket = new FakeSocket()
      sockets.push(socket)
      dialed.push([url, headers])
      return socket
    }
  })
  running = pipeline
  pipeline.start()
  await vi.advanceTimersByTimeAsync(0)
  sockets[0]!.fire('open')
  const say = (frame: unknown): AdapterEvent | undefined => {
    events.length = 0
    sockets.at(-1)!.fire('message', JSON.stringify(frame))
    expect(events.length).toBeLessThan(2)
    return events[0]
  }
  const online = (Data: unknown): Entry[] | undefined => {
    const event = say({ ResponseType: 10, Message: null, Data })
    if (event === undefined) return undefined
    if (event.type !== 'presence-snapshot') throw new Error(`unexpected ${event.type}`)
    return event.entries
  }
  const reconnect = async (): Promise<void> => {
    const socket = sockets.at(-1)!
    if (socket.readyState !== 3) socket.fire('close')
    await vi.advanceTimersByTimeAsync(61_000)
    expect(sockets.at(-1)).not.toBe(socket)
    sockets.at(-1)!.fire('open')
  }
  return { pipeline, sockets, dialed, say, online, reconnect }
}

const ids = (entries: Entry[] | undefined): string[] | undefined =>
  entries?.map(({ platformUserId }) => platformUserId)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  running.stop()
  vi.useRealTimers()
})

it('signs in with the headers of any request, never in its address', async () => {
  const { dialed } = await connected()
  expect(dialed).toEqual([['wss://api.chilloutvr.net/1/users/ws', HEADERS]])
})

describe('who is online on ChilloutVR', () => {
  it('comes with the instance each of them is in', async () => {
    const { online } = await connected()
    const Instance = { Id: 'i_abc', Name: 'Chill Lounge', Privacy: 2 }
    expect(
      online([
        { ...kai, IsConnected: true, Instance },
        { ...lou, Instance: null }
      ])
    ).toEqual([
      {
        platformUserId: KAI,
        presence: { state: 'in-game' },
        instance: {
          worldId: 'i_abc',
          instanceId: 'i_abc',
          worldName: 'Chill Lounge',
          thumbnailUrl: null,
          type: 'friends',
          openness: 'friends',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: null,
          userCount: null
        }
      },
      { platformUserId: LOU, presence: { state: 'in-game' }, instance: null }
    ])
  })

  it('is understood in either casing', async () => {
    const { say } = await connected()
    const instance = { id: 'i_abc', name: 'Lounge', privacy: 0 }
    const data = [{ id: KAI.toUpperCase(), isOnline: true, instance }]
    expect(say({ responseType: 10, data })).toMatchObject({
      entries: [{ platformUserId: KAI, instance: { worldName: 'Lounge', type: 'public' } }]
    })
  })

  it('is everybody at first, then one change at a time', async () => {
    const { online } = await connected()
    expect(ids(online([kai, lou]))).toEqual([KAI, LOU])
    const Instance = { Id: 'i_new', Name: 'New', Privacy: 0 }
    expect(online([{ ...kai, Instance }])).toMatchObject([
      { platformUserId: KAI, instance: { instanceId: 'i_new' } },
      { platformUserId: LOU, instance: null }
    ])
    expect(ids(online([{ ...kai, IsOnline: false }]))).toEqual([LOU])
    // Nothing changed: that is an answer too.
    expect(ids(online([]))).toEqual([LOU])
  })

  it.each([
    [0, 'public', 'public', false],
    [1, 'friends-of-friends', 'friends-plus', false],
    [2, 'friends', 'friends', false],
    [3, 'members-only', 'invite', true],
    [4, 'everyone-can-invite', 'invite-plus', false],
    [5, 'owner-must-invite', 'invite', false],
    [6, 'friends-of-members', 'friends-plus', true],
    [7, 'group-public', 'public', true]
  ])('Privacy %i is an instance for %s', async (Privacy, type, openness, isGroup) => {
    const { online } = await connected()
    const [entry] = online([{ ...kai, Instance: { Id: 'i_1', Name: 'x', Privacy } }])!
    expect(entry!.instance).toMatchObject({ type, openness, isGroup })
    expect(entry!.instance).not.toHaveProperty('opennessUnknown')
  })

  it('takes a Privacy it does not know for the most private one, and says so', async () => {
    const { online } = await connected()
    const [entry] = online([{ ...kai, Instance: { Id: 'i_1', Privacy: 8 } }])!
    expect(entry!.instance).toMatchObject({
      type: 'owner-must-invite',
      openness: 'invite',
      opennessUnknown: true,
      worldName: null
    })
  })

  it('stays online in an instance that cannot be read', async () => {
    const { online } = await connected()
    const [first, second] = online([
      { ...kai, Instance: 42 },
      { ...lou, Instance: { Name: 'no id' } }
    ])!
    expect([first!.instance, second!.instance]).toEqual([null, null])
  })

  it('leaves out who cannot be told apart, and says nothing when that is everyone', async () => {
    const { online, sockets } = await connected()
    expect(ids(online([{ nope: true }, { ...kai, Id: 'odd' }, kai, 42]))).toEqual([KAI])
    expect(online([{ nope: true }])).toBeUndefined()
    expect(online(null)).toBeUndefined()
    // The next change says it anyway, so this is no reason to start over.
    expect(sockets[0]!.close).not.toHaveBeenCalled()
  })
})

describe('a first message that cannot be read', () => {
  it.each([[[{ nope: true }, { Id: 'odd' }]], [kai], [null], [undefined]])(
    'makes VRX start over: a change is not everybody (%j)',
    async (Data) => {
      const { online, sockets, reconnect } = await connected()
      const [socket] = sockets
      // As `ws` does it: closing takes a moment, and messages still arrive in it.
      socket!.close.mockImplementationOnce(() => {
        socket!.readyState = 2
      })
      expect(online(Data)).toBeUndefined()
      expect(socket!.close).toHaveBeenCalledOnce()
      expect(online([kai])).toBeUndefined()
      await reconnect()
      expect(ids(online([kai, lou]))).toEqual([KAI, LOU])
    }
  )

  it('does so only a few times until one could be read', async () => {
    const { online, sockets, reconnect } = await connected()
    const startsOver = (): boolean => {
      expect(online([{ nope: true }])).toBeUndefined()
      return sockets.at(-1)!.close.mock.calls.length > 0
    }
    for (let i = 0; i < MAX_UNUSABLE_FULL_SET_RESYNCS; i++) {
      expect(startsOver()).toBe(true)
      await reconnect()
    }
    expect(startsOver()).toBe(false)
    // From here on changes have to do.
    expect(ids(online([kai]))).toEqual([KAI])
    await reconnect()
    online([kai])
    await reconnect()
    expect(startsOver()).toBe(true)
  })
})

describe('after the connection was gone', () => {
  it('forgets who was online, but for those it cannot read now', async () => {
    const { online, reconnect } = await connected()
    const Instance = { Id: 'i_old', Name: 'Old', Privacy: 0 }
    online([{ ...kai, Instance }, lou])
    await reconnect()
    const unreadable = [
      { ...kai, IsOnline: 'yes' },
      { ...lou, Id: NEW, IsOnline: 'yes' }
    ]
    // Kai is still on the list, so they are online; where, nobody knows any more.
    expect(online(unreadable)).toEqual([
      { platformUserId: KAI, presence: { state: 'in-game' }, instance: null }
    ])
    // That holds for this first message alone.
    expect(ids(online([{ ...kai, IsOnline: false }]))).toEqual([])
    expect(online([{ ...kai, IsOnline: 'yes' }])).toBeUndefined()
  })

  it('remembers them until a first message could be read', async () => {
    const { online, reconnect } = await connected()
    online([kai])
    await reconnect()
    expect(online([{ nope: true }, 7])).toBeUndefined()
    await reconnect()
    expect(ids(online([{ ...kai, IsOnline: 'yes' }]))).toEqual([KAI])
  })
})

it('passes on that the friends list changed', async () => {
  const { say } = await connected()
  const changed = { type: 'roster-changed', platform: 'chilloutvr' }
  expect(say({ ResponseType: 11, Data: null })).toEqual(changed)
})

it.each([
  [15, 'invite', { Id: 'inv-1', User: { Id: KAI, Name: 'Kai' } }],
  [20, 'invite-request', { Id: 'req-1', Sender: { Id: KAI, Name: 'Kai' } }],
  [25, 'friend-request', { Id: KAI, Name: 'Kai' }]
])('puts message %i into the inbox as an %s', async (ResponseType, kind, Data) => {
  const { say } = await connected()
  expect(say({ ResponseType, Data: [Data] })).toMatchObject({
    type: 'inbox',
    platform: 'chilloutvr',
    change: { op: 'add', entries: [{ kind, senderId: KAI, senderName: 'Kai' }] }
  })
  expect(say({ ResponseType, Data: [] })).toBeUndefined()
})

it('drops what it does not know or use', async () => {
  const { say } = await connected()
  for (const odd of [
    { ResponseType: 0, Data: {} },
    { ResponseType: 99 },
    { Message: 'x' },
    null,
    7
  ]) {
    expect(say(odd)).toBeUndefined()
  }
})

it('sends an action about one person, or says that it could not', async () => {
  const { pipeline, sockets } = await connected()
  for (const action of PERSON_ACTIONS) expect(pipeline.send(action, KAI)).toBe(true)
  expect(sockets[0]!.sent).toEqual(
    [6, 7, 5, 8, 30, 31].map((RequestType) => ({ RequestType, Data: { id: KAI } }))
  )
  sockets[0]!.fire('close')
  expect(pipeline.send('add', KAI)).toBe(false)
})
