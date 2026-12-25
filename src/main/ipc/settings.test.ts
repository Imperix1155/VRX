/** Settings channels: what a window gets, and what a patch must be. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerSettingsHandlers } from './settings'

const store = vi.hoisted(() => ({ forWindow: vi.fn(), save: vi.fn() }))
vi.mock('../services/settings', () => ({ settingsStore: store }))

const light = { ...DEFAULT_SETTINGS, theme: 'light' as const }

beforeEach(() => {
  vi.clearAllMocks()
  store.save.mockResolvedValue(light)
  registerSettingsHandlers()
})

it('answers a window that loads its settings', async () => {
  const answer = { settings: light, unsaved: true, fallback: false, reset: false }
  store.forWindow.mockReturnValue(answer)
  expect(await ask('get-settings')).toBe(answer)
})

describe('save-settings', () => {
  it.each([undefined, {}, { patch: 'light' }, { patch: ['light'] }, { patch: null }])(
    'refuses %j',
    async (request) => {
      await expectRefused('save-settings', request)
      expect(store.save).not.toHaveBeenCalled()
    }
  )

  it('answers with the saved settings, or fails when the file did not take them', async () => {
    const save = (): Promise<unknown> => ask('save-settings', { patch: { theme: 'light' } })
    expect(await save()).toEqual(light)
    expect(store.save).toHaveBeenCalledWith({ theme: 'light' })
    store.save.mockRejectedValue(new Error('disk full'))
    await expect(save()).rejects.toThrow('disk full')
  })
})
