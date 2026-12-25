import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersonAction } from '@shared/personActions'
import type { AdapterEvent, InstanceInfo } from '@shared/types'
import { CVR_ME, cvrMe, signedInCvr, type CvrKit } from './__testutils__/accountKit'
import type { FakeSocket } from './__testutils__/fakeSocket'
import type { Reply } from './__testutils__/fakeWeb'

const KAI = 'a1b2c3d4-0000-4000-8000-000000000009'
const WORLD = '11111111-1111-1111-1111-111111111111'
const GROUP = '22222222-2222-2222-2222-222222222222'
const ROOM = 'i+1111111111111111-111111-111111-11111111'
const ASK_ROOM = `GET /instances/${encodeURIComponent(ROOM)}`
const room = {
  id: ROOM,
  name: 'whatever its host wrote',
  world: { id: WORLD, name: 'SunDown', imageUrl: 'https://files.example/world.png' },
  group: { id: GROUP, name: 'Users', image: 'https://files.example/group.png' },
  currentPlayerCount: 5,
  instanceSettingPrivacy: 0,
  members: [{ id: KAI.toUpperCase(), name: 'Kai' }, { id: 'odd' }]
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('ChilloutVR’s friends list', () => {
  const FRIENDS = 'GET /friends'
  const kai = { id: KAI.toUpperCase(), name: 'Kai', imageUrl: 'https://files.example/kai.png' }

  it('is read with one request, and says nothing about where anyone is', async () => {
    const kit = await signedInCvr()
    kit.web.on(FRIENDS, [{ ...kai, categories: ['friends_1'] }])
    const begun = vi.fn(() => expect(kit.web.asked).toEqual([]))
    expect(await kit.adapter.getFriends(begun)).toEqual({
      completeness: 'complete',
      friends: [
        {
          platform: 'chilloutvr',
          platformUserId: KAI,
          displayName: 'Kai',
          avatarUrl: 'https://files.example/kai.png',
          presence: { state: 'offline' },
          status: null,
          statusDescription: null,
          trustRank: null,
          instance: null
        }
      ]
    })
    expect(begun).toHaveBeenCalledOnce()
    expect(kit.web.asked).toEqual([FRIENDS])
    // The categories come along, so the user's favorites need no request for them.
    expect(kit.adapter.friendFavoriteGroups()).toEqual(new Map([[KAI, ['friends_1']]]))
  })

  it('is partial when somebody on it cannot be read, and a failure when nobody can', async () => {
    const kit = await signedInCvr()
    kit.web.on(FRIENDS, [kai, { id: 'odd', name: 'Odd' }])
    expect(await kit.adapter.getFriends()).toMatchObject({
      friends: [{ displayName: 'Kai' }],
      completeness: 'partial'
    })
    kit.web.on(FRIENDS, [{ id: 'odd', name: 'Odd' }])
    await expect(kit.adapter.getFriends()).rejects.toThrow('No ChilloutVR friend')
    // Nobody on it at all is an answer.
    kit.web.on(FRIENDS, [])
    expect(await kit.adapter.getFriends()).toEqual({ friends: [], completeness: 'complete' })
  })
})

/** Opens the live connection and says over it who is where. */
async function live(kit: CvrKit): Promise<{
  events: AdapterEvent[]
  socket: FakeSocket
  /** Kai is online, in this instance or in a private one. */
  say: (instance: object | null) => void
  /** Where the window last heard Kai is, and how often it heard anything. */
  seen: () => (InstanceInfo | null | undefined)[]
}> {
  const events = kit.listen()
  await vi.advanceTimersByTimeAsync(0)
  const { socket } = kit.sockets[0]!
  socket.fire('open')
  const say = (Instance: object | null): void => {
    const Data = [{ Id: KAI, IsOnline: true, Instance }]
    kit.sockets.at(-1)!.socket.fire('message', JSON.stringify({ ResponseType: 10, Data }))
  }
  const seen = (): (InstanceInfo | null | undefined)[] =>
    events
      .filter((event) => event.type === 'presence-snapshot')
      .map(({ entries }) => entries.find((entry) => entry.platformUserId === KAI)?.instance)
  return { events, socket, say, seen }
}

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)
const sunDown = { Id: ROOM, Name: 'Party!', Privacy: 0 }
/** All the live connection says, and what VRX asked for besides. */
const bare = {
  worldId: ROOM,
  instanceId: ROOM,
  worldName: 'Party!',
  groupId: null,
  userCount: null
}
const whole = {
  worldId: WORLD,
  instanceId: ROOM,
  worldName: 'SunDown',
  thumbnailUrl: 'https://files.example/world.png',
  type: 'public',
  groupId: GROUP,
  groupName: 'Users',
  groupImageUrl: 'https://files.example/group.png',
  userCount: 5
}

