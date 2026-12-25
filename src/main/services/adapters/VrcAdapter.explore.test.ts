import { afterEach, describe, expect, it, vi } from 'vitest'
import { signedInVrc, type VrcKit } from './__testutils__/accountKit'
import type { ExploreRequestContext } from './ExploreAdapter'

const WORLD = 'wrld_12345678-1234-1234-1234-123456789abc'
const ROOM = `GET /worlds/${WORLD}/public-room`
const OPTIONS = 'GET /instanceOptions'

const context = (
  { adapter }: VrcKit,
  facts: Partial<ExploreRequestContext> = {}
): ExploreRequestContext => ({
  signal: adapter.captureLease()!,
  priority: 'background',
  begun: vi.fn(),
  ...facts
})

afterEach(() => {
  vi.useRealTimers()
})

describe('public worlds', () => {
  it('are the first twelve that are busy now, unreadable ones left out', async () => {
    const kit = await signedInVrc()
    const world = { id: WORLD, name: 'Sky', occupants: 4 }
    const odd = Array.from({ length: 11 }, () => ({ id: 'odd' }))
    kit.web.on('GET /worlds/active?n=12', [...odd, world, { ...world, id: `${WORLD}2` }])
    const asked = context(kit)
    expect(await kit.adapter.getExploreCandidates(asked)).toMatchObject([
      { platform: 'vrchat', worldId: WORLD }
    ])
    expect(asked.begun).toHaveBeenCalledOnce()
    kit.web.on('GET /worlds/active?n=12', { entries: [] })
    await expect(kit.adapter.getExploreCandidates(asked)).rejects.toThrow()
  })

  it('come with their rooms, at most a hundred of them', async () => {
    const kit = await signedInVrc()
    const rooms = Array.from({ length: 101 }, (_, index) => [`room${index}`, 2, {}])
    kit.web.on(`GET /worlds/${WORLD}`, { id: WORLD, name: 'Sky', instances: rooms.slice(0, 100) })
    const all = await kit.adapter.getExploreWorld(WORLD, context(kit))
    expect(all).toMatchObject({ roomIds: { length: 100 }, roomsComplete: true })
    kit.web.on(`GET /worlds/${WORLD}`, { id: WORLD, name: 'Sky', instances: rooms })
    const more = await kit.adapter.getExploreWorld(WORLD, context(kit))
    expect(more).toMatchObject({ roomIds: all.roomIds, roomsComplete: false })
  })

  it('are not asked for once Explore has asked enough', async () => {
    const kit = await signedInVrc()
    const begun = (): void => {
      throw new Error('enough')
    }
    await expect(kit.adapter.getExploreCandidates(context(kit, { begun }))).rejects.toThrow(
      'enough'
    )
    await expect(kit.adapter.getExploreWorld('wrld_1', context(kit))).rejects.toThrow('Not an id')
    expect(kit.web.asked).toEqual([])
  })
})

describe('a public room', () => {
  const ref = { worldId: WORLD, instanceId: 'public-room' }
  const facts = {
    worldId: WORLD,
    instanceId: 'public-room',
    id: `${WORLD}:public-room`,
    location: `${WORLD}:public-room`,
    categoryId: 'icat_1',
    vibeIds: ['ivib_1']
  }
  const options = {
    categories: [
      { deleted: false, id: 'icat_1', name: 'Hangout', order: 0, iconUrl: 'vrchat://x' }
    ],
    vibes: [{ deleted: false, id: 'ivib_1', title: 'Cozy' }]
  }
  const named = { roomId: 'public-room', instanceCategory: 'Hangout', instanceVibes: ['Cozy'] }
  const unnamed = { roomId: 'public-room', instanceCategory: null, instanceVibes: [] }

  async function kitWithRoom(): Promise<VrcKit> {
    const kit = await signedInVrc()
    kit.web.on(ROOM, facts)
    kit.web.on(OPTIONS, options)
    return kit
  }
  const read = (kit: VrcKit, asked = context(kit)): Promise<unknown> =>
    kit.adapter.getExploreRoom(ref, asked)

  it('says what it is by name; what the names are is asked once a day', async () => {
    vi.useFakeTimers()
    const kit = await kitWithRoom()
    const asked = context(kit)
    expect(await read(kit, asked)).toMatchObject(named)
    // The names are for every room, so they are not one of the reads Explore counts.
    expect(asked.begun).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(24 * 60 * 60_000 - 1)
    await read(kit)
    expect(kit.web.asked).toEqual([OPTIONS, ROOM, ROOM])
    vi.advanceTimersByTime(1)
    await read(kit)
    expect(kit.web.asked.slice(3)).toEqual([OPTIONS, ROOM])
  })

  it('shows no names while VRChat does not say them, and asks again a minute later', async () => {
    vi.useFakeTimers()
    const kit = await kitWithRoom()
    kit.web.on(OPTIONS, null, 500)
    expect(await read(kit)).toMatchObject(unnamed)
    kit.web.on(OPTIONS, options)
    vi.advanceTimersByTime(60_000 - 1)
    expect(await read(kit)).toMatchObject(unnamed)
    vi.advanceTimersByTime(1)
    expect(await read(kit)).toMatchObject(named)
    expect(kit.web.asked).toEqual([OPTIONS, ROOM, ROOM, OPTIONS, ROOM])
  })

  it('is not read when the names could not be asked for either', async () => {
    const kit = await kitWithRoom()
    kit.web.on(OPTIONS, null, 401)
    await expect(read(kit)).rejects.toMatchObject({ name: 'AuthError' })
    expect(kit.web.asked).not.toContain(ROOM)
  })

  it('keeps waiting for the names while another room is closed', async () => {
    const kit = await kitWithRoom()
    const answer = kit.web.hold(OPTIONS)
    const closed = new AbortController()
    const first = read(kit, context(kit, { signal: closed.signal }))
    const second = read(kit)
    closed.abort()
    answer(options)
    await expect(first).rejects.toMatchObject({ name: 'RequestCancelledError' })
    expect(await second).toMatchObject(named)
    expect(kit.web.asked).toEqual([OPTIONS, ROOM])
  })

  it('takes no names from before a sign-out', async () => {
    const kit = await kitWithRoom()
    await read(kit)
    kit.adapter.clearSession()
    await kit.adapter.importSession('auth=two')
    kit.web.sent.length = 0
    await read(kit)
    expect(kit.web.asked).toEqual([OPTIONS, ROOM])
  })

  it('that is not public, or another one, is never shown', async () => {
    const kit = await kitWithRoom()
    const invited = { worldId: WORLD, instanceId: '1~private(usr_1)' }
    await expect(kit.adapter.getExploreRoom(invited, context(kit))).rejects.toThrow('Not a public')
    expect(kit.web.asked).toEqual([])
    kit.web.on(ROOM, { ...facts, instanceId: 'other-room' })
    await expect(read(kit)).rejects.toThrow('Unreadable VRChat room')
  })
})
