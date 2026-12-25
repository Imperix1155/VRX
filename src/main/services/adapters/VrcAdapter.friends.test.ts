import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdapterEvent, Friend } from '@shared/types'
import { signedInVrc, VRC_ME, vrcMe, type VrcKit } from './__testutils__/accountKit'
import { VRC_NAMES_SAVE_DELAY_MS } from './vrchat/VrcNames'

const ME = 'GET /auth/user'
const THERE = 'GET /auth/user/friends?offset=0&n=100&offline=false'
const AWAY = 'GET /auth/user/friends?offset=0&n=100&offline=true'
const PICTURE = 'https://api.vrchat.cloud/api/1/image/file_1/1/256'
const LOCATION = 'wrld_a:1~group(grp_a)~groupAccessType(public)'
const DAY_MS = 86_400_000

const ada = { id: 'usr_ada', displayName: 'Ada', status: 'join me', location: LOCATION, tags: [] }
const named = {
  worldName: 'The Grid',
  thumbnailUrl: PICTURE,
  groupName: 'Users',
  groupImageUrl: null
}
const unnamed = { worldName: null, thumbnailUrl: null, groupName: null, groupImageUrl: null }
const worldNews = {
  type: 'world-metadata',
  platform: 'vrchat',
  worldId: 'wrld_a',
  worldName: 'The Grid',
  thumbnailUrl: PICTURE
}
const groupNews = {
  type: 'group-metadata',
  platform: 'vrchat',
  groupId: 'grp_a',
  groupName: 'Users',
  groupImageUrl: null
}

/** VRChat with one friend, in a room of a group, and the names of both. */
async function withAda(options: Parameters<typeof signedInVrc>[0] = {}): Promise<VrcKit> {
  const kit = await signedInVrc(options)
  kit.web.on(ME, vrcMe({ onlineFriends: ['usr_ada'] }))
  kit.web.on(THERE, [ada])
  kit.web.on(AWAY, [])
  kit.web.on('GET /worlds/wrld_a', { name: 'The Grid', thumbnailImageUrl: PICTURE })
  kit.web.on('GET /groups/grp_a', { name: 'Users', iconUrl: '' })
  return kit
}

const adaIn = (friends: readonly Friend[]): Friend | undefined =>
  friends.find((friend) => friend.platformUserId === 'usr_ada')