describe('the room a friend is in', () => {
  it('is said at once, and once more when VRX knows more about it', async () => {
    const kit = await signedInCvr()
    const answer = kit.web.hold(ASK_ROOM)
    const { say, seen } = await live(kit)
    // However often ChilloutVR says it, VRX asks once.
    for (let i = 0; i < 3; i++) say(sunDown)
    await settle()
    expect(kit.web.asked).toEqual([ASK_ROOM])
    expect(seen()).toMatchObject([bare, bare, bare])
    answer(room)
    await settle()
    expect(seen()).toHaveLength(4)
    expect(seen()[3]).toMatchObject(whole)
    // Who else is in there costs nothing more.
    expect(kit.adapter.instanceMembers(ROOM)).toEqual([{ platformUserId: KAI, displayName: 'Kai' }])
    expect(kit.adapter.instanceMembers('another')).toBeNull()
    expect(kit.web.asked).toHaveLength(1)
  })

  it('is looked up again after five minutes, and keeps its name until then', async () => {
    const kit = await signedInCvr()
    kit.web.on(ASK_ROOM, room)
    const { say, seen } = await live(kit)
    say(sunDown)
    await settle()
    say(null)
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
    say(sunDown)
    await settle()
    expect(kit.web.asked).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    const answer = kit.web.hold(ASK_ROOM)
    say(sunDown)
    await settle()
    expect(seen().at(-1)).toMatchObject(whole)
    answer({ ...room, currentPlayerCount: 9 })
    await settle()
    expect(seen().at(-1)).toMatchObject({ ...whole, userCount: 9 })
  })

  it.each<[string, Reply, unknown]>([
    ['is gone', 404, null],
    ['is private', 403, null],
    ['cannot be read', 200, { surprise: true }]
  ])('stays as the live connection has it when it %s', async (_, reply, data) => {
    const kit = await signedInCvr()
    kit.web.on(ASK_ROOM, data, reply)
    const { say, seen } = await live(kit)
    say(sunDown)
    await settle()
    expect(seen()).toHaveLength(1)
    expect(seen()[0]).toMatchObject(bare)
    say(sunDown)
    await settle()
    expect(kit.web.asked.filter((what) => what === ASK_ROOM)).toHaveLength(1)
  })

  it('is open to whom the live connection says, which knows better than the read', async () => {
    const kit = await signedInCvr()
    kit.web.on(ASK_ROOM, room)
    const { say, seen } = await live(kit)
    // Not a value VRX knows: shown as the most private one, and marked as a guess.
    say({ ...sunDown, Privacy: 8 })
    await settle()
    expect(seen().at(-1)).toMatchObject({
      worldName: 'SunDown',
      type: 'owner-must-invite',
      opennessUnknown: true
    })
  })

  it('is not said again when they left before VRX knew more', async () => {
    const kit = await signedInCvr()
    const answer = kit.web.hold(ASK_ROOM)
    const { say, seen } = await live(kit)
    say(sunDown)
    say(null)
    await settle()
    answer(room)
    await settle()
    expect(seen()).toEqual([expect.objectContaining(bare), null])
  })

  it('is not said again when a lookup ends between two connections', async () => {
    const kit = await signedInCvr()
    const answer = kit.web.hold(ASK_ROOM)
    const { say, seen, socket } = await live(kit)
    say(sunDown)
    await settle()
    socket.fire('close')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(kit.sockets.length).toBeGreaterThan(1)
    kit.sockets.at(-1)!.socket.fire('open')
    answer(room)
    await settle()
    expect(seen()).toHaveLength(1)
    // Nobody is there any more, as the new connection says.
    say(null)
    expect(seen()).toEqual([expect.anything(), null])
  })

  it('is neither said nor known once the session is over', async () => {
    const kit = await signedInCvr()
    kit.web.on(ASK_ROOM, room)
    const { say, seen } = await live(kit)
    say(sunDown)
    await settle()
    expect(kit.adapter.instanceMembers(ROOM)).not.toBeNull()
    const other = 'i+2222222222222222-222222-222222-22222222'
    const answer = kit.web.hold(`GET /instances/${encodeURIComponent(other)}`)
    say({ ...sunDown, Id: other })
    await settle()
    const before = seen().length
    kit.adapter.clearSession()
    answer({ ...room, id: other }, { isLate: true })
    await settle()
    expect(seen()).toHaveLength(before)
    kit.web.on('POST /users/auth', cvrMe({ username: 'morpheus', accessKey: 'key-2' }))
    await kit.adapter.login({ username: 'morpheus', password: 'x' })
    expect(kit.adapter.instanceMembers(ROOM)).toBeNull()
  })
})

