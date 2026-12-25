import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameLaunchResult } from '@shared/ipc'
import { ask, expectRefused, getLogFilePath, log, shell } from './__testutils__/ipcTestKit'
import { OPEN_REPEAT_MS, registerLaunchHandlers } from './launch'

const start = vi.fn<() => Promise<GameLaunchResult>>()
const test = vi.fn<() => Promise<void>>()

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['performance'] })
  shell.openPath.mockResolvedValue('')
  getLogFilePath.mockReturnValue('/data/VRX/logs/main.log')
  registerLaunchHandlers({ start }, { test })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('open-url', () => {
  it('opens an address VRX may open', async () => {
    await ask('open-url', { url: 'https://vrchat.com/home' })
    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://vrchat.com/home')
  })

  it.each([
    'vrchat://launch?ref=vrchat.com&id=wrld_example:1',
    'chilloutvr://instance/join?instanceId=i%2Bbab275f822c020a0-152002-e81321-1fe976f9&startInVR=true',
    'https://example.com',
    ''
  ])('refuses %s', async (url) => {
    await expectRefused('open-url', { url })
    expect(shell.openExternal).not.toHaveBeenCalled()
  })
})

describe('open-logs-folder', () => {
  it('opens the logger’s own folder, and no other', async () => {
    await expectRefused('open-logs-folder', { path: '/etc' })
    await ask('open-logs-folder')
    expect(shell.openPath).toHaveBeenCalledExactlyOnceWith('/data/VRX/logs')
  })

  it('fails when there is no folder yet or it cannot be opened, and may be tried again at once', async () => {
    getLogFilePath.mockReturnValueOnce('')
    await expect(ask('open-logs-folder')).rejects.toThrow('Log file unavailable')
    shell.openPath.mockResolvedValueOnce('Failed to open path')
    await expect(ask('open-logs-folder')).rejects.toThrow('Could not open logs folder')
    await ask('open-logs-folder')
    expect(shell.openPath).toHaveBeenCalledTimes(2)
  })
})

describe('open-bug-report', () => {
  it('opens the form main filled in', async () => {
    await expectRefused('open-bug-report', { url: 'https://example.com' })
    await ask('open-bug-report')
    expect(shell.openExternal).toHaveBeenCalledOnce()
    const url = new URL(shell.openExternal.mock.calls[0]![0] as string)
    expect(url.origin + url.pathname).toBe('https://github.com/Imperix1155/VRX/issues/new')
    expect(url.searchParams.get('template')).toBe('bug_report.yml')
    expect(url.searchParams.get('version')).toBe('1.2.3')
  })

  it('fails when no browser opens', async () => {
    shell.openExternal.mockRejectedValue(new Error('no browser'))
    await expect(ask('open-bug-report')).rejects.toThrow('no browser')
  })
})

it('opens one tab and one folder for a double click', async () => {
  const press = async (): Promise<void> => {
    await Promise.all([ask('open-bug-report'), ask('open-logs-folder')])
  }
  // The second press comes while the first is still opening.
  await Promise.all([press(), press()])
  await press()
  expect(shell.openExternal).toHaveBeenCalledOnce()
  expect(shell.openPath).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(OPEN_REPEAT_MS)
  await press()
  expect(shell.openExternal).toHaveBeenCalledTimes(2)
  expect(shell.openPath).toHaveBeenCalledTimes(2)
})

describe('launch-game', () => {
  it.each(['vrchat', 'chilloutvr'])('starts %s, and is told only which', async (platform) => {
    start.mockResolvedValue({ ok: true, state: 'started' })
    expect(await ask('launch-game', { platform })).toEqual({ ok: true, state: 'started' })
    expect(start).toHaveBeenCalledExactlyOnceWith(platform)
    expect(log.warn).not.toHaveBeenCalled()
    await expectRefused('launch-game', { platform, url: 'steam://rungameid/1' })
  })

  it('logs a refusal with the platform and the reason only', async () => {
    const denial = { ok: false, reason: 'launch-failed' } as const
    start.mockResolvedValue(denial)
    expect(await ask('launch-game', { platform: 'chilloutvr' })).toEqual(denial)
    expect(log.warn).toHaveBeenCalledExactlyOnceWith('game launch denied', {
      platform: 'chilloutvr',
      reason: 'launch-failed'
    })
  })
})

describe('test-vr-alert', () => {
  it('sends the one alert main wrote', async () => {
    await expectRefused('test-vr-alert', { host: '10.0.0.1' })
    expect(await ask('test-vr-alert')).toEqual({ ok: true })
    expect(test).toHaveBeenCalledExactlyOnceWith()
  })

  it('says only that it failed', async () => {
    test.mockRejectedValue(new Error('EACCES'))
    expect(await ask('test-vr-alert')).toEqual({ ok: false, reason: 'failed' })
  })
})
