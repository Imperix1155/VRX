import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { FriendAlertPicks } from '../services/friendAlertPicks'

const handlers = new Map<string, (event: unknown, req: unknown) => unknown>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req: unknown) => unknown) => {
      handlers.set(channel, fn)
    })
  }
}))

const trusted = vi.hoisted(() => ({ value: true }))
vi.mock('./security', () => ({ isTrustedIpcSender: vi.fn(() => trusted.value) }))

import { registerAlertPicksHandlers } from './alert-picks'

const event = { senderFrame: {} } as unknown as IpcMainInvokeEvent
const ME = { platform: 'vrchat', accountId: 'usr_me' } as const

describe('alert picks handlers', () => {
  const saved = { picked: ['usr_a'], bypass: [], off: {} }
  const picks = { list: vi.fn(() => saved), set: vi.fn(() => ({ ok: true })) }
  const change = { ...ME, friendIds: ['usr_a'], choice: 'picked', on: true }

  beforeEach(() => {
    handlers.clear()
    trusted.value = true
    picks.list.mockClear()
    picks.set.mockClear()
    registerAlertPicksHandlers(picks as unknown as FriendAlertPicks)
  })

  it('rejects an untrusted sender before reading or writing', () => {
    trusted.value = false
    expect(() => handlers.get('get-alert-picks')!(event, ME)).toThrow('Untrusted IPC sender')
    expect(() => handlers.get('set-alert-pick')!(event, change)).toThrow('Untrusted IPC sender')
    expect(picks.list).not.toHaveBeenCalled()
    expect(picks.set).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing at all', null],
    ['an unknown platform', { ...change, platform: 'steam' }],
    ['no account', { ...change, accountId: undefined }],
    ['no friend', { ...change, friendIds: [] }],
    ['an unknown choice', { ...change, choice: 'hot-instance' }],
    ['an unknown field', { ...change, extra: 1 }]
  ])('refuses %s', (_case, bad) => {
    expect(handlers.get('set-alert-pick')!(event, bad)).toEqual({ ok: false, reason: 'invalid' })
    expect(picks.set).not.toHaveBeenCalled()
  })

  it('passes a valid request through to the picks service', () => {
    expect(() => handlers.get('get-alert-picks')!(event, { platform: 'steam' })).toThrow('Invalid')
    expect(handlers.get('get-alert-picks')!(event, ME)).toBe(saved)
    expect(picks.list).toHaveBeenCalledWith(ME)

    for (const choice of ['picked', 'bypass', 'online', 'in-game', 'offline']) {
      expect(handlers.get('set-alert-pick')!(event, { ...change, choice })).toEqual({ ok: true })
      expect(picks.set).toHaveBeenLastCalledWith(ME, ['usr_a'], choice, true)
    }
  })
})
