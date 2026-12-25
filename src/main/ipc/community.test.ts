import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommunityService } from '../services/communityService'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerCommunityHandlers } from './community'

const USER = 'usr_5a3c1e2d-0000-4000-8000-000000000001'
const service = {
  getProfile: vi.fn(),
  getProfileWorlds: vi.fn(),
  getProfileGroups: vi.fn(),
  getBlocked: vi.fn(),
  search: vi.fn(),
  getWorldList: vi.fn(),
  getPlayersOnline: vi.fn(),
  getMyGroups: vi.fn()
}
const vrchat = { platform: 'vrchat' }

beforeEach(() => {
  vi.clearAllMocks()
  registerCommunityHandlers(service as unknown as CommunityService)
})

describe('lookups over IPC', () => {
  it.each([
    ['get-profile', { ...vrchat, userId: USER }, service.getProfile, [USER]],
    ['get-profile-worlds', { ...vrchat, userId: USER }, service.getProfileWorlds, [USER]],
    ['get-profile-groups', { ...vrchat, userId: USER }, service.getProfileGroups, [USER]],
    ['get-blocked', { ...vrchat, userId: USER }, service.getBlocked, [USER]],
    ['search-community', { ...vrchat, query: '  cats ' }, service.search, ['  cats ']],
    [
      'get-world-list',
      { ...vrchat, list: 'updated' },
      service.getWorldList,
      ['updated', undefined]
    ],
    [
      'get-world-list',
      { ...vrchat, list: 'new', refresh: true },
      service.getWorldList,
      ['new', true]
    ],
    ['get-players-online', vrchat, service.getPlayersOnline, []],
    ['get-my-groups', { ...vrchat, refresh: true }, service.getMyGroups, [true]]
  ] as const)('%s passes on what was asked', async (channel, request, method, parts) => {
    method.mockResolvedValue('answer')
    expect(await ask(channel, request)).toBe('answer')
    expect(method).toHaveBeenCalledExactlyOnceWith('vrchat', ...parts)
  })

  it('refuses unknown platforms, anything more and unbounded values', async () => {
    for (const request of [null, { platform: 'steam' }, { ...vrchat, extra: 1 }]) {
      await expectRefused('get-players-online', request)
      await expectRefused('get-my-groups', request)
    }
    for (const request of [
      vrchat,
      { ...vrchat, userId: '' },
      { ...vrchat, userId: 'x'.repeat(65) },
      { ...vrchat, userId: 42 },
      { ...vrchat, userId: USER, url: 'https://example.com' }
    ]) {
      for (const channel of [
        'get-profile',
        'get-profile-worlds',
        'get-profile-groups',
        'get-blocked'
      ] as const) {
        await expectRefused(channel, request)
      }
    }
    await expectRefused('search-community', { ...vrchat, query: 'x'.repeat(257) })
    await expectRefused('search-community', { ...vrchat, query: 5 })
    await expectRefused('get-world-list', { ...vrchat, list: 'popular' })
    await expectRefused('get-world-list', { ...vrchat, list: 'new', refresh: 'yes' })
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled()
  })
})
