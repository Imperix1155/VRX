import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FriendsAnswer } from '@shared/ipc'
import type { Platform } from '@shared/types'
import {
  CircuitOpenError,
  CVRRateLimitError,
  NetworkError,
  RateLimitError,
  RequestQueueFullError
} from '../services/adapters/errors'

const handlers = new Map<string, (event: unknown, req: unknown) => Promise<unknown>>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req: unknown) => Promise<unknown>) => {
      handlers.set(channel, fn)
    })
  }
}))
const trusted = vi.hoisted(() => ({ value: true }))
vi.mock('./security', () => ({ isTrustedIpcSender: vi.fn(() => trusted.value) }))

import { registerFriendsHandlers } from './friends'

const read = vi.fn<(platform: Platform) => Promise<FriendsAnswer>>()
const ask = (req: unknown): Promise<unknown> =>
  handlers.get('get-friends')!({ senderFrame: {} }, req)

beforeEach(() => {
  read.mockReset()
  trusted.value = true
  registerFriendsHandlers({ read })
})

describe('get-friends', () => {
  it('answers with the list main has', async () => {
    const answer: FriendsAnswer = { friends: [], revision: 7, isWhole: true }
    read.mockResolvedValue(answer)
    expect(await ask({ platform: 'chilloutvr' })).toBe(answer)
    expect(read).toHaveBeenCalledExactlyOnceWith('chilloutvr')
  })

  it('reads nothing for a sender it does not trust', async () => {
    trusted.value = false
    await expect(ask({ platform: 'vrchat' })).rejects.toThrow('Untrusted IPC sender')
    expect(read).not.toHaveBeenCalled()
  })

  it.each([null, {}, { platform: 'steam' }, { platform: 1 }, { platform: null }])(
    'reads nothing for %j',
    async (req) => {
      await expect(ask(req)).rejects.toThrow('Invalid platform')
      expect(read).not.toHaveBeenCalled()
    }
  )

  it.each([
    new RateLimitError(60_000),
    new CVRRateLimitError(60_000),
    new RequestQueueFullError(),
    // A paused platform sends nothing, so the window must wait, not retry.
    new CircuitOpenError()
  ])('says only that it is too soon after a $name', async (error) => {
    read.mockRejectedValue(error)
    await expect(ask({ platform: 'vrchat' })).rejects.toThrow(/^rate_limited$/)
  })

  it('passes any other failure on', async () => {
    read.mockRejectedValue(new NetworkError('Request failed'))
    await expect(ask({ platform: 'vrchat' })).rejects.toThrow('Request failed')
  })
})
