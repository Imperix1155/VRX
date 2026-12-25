import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { History } from '../services/history'

const handlers = new Map<string, (event: unknown, req?: unknown) => unknown>()
const trusted = vi.hoisted(() => ({ value: true }))

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req?: unknown) => unknown) => {
      handlers.set(channel, fn)
    })
  }
}))
vi.mock('./security', () => ({ isTrustedIpcSender: vi.fn(() => trusted.value) }))

import { registerActivityHandlers } from './activity'

const event = { senderFrame: {} } as unknown as IpcMainInvokeEvent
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
const everyCall = [
  history.activity.list,
  history.rooms.list,
  history.rooms.people,
  history.friendFacts,
  history.clearActivity,
  history.clearRooms
]

beforeEach(() => {
  handlers.clear()
  trusted.value = true
  for (const call of everyCall) call.mockClear()
  registerActivityHandlers(history as unknown as History)
})

describe('activity handlers', () => {
  it('rejects untrusted senders on every channel', () => {
    trusted.value = false
    for (const channel of [
      'get-activity',
      'get-friend-history',
      'get-instance-visits',
      'get-instance-visit-people',
      'clear-instance-log',
      'clear-activity'
    ]) {
      expect(() => handlers.get(channel)!(event, { platforms: ['vrchat'], filter: 'all' })).toThrow(
        'Untrusted IPC sender'
      )
    }
    for (const call of everyCall) expect(call).not.toHaveBeenCalled()
  })

  const list = { platforms: ['vrchat'], filter: 'all', count: 300 }

  it('reads the list the page asks for', () => {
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
      handlers.get('get-activity')!(event, {
        ...request,
        query: { text: '  Night  ', from: 10, to: 20 }
      })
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
  ])('refuses a list request with %s and reads nothing', (_label, request) => {
    expect(() => handlers.get('get-activity')!(event, request)).toThrow()
    expect(history.activity.list).not.toHaveBeenCalled()
  })

  it("reads what is saved about one friend, or a linked person's two accounts", () => {
    expect(
      handlers.get('get-friend-history')!(event, {
        friends: [
          { platform: 'vrchat', friendId: 'usr_a' },
          { platform: 'chilloutvr', friendId: 'id-1' }
        ]
      })
    ).toEqual([facts('vrchat', 'usr_a'), facts('chilloutvr', 'id-1')])
  })

  it('reads the instance log the page asks for', () => {
    const request = {
      platforms: ['vrchat'],
      query: { text: 'Lounge', from: 5, to: 9 },
      count: 300
    }
    handlers.get('get-instance-visits')!(event, request)
    expect(history.rooms.list).toHaveBeenCalledExactlyOnceWith(request)
    handlers.get('get-instance-visit-people')!(event, { platform: 'vrchat', visitId: 7 })
    expect(history.rooms.people).toHaveBeenCalledExactlyOnceWith('vrchat', 7)
    handlers.get('clear-instance-log')!(event, { platforms: ['chilloutvr'] })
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
  ])('refuses a bad %s request and touches nothing', (channel, request) => {
    expect(() => handlers.get(channel)!(event, request)).toThrow()
    for (const call of everyCall) expect(call).not.toHaveBeenCalled()
  })

  it.each([
    ['no request', undefined],
    ['no friends', {}],
    ['an empty list', { friends: [] }],
    ['too many friends', { friends: Array(3).fill({ platform: 'vrchat', friendId: 'usr_a' }) }],
    ['an unknown platform', { friends: [{ platform: 'steam', friendId: 'usr_a' }] }],
    ['an id that is not a plain id', { friends: [{ platform: 'vrchat', friendId: "a' OR 1" }] }],
    ['an id that is too long', { friends: [{ platform: 'vrchat', friendId: 'a'.repeat(129) }] }]
  ])('refuses a friend history request with %s', (_label, request) => {
    expect(() => handlers.get('get-friend-history')!(event, request)).toThrow()
    expect(history.friendFacts).not.toHaveBeenCalled()
  })

  it('clears only the platforms and the kind the page shows', () => {
    expect(
      handlers.get('clear-activity')!(event, { platforms: ['chilloutvr'], filter: 'world' })
    ).toBeUndefined()
    expect(history.clearActivity).toHaveBeenCalledWith(['chilloutvr'], 'world')
    handlers.get('clear-activity')!(event, { platforms: ['vrchat', 'chilloutvr'], filter: 'all' })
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
  ])('refuses %s and clears nothing', (_label, request) => {
    expect(() => handlers.get('clear-activity')!(event, request)).toThrow()
    expect(history.clearActivity).not.toHaveBeenCalled()
  })
})
