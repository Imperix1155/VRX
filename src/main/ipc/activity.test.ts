import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { History } from '../services/history'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerActivityHandlers } from './activity'

const entry = {
  id: 1,
  kind: 'online',
  platform: 'vrchat',
  platformUserId: 'usr_a',
  displayName: 'Alice',
  worldName: null,
  at: 1
}
const facts = (platform: string, friendId: string): unknown => ({
  platform,
  friendId,
  since: 5,
  sinceKnown: true,
  previousNames: [],
  met: null
})
const history = {
  activity: { list: vi.fn(() => ({ rows: [entry], hasMore: false })) },
  rooms: { list: vi.fn(() => ({ rows: [], hasMore: false })), people: vi.fn(() => []) },
  friendFacts: vi.fn(facts),
  clearActivity: vi.fn(),
  clearRooms: vi.fn()
}
beforeEach(() => {
  vi.clearAllMocks()
  registerActivityHandlers(history as unknown as History)
})

describe('activity handlers', () => {
  const list = { platforms: ['vrchat'], filter: 'all', count: 300 }

  it('reads the list the page asks for', async () => {
    const request = {
      platforms: ['vrchat', 'chilloutvr'],
      filter: 'world',
      friends: [
        { platform: 'vrchat', friendId: 'usr_a' },
        { platform: 'chilloutvr', friendId: 'friend-1' }
      ],
      count: 600
    }
    expect(
      await ask('get-activity', { ...request, query: { text: '  Night  ', from: 10, to: 20 } })
    ).toEqual({ rows: [entry], hasMore: false })
    expect(history.activity.list).toHaveBeenLastCalledWith({
      ...request,
      query: { text: 'Night', from: 10, to: 20 }
    })
  })

  it.each([
    ['no request', undefined],
    ['no platforms', { ...list, platforms: [] }],
    ['platforms that are not a list', { ...list, platforms: 'vrchat' }],
    ['an unknown platform', { ...list, platforms: ['steam'] }],
    ['the same platform twice', { ...list, platforms: ['vrchat', 'vrchat'] }],
    ['an account of its own', { ...list, accountKey: 'vrchat:usr_someone' }],
    ['no kind', { platforms: ['vrchat'], count: 300 }],
    ['an unknown kind', { ...list, filter: 'renamed' }],
    ['no count', { platforms: ['vrchat'], filter: 'all' }],
    ['a count below one', { ...list, count: 0 }],
    ['a count that is not a whole number', { ...list, count: 1.5 }],
    ['more than is ever saved', { ...list, count: 1_000_001 }],
    ['friends that are not a list', { ...list, friends: 'usr_a' }],
    ['an empty friends list', { ...list, friends: [] }],
    [
      'too many friends',
      { ...list, friends: [1, 2, 3].map((n) => ({ platform: 'vrchat', friendId: `usr_${n}` })) }
    ],
    ['a friend on an unknown platform', { ...list, friends: [{ platform: 'x', friendId: 'a' }] }],
    [
      'a friend id with other characters',
      { ...list, friends: [{ platform: 'vrchat', friendId: "a' OR 1=1" }] }
    ],
    [
      'a friend id that is too long',
      { ...list, friends: [{ platform: 'vrchat', friendId: 'a'.repeat(129) }] }
    ],
    ['a search that is not text', { ...list, query: { text: 1 } }],
    ['a search that is too long', { ...list, query: { text: 'a'.repeat(101) } }],
    ['a date that is not a whole moment', { ...list, query: { from: 1.5 } }],
    ['a date that is text', { ...list, query: { to: '2026-01-01' } }]
  ])('refuses a list request with %s and reads nothing', async (_label, request) => {
    await expectRefused('get-activity', request)
    expect(history.activity.list).not.toHaveBeenCalled()
  })

  it("reads what is saved about one friend, or a linked person's two accounts", async () => {
    expect(
      await ask('get-friend-history', {
        friends: [
          { platform: 'vrchat', friendId: 'usr_a' },
          { platform: 'chilloutvr', friendId: 'id-1' }
        ]
      })
    ).toEqual([facts('vrchat', 'usr_a'), facts('chilloutvr', 'id-1')])
  })

  it('reads the instance log the page asks for', async () => {
    const request = {
      platforms: ['vrchat'],
      query: { text: 'Lounge', from: 5, to: 9 },
      count: 300
    }
    await ask('get-instance-visits', request)
    expect(history.rooms.list).toHaveBeenCalledExactlyOnceWith(request)
    await ask('get-instance-visit-people', { platform: 'vrchat', visitId: 7 })
    expect(history.rooms.people).toHaveBeenCalledExactlyOnceWith('vrchat', 7)
    await ask('clear-instance-log', { platforms: ['chilloutvr'] })
    expect(history.clearRooms).toHaveBeenCalledExactlyOnceWith(['chilloutvr'])
  })

  it.each([
    ['get-instance-visits', undefined],
    ['get-instance-visits', { platforms: [], count: 300 }],
    ['get-instance-visits', { platforms: ['steam'], count: 300 }],
    ['get-instance-visits', { platforms: ['vrchat'] }],
    ['get-instance-visits', { platforms: ['vrchat'], count: 300, query: { from: 1.2 } }],
    ['get-instance-visits', { platforms: ['vrchat'], count: 300, filter: 'world' }],
    ['get-instance-visit-people', { platform: 'vrchat', visitId: 0 }],
    ['get-instance-visit-people', { platform: 'vrchat', visitId: 1.5 }],
    ['get-instance-visit-people', { platform: 'steam', visitId: 1 }],
    ['get-instance-visit-people', { platform: 'vrchat', visitId: '1' }],
    ['clear-instance-log', { platforms: [] }],
    ['clear-instance-log', { platforms: ['steam'] }],
    ['clear-instance-log', undefined]
  ] as const)('refuses a bad %s request and touches nothing', async (channel, request) => {
    await expectRefused(channel, request)
    for (const call of [history.rooms.list, history.rooms.people, history.clearRooms]) {
      expect(call).not.toHaveBeenCalled()
    }
  })

  it.each([
    ['no request', undefined],
    ['no friends', {}],
    ['an empty list', { friends: [] }],
    ['too many friends', { friends: Array(3).fill({ platform: 'vrchat', friendId: 'usr_a' }) }],
    ['an unknown platform', { friends: [{ platform: 'steam', friendId: 'usr_a' }] }],
    ['an id that is not a plain id', { friends: [{ platform: 'vrchat', friendId: "a' OR 1" }] }],
    ['an id that is too long', { friends: [{ platform: 'vrchat', friendId: 'a'.repeat(129) }] }]
  ])('refuses a friend history request with %s', async (_label, request) => {
    await expectRefused('get-friend-history', request)
    expect(history.friendFacts).not.toHaveBeenCalled()
  })

  it('clears only the platforms and the kind the page shows', async () => {
    await ask('clear-activity', { platforms: ['chilloutvr'], filter: 'world' })
    expect(history.clearActivity).toHaveBeenCalledWith(['chilloutvr'], 'world')
    await ask('clear-activity', { platforms: ['vrchat', 'chilloutvr'], filter: 'all' })
    expect(history.clearActivity).toHaveBeenLastCalledWith(['vrchat', 'chilloutvr'], 'all')
  })

  it.each([
    ['no request', undefined],
    ['no platforms', { platforms: [], filter: 'all' }],
    ['an unknown platform', { platforms: ['steam'], filter: 'all' }],
    ['too many platforms', { platforms: ['vrchat', 'chilloutvr', 'vrchat'], filter: 'all' }],
    ['platforms that are not a list', { platforms: 'vrchat', filter: 'all' }],
    ['an unknown kind', { platforms: ['vrchat'], filter: 'renamed' }],
    ['no kind', { platforms: ['vrchat'] }]
  ])('refuses %s and clears nothing', async (_label, request) => {
    await expectRefused('clear-activity', request)
    expect(history.clearActivity).not.toHaveBeenCalled()
  })
})
