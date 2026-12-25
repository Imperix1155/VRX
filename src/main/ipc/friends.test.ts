import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FriendsAnswer } from '@shared/ipc'
import type { Platform } from '@shared/types'
import { NetworkError, RateLimitError, RequestsPausedError } from '../services/adapters/errors'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerFriendsHandlers } from './friends'

const read = vi.fn<(platform: Platform) => Promise<FriendsAnswer>>()

beforeEach(() => {
  read.mockReset()
  registerFriendsHandlers({ read })
})

describe('get-friends', () => {
  it('answers with the list main has', async () => {
    const answer: FriendsAnswer = { friends: [], revision: 7, isWhole: true }
    read.mockResolvedValue(answer)
    expect(await ask('get-friends', { platform: 'chilloutvr' })).toBe(answer)
    expect(read).toHaveBeenCalledExactlyOnceWith('chilloutvr')
  })

  it('reads nothing for a request that names no platform', async () => {
    await expectRefused('get-friends', { platform: 'steam' })
    expect(read).not.toHaveBeenCalled()
  })

  it.each([
    new RateLimitError('slow down'),
    // A paused platform sends nothing, so the window must wait, not retry.
    new RequestsPausedError()
  ])('says only that it is too soon after a $name', async (error) => {
    read.mockRejectedValue(error)
    await expect(ask('get-friends', { platform: 'vrchat' })).rejects.toThrow(/^rate_limited$/)
  })

  it('passes any other failure on', async () => {
    read.mockRejectedValue(new NetworkError('Request failed'))
    await expect(ask('get-friends', { platform: 'vrchat' })).rejects.toThrow('Request failed')
  })
})