describe('an action about one person', () => {
  const act = (kit: CvrKit, action: PersonAction, userId = KAI): Promise<void> =>
    kit.adapter.act(action, { userId, requestId: null }, kit.adapter.captureLease()!)

  it('is one frame on the live connection, and no request', async () => {
    const kit = await signedInCvr()
    const { socket } = await live(kit)
    expect(kit.adapter.canAct()).toBe(true)
    const actions: PersonAction[] = ['add', 'accept', 'decline', 'unfriend', 'block', 'unblock']
    for (const action of actions) await act(kit, action)
    expect(socket.sent).toEqual(
      [5, 6, 7, 8, 30, 31].map((RequestType) => ({ RequestType, Data: { id: KAI } }))
    )
    expect(kit.web.asked).toEqual([])
  })

  it('is not sent while that connection is closed', async () => {
    const kit = await signedInCvr()
    expect(kit.adapter.canAct()).toBe(false)
    await expect(act(kit, 'add')).rejects.toMatchObject({ name: 'SocketClosedError' })
    const { socket } = await live(kit)
    socket.fire('close')
    expect(kit.adapter.canAct()).toBe(false)
    await expect(act(kit, 'add')).rejects.toMatchObject({ name: 'SocketClosedError' })
    expect(socket.sent).toEqual([])
  })

  it('is refused for the user themselves and for an odd id', async () => {
    const kit = await signedInCvr()
    const { socket } = await live(kit)
    for (const nobody of [CVR_ME, 'a b', '']) {
      await expect(act(kit, 'block', nobody)).rejects.toMatchObject({ name: 'ActionRefusedError' })
    }
    expect(socket.sent).toEqual([])
  })

  it('waits for a “slow down” to pass, and for nobody who signed out', async () => {
    const kit = await signedInCvr()
    const { socket } = await live(kit)
    const lease = kit.adapter.captureLease()!
    kit.web.on('GET /friends', null, { status: 429, headers: { 'Retry-After': '30' } })
    await expect(kit.adapter.getFriends()).rejects.toThrow()
    await expect(act(kit, 'add')).rejects.toMatchObject({ name: 'RateLimitError' })
    await vi.advanceTimersByTimeAsync(40_000)
    await act(kit, 'add')
    expect(socket.sent).toHaveLength(1)
    kit.adapter.clearSession()
    const late = kit.adapter.act('add', { userId: KAI, requestId: null }, lease)
    await expect(late).rejects.toMatchObject({ name: 'RequestCancelledError' })
    expect(socket.sent).toHaveLength(1)
  })
})
