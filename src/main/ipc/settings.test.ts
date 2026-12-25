/** Settings channels: who may use them, and what a patch must be. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { DEFAULT_SETTINGS } from '@shared/settings'

const handlers = new Map<string, (event: unknown, req: unknown) => unknown>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req: unknown) => unknown) => {
      handlers.set(channel, fn)
    })
  }
}))

const trusted = vi.hoisted(() => ({ value: true }))
vi.mock('./security', () => ({ isTrustedIpcSender: () => trusted.value }))

const store = vi.hoisted(() => ({ forWindow: vi.fn(), save: vi.fn() }))
vi.mock('../services/settings', () => ({ settingsStore: store }))

import { registerSettingsHandlers } from './settings'

const event = { senderFrame: {} } as unknown as IpcMainInvokeEvent
const call = (channel: string, req?: unknown): unknown => handlers.get(channel)!(event, req)
const light = { ...DEFAULT_SETTINGS, theme: 'light' as const }

beforeEach(() => {
  vi.clearAllMocks()
  trusted.value = true
  store.save.mockResolvedValue(light)
  registerSettingsHandlers()
})

it('answers a window that loads its settings', () => {
  const answer = { settings: light, unsaved: true, fallback: false, reset: false }
  store.forWindow.mockReturnValue(answer)
  expect(call('get-settings')).toEqual(answer)
})

it('refuses an untrusted sender on both channels', () => {
  trusted.value = false
  expect(() => call('get-settings')).toThrow('Untrusted IPC sender')
  expect(() => call('save-settings', { patch: { theme: 'light' } })).toThrow('Untrusted IPC sender')
  expect(store.forWindow).not.toHaveBeenCalled()
  expect(store.save).not.toHaveBeenCalled()
})

describe('save-settings', () => {
  it.each([
    ['text', { patch: 'light' }],
    ['a list', { patch: ['light'] }],
    ['null', { patch: null }],
    ['nothing', {}],
    ['no request', undefined]
  ])('refuses %s for a patch', (_name, req) => {
    expect(() => call('save-settings', req)).toThrow('patch must be an object')
    expect(store.save).not.toHaveBeenCalled()
  })

  it('answers with the saved settings, or fails when the file did not take them', async () => {
    await expect(call('save-settings', { patch: { theme: 'light' } })).resolves.toEqual(light)
    expect(store.save).toHaveBeenCalledWith({ theme: 'light' })
    store.save.mockRejectedValue(new Error('disk full'))
    await expect(call('save-settings', { patch: { theme: 'light' } })).rejects.toThrow('disk full')
  })
})
