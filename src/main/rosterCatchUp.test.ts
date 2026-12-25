import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BroadcastAdapterEvent, FriendsAnswer } from '@shared/ipc'
import type { Platform } from '@shared/types'
import log from './logger'
import { rosterCatchUp } from './rosterCatchUp'

vi.mock('./logger', () => ({ default: { warn: vi.fn() } }))

const read = vi.fn<(platform: Platform) => Promise<FriendsAnswer>>()
let hasWindow = false
const { consume } = rosterCatchUp({ read }, () => hasWindow)
const live = (platform: Platform): BroadcastAdapterEvent => ({
  type: 'connection',
  platform,
  health: 'live'
})

beforeEach(() => {
  vi.resetAllMocks()
  read.mockResolvedValue({ friends: [], revision: 0, isWhole: true })
  hasWindow = false
})

describe('rosterCatchUp', () => {
  it('reads the list once per reconnect while no window is open', () => {
    consume(live('vrchat'))
    consume(live('chilloutvr'))
    expect(read.mock.calls).toEqual([['vrchat'], ['chilloutvr']])
  })

  it('leaves it to an open window', () => {
    hasWindow = true
    consume(live('vrchat'))
    expect(read).not.toHaveBeenCalled()
  })

  it('reads for nothing else', () => {
    consume({ type: 'connection', platform: 'vrchat', health: 'reconnecting' })
    consume({ type: 'connection', platform: 'vrchat', health: 'down' })
    consume({ type: 'roster-changed', platform: 'chilloutvr' })
    expect(read).not.toHaveBeenCalled()
  })

  it('logs a failed read by its platform only', async () => {
    read.mockRejectedValue(new Error('no answer'))
    consume(live('chilloutvr'))
    await vi.waitFor(() =>
      expect(vi.mocked(log.warn).mock.calls).toEqual([
        ['roster catch-up failed', { platform: 'chilloutvr' }]
      ])
    )
  })
})