/** Opens the live connection and says what came over it. */
async function live(kit: VrcKit): Promise<{
  events: AdapterEvent[]
  say: (type: string, content: unknown) => void
}> {
  const events = kit.listen()
  await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
  const { socket } = kit.sockets[0]!
  socket.fire('open')
  events.length = 0
  const say = (type: string, content: unknown): void =>
    socket.fire('message', JSON.stringify({ type, content: JSON.stringify(content) }))
  return { events, say }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('VRChat’s friends list', () => {
  it('asks who is where first, then for everybody', async () => {
    const kit = await withAda()
    const begun = vi.fn(() => expect(kit.web.asked).toEqual([]))
    const { friends, completeness } = await kit.adapter.getFriends(begun)
    expect(begun).toHaveBeenCalledOnce()
    expect(kit.web.asked.slice(0, 3)).toEqual([ME, THERE, AWAY])
    expect(completeness).toBe('complete')
    expect(friends).toEqual([
      expect.objectContaining({
        platformUserId: 'usr_ada',
        presence: { state: 'in-game' },
        status: 'join-me',
        instance: expect.objectContaining({ worldId: 'wrld_a', groupId: 'grp_a', ...unnamed })
      })
    ])
  })

  it('is no list when VRChat does not say where anyone is', async () => {
    const kit = await withAda()
    kit.web.on(ME, vrcMe({ offlineFriends: undefined }))
    await expect(kit.adapter.getFriends()).rejects.toThrow('did not say where')
    expect(kit.web.asked).toEqual([ME])
  })

  it('tells the alerts the user’s own status as it was when VRX asked', async () => {
    const kit = await withAda()
    kit.ownStatus.mockClear()
    const answer = kit.web.hold(ME)
    const list = kit.adapter.getFriends()
    await vi.waitFor(() => expect(kit.web.asked).toEqual([ME]))
    answer(vrcMe({ status: 'busy' }))
    await list
    // The first ticket, taken as the request went out.
    expect(kit.ownStatus.mock.calls).toEqual([['dnd', 1]])
    kit.web.on(ME, vrcMe({ status: 'on fire' }))
    await kit.adapter.getFriends()
    expect(kit.ownStatus).toHaveBeenCalledOnce()
  })
})

describe('the names of worlds and groups', () => {
  it('follow the list, are there from then on, and are saved together', async () => {
    vi.useFakeTimers()
    const kit = await withAda()
    const events = kit.listen()
    await kit.adapter.getFriends()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toContainEqual(worldNews)
    expect(events).toContainEqual(groupNews)

    kit.web.sent.length = 0
    const { friends } = await kit.adapter.getFriends()
    expect(adaIn(friends)?.instance).toMatchObject(named)
    expect(kit.web.asked).toEqual([ME, THERE, AWAY])

    expect(kit.names.save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(VRC_NAMES_SAVE_DELAY_MS)
    expect(kit.names.save).toHaveBeenCalledExactlyOnceWith(VRC_ME, {
      worlds: [
        expect.objectContaining({ id: 'wrld_a', meta: { name: 'The Grid', thumbnailUrl: PICTURE } })
      ],
      groups: [expect.objectContaining({ id: 'grp_a', meta: { name: 'Users', iconUrl: null } })]
    })
  })

  it('from the last launch are in the first list, also those due to be looked up again', async () => {
    const load = vi.fn(() => ({
      worlds: [
        {
          id: 'wrld_a',
          meta: { name: 'Old Grid', thumbnailUrl: null },
          expiresAt: Date.now() - DAY_MS
        }
      ],
      groups: [
        { id: 'grp_a', meta: { name: 'Users', iconUrl: null }, expiresAt: Date.now() + 1_000 }
      ]
    }))
    const kit = await withAda({ wiring: { names: { load, save: vi.fn() } } })
    expect(load).toHaveBeenCalledExactlyOnceWith(VRC_ME)
    const events = kit.listen()
    const { friends } = await kit.adapter.getFriends()
    expect(adaIn(friends)?.instance).toMatchObject({ worldName: 'Old Grid', groupName: 'Users' })
    await vi.waitFor(() => expect(events).toContainEqual(worldNews))
    expect(kit.web.asked).not.toContain('GET /groups/grp_a')
  })

  it('come with a live event when VRX knows them, or follow it', async () => {
    const kit = await withAda()
    const { events, say } = await live(kit)
    say('friend-location', { userId: 'usr_ada', user: ada, location: LOCATION })
    say('friend-location', { userId: 'usr_ada', user: ada, location: LOCATION })
    expect(events).toHaveLength(2)
    expect(events[1]).toMatchObject({ friend: { instance: unnamed } })
    await vi.waitFor(() => expect(events).toHaveLength(4))
    expect(events.slice(2)).toEqual(expect.arrayContaining([worldNews, groupNews]))
    expect(kit.web.asked.filter((what) => what.includes('wrld_a'))).toHaveLength(1)

    say('friend-location', { userId: 'usr_ada', user: ada, location: LOCATION })
    expect(events.at(-1)).toMatchObject({ type: 'friend-presence', friend: { instance: named } })
  })

  it('of a private place are not asked for at every event, and pause nothing', async () => {
    const kit = await withAda()
    kit.web.on('GET /worlds/wrld_a', null, 403)
    kit.web.on('GET /groups/grp_a', null, 403)
    const { events, say } = await live(kit)
    for (let i = 0; i < 5; i++) {
      say('friend-location', { userId: 'usr_ada', user: ada, location: LOCATION })
      await vi.waitFor(() => expect(kit.web.asked).toContain('GET /groups/grp_a'))
    }
    expect(kit.web.asked.filter((what) => what.includes('grp_a'))).toHaveLength(1)
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'auth-invalidated' }))
    expect(await kit.adapter.getFriends()).toMatchObject({ completeness: 'complete' })
  })

  it('belong to one account: a late one reaches neither the list nor the disk', async () => {
    vi.useFakeTimers()
    const kit = await withAda()
    const answer = kit.web.hold('GET /worlds/wrld_a')
    const events = kit.listen()
    await kit.adapter.getFriends()
    await vi.waitFor(() => expect(events).toContainEqual(groupNews))
    kit.adapter.clearSession()
    answer({ name: 'The Grid' }, { isLate: true })
    await vi.advanceTimersByTimeAsync(2 * VRC_NAMES_SAVE_DELAY_MS)
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'world-metadata' }))
    expect(kit.names.save).not.toHaveBeenCalled()

    kit.web.on(ME, vrcMe({ id: 'usr_other', onlineFriends: ['usr_ada'] }), {
      setCookies: ['auth=two']
    })
    await kit.adapter.login({ username: 'a', password: 'b' })
    const { friends } = await kit.adapter.getFriends()
    expect(adaIn(friends)?.instance).toMatchObject(unnamed)
    expect(kit.names.load.mock.calls).toEqual([[VRC_ME], ['usr_other']])
  })

  it('that VRX asks for in vain when the session ends say so once', async () => {
    const kit = await withAda()
    kit.web.on('GET /worlds/wrld_a', null, 401)
    const events = kit.listen()
    await kit.adapter.getFriends()
    const died = { type: 'auth-invalidated', platform: 'vrchat' }
    await vi.waitFor(() => expect(events.filter(({ type }) => type === died.type)).toEqual([died]))
    expect(kit.adapter.captureLease()).toBeNull()
  })
})

describe('what VRChat says about the user over the live connection', () => {
  it('is their status, newer than any read', async () => {
    const kit = await withAda()
    const { events, say } = await live(kit)
    kit.ownStatus.mockClear()
    say('user-update', { userId: VRC_ME, user: { status: 'join me' } })
    expect(kit.ownStatus.mock.calls).toEqual([['join-me']])
    expect(events).toEqual([])
  })
})

describe('joining a place on VRChat', () => {
  const place = 'wrld_a:12345~hidden(usr_ada)~region(eu)'
  const INVITE = `POST /invite/myself/to/${place}`

  it('has a link, with the region where the place does not name one', async () => {
    const { adapter } = await withAda()
    const { friends } = await adapter.getFriends()
    const instance = { ...adaIn(friends)!.instance!, instanceId: '12345', region: 'eu' }
    const link = 'vrchat://launch?ref=vrchat.com&id=wrld_a:12345~region(eu)'
    expect(adapter.buildJoinUrl(instance)).toBe(link)
  })

  it('works in a game that runs by an invite to oneself, the place as it is', async () => {
    const kit = await withAda()
    kit.web.on(INVITE, {})
    await kit.adapter.selfInvite(place)
    expect(kit.web.sent).toMatchObject([{ what: INVITE, body: {} }])
  })

  it.each(['', 'private', 'wrld_a', 'wrld_a:1/../../auth', 'wrld_a:1?x=1', 'wrld_a:1#x'])(
    'sends nothing for %j',
    async (odd) => {
      const kit = await withAda()
      await expect(kit.adapter.selfInvite(odd)).rejects.toThrow('Not a VRChat location')
      expect(kit.web.asked).toEqual([])
    }
  )
})
