import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FriendAlertPicks } from '../services/friendAlertPicks'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerAlertPicksHandlers } from './alert-picks'

const ME = { platform: 'vrchat', accountId: 'usr_me' } as const
const change = { ...ME, friendIds: ['usr_a'], choice: 'picked', on: true }
const saved = { picked: ['usr_a'], bypass: [], off: {} }
const picks = { list: vi.fn(() => saved), set: vi.fn(() => ({ ok: true })) }

beforeEach(() => {
  vi.clearAllMocks()
  registerAlertPicksHandlers(picks as unknown as FriendAlertPicks)
})

describe('alert picks', () => {
  it.each([
    ['nothing at all', null],
    ['an unknown platform', { ...change, platform: 'steam' }],
    ['no account', { ...change, accountId: undefined }],
    ['no friend', { ...change, friendIds: [] }],
    ['an unknown choice', { ...change, choice: 'hot-instance' }],
    ['an unknown field', { ...change, extra: 1 }]
  ])('refuse %s', async (_case, bad) => {
    await expectRefused('set-alert-pick', bad)
    expect(picks.set).not.toHaveBeenCalled()
  })

  it('are read for one account', async () => {
    await expectRefused('get-alert-picks', { platform: 'vrchat' })
    expect(await ask('get-alert-picks', ME)).toBe(saved)
    expect(picks.list).toHaveBeenCalledExactlyOnceWith(ME)
  })

  it.each(['picked', 'bypass', 'online', 'in-game', 'offline'])('save %s', async (choice) => {
    expect(await ask('set-alert-pick', { ...change, choice })).toEqual({ ok: true })
    expect(picks.set).toHaveBeenCalledExactlyOnceWith(ME, ['usr_a'], choice, true)
  })
})
