import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcInvokeChannel } from '@shared/ipc'
import { ask, event, expectRefused, log, strangerEvent, tell } from './__testutils__/ipcTestKit'
import { handle, listen } from './handle'
import { IPC_RATE_LIMIT_BUDGETS } from './rate-limit'
import { nothing, platformRequest } from './schemas'

const VRCHAT = { platform: 'vrchat' }
const CHILLOUTVR = { platform: 'chilloutvr' }
const tooMany = (times: number, channel: IpcInvokeChannel, request?: unknown): Promise<unknown> =>
  Promise.all(Array.from({ length: times }, () => ask(channel, request)))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['performance'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a request', () => {
  it('is answered with what the handler gives, now or later', async () => {
    const answer = vi.fn(() => 'launch' as const)
    handle('get-join-handoff', platformRequest, answer)
    expect(await ask('get-join-handoff', VRCHAT)).toBe('launch')
    expect(answer).toHaveBeenCalledExactlyOnceWith(VRCHAT, event)

    handle('get-login-item', nothing, () => Promise.resolve('on'))
    expect(await ask('get-login-item')).toBe('on')
  })

  it('fails as the handler fails', async () => {
    handle('open-logs-folder', nothing, () => {
      throw new Error('Log file unavailable')
    })
    await expect(ask('open-logs-folder')).rejects.toThrow('Log file unavailable')
  })

  it('from any other page gets no answer and uses up nothing', async () => {
    const answer = vi.fn(() => 'launch' as const)
    handle('get-join-handoff', platformRequest, answer)
    for (let request = 0; request < 100; request += 1) {
      await expect(ask('get-join-handoff', VRCHAT, strangerEvent)).rejects.toThrow(
        'Untrusted IPC sender'
      )
    }
    expect(answer).not.toHaveBeenCalled()
    expect(await ask('get-join-handoff', VRCHAT)).toBe('launch')
  })

  it.each([undefined, null, 'vrchat', {}, { platform: 'steam' }, { ...VRCHAT, url: 'x' }])(
    'of another shape never reaches the handler: %j',
    async (request) => {
      const answer = vi.fn(() => 'launch' as const)
      handle('get-join-handoff', platformRequest, answer)
      await expectRefused('get-join-handoff', request)
      expect(answer).not.toHaveBeenCalled()
    }
  )

  it('may carry nothing where nothing is asked for', async () => {
    handle('get-login-item', nothing, () => 'on')
    await expectRefused('get-login-item', { path: 'anything' })
  })
})

describe('the budget', () => {
  it('lets the next request in when the oldest is a whole window ago', async () => {
    handle('updater:check', nothing, vi.fn())
    await ask('updater:check')
    vi.advanceTimersByTime(30_000)
    await tooMany(5, 'updater:check')
    vi.advanceTimersByTime(29_999)
    await expect(ask('updater:check')).rejects.toThrow('rate_limited')
    vi.advanceTimersByTime(1)
    await ask('updater:check')
    await expect(ask('updater:check')).rejects.toThrow('rate_limited')
  })

  it('counts a request of another shape, and each channel on its own', async () => {
    handle('launch-game', platformRequest, () => ({ ok: true, state: 'started' }))
    handle('open-logs-folder', nothing, vi.fn())
    for (let request = 0; request < 20; request += 1) await expectRefused('launch-game', null)
    expect(await ask('launch-game', VRCHAT)).toEqual({ ok: false, reason: 'rate-limited' })
    await ask('open-logs-folder')
  })

  it('has room for three whole paints of a list of 200 friends', async () => {
    handle('get-avatar', platformRequest as never, () => null)
    await tooMany(600, 'get-avatar', VRCHAT)
    expect(log.warn).not.toHaveBeenCalled()
  })

  it.each([
    ['login', 6],
    ['verify-2fa', 10],
    ['import-session', 6],
    ['logout', 6],
    ['get-friends', 12]
  ] as const)('of %s is each platform’s own', async (channel, max) => {
    const answer = vi.fn()
    handle(channel, platformRequest as never, answer)
    await tooMany(max + 1, channel, CHILLOUTVR).catch(() => undefined)
    expect(answer).toHaveBeenCalledTimes(max)
    await ask(channel, VRCHAT)
    expect(answer).toHaveBeenCalledTimes(max + 1)
  })

  it('is one for every request that names no platform', async () => {
    handle('login', platformRequest as never, vi.fn())
    for (let request = 0; request < 6; request += 1) {
      await expectRefused('login', { platform: `other-${request}` })
    }
    expect(await ask('login', null)).toEqual({ ok: false, needs2fa: false, error: 'rate_limited' })
  })

  it.each([
    ['join-instance', { ok: false, reason: 'rate-limited' }],
    ['set-alert-pick', { ok: false, reason: 'rate-limited' }],
    ['get-game-favorites', { state: 'rate-limited' }]
  ] as const)('used up, %s says so in its own words', async (channel, denial) => {
    handle(channel, nothing as never, vi.fn())
    await tooMany(IPC_RATE_LIMIT_BUDGETS[channel].max, channel)
    expect(await ask(channel)).toEqual(denial)
  })

  it('writes one line a window when it is used up', async () => {
    handle('updater:check', nothing, vi.fn())
    const press = (): Promise<unknown> => tooMany(9, 'updater:check').catch(() => undefined)
    await press()
    expect(log.warn).toHaveBeenCalledExactlyOnceWith('IPC rate limit exceeded', {
      channel: 'updater:check'
    })
    vi.advanceTimersByTime(60_000)
    await press()
    expect(log.warn).toHaveBeenCalledTimes(2)
  })
})

describe('what the window only tells', () => {
  it('is heard from VRX’s own page, as often as its budget allows', () => {
    const hear = vi.fn()
    listen('renderer-hydrated', hear)
    for (let time = 0; time < 5; time += 1) tell('renderer-hydrated', strangerEvent)
    expect(hear).not.toHaveBeenCalled()
    for (let time = 0; time < 5; time += 1) tell('renderer-hydrated')
    expect(hear.mock.calls).toEqual([[event], [event], [event]])
    expect(log.warn).toHaveBeenCalledOnce()
  })
})

describe('the channels', () => {
  const folder = import.meta.dirname
  const source = readdirSync(folder)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => readFileSync(join(folder, file), 'utf8'))
    .join('\n')
  const app = readFileSync(join(folder, '../app.ts'), 'utf8')
  const names = (text: string, pattern: RegExp): string[] =>
    Array.from(text.matchAll(pattern), (match) => match[1]!).sort()

  it('are reached only through handle and listen', () => {
    const files = readdirSync(join(folder, '..'), { recursive: true, encoding: 'utf8' })
    const users = files.filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.endsWith('.test.ts') &&
        /import[^;]*?\bipcMain\b[^;]*?from 'electron'/.test(
          readFileSync(join(folder, '..', file), 'utf8')
        )
    )
    expect(users.map((file) => basename(file))).toEqual(['handle.ts'])
  })

  it('each have one handler', () => {
    // `IPC_RATE_LIMIT_BUDGETS` holds every channel: the type checker sees to it.
    expect(names(source, /\bhandle\(\s*'([^']+)'/g)).toEqual(
      Object.keys(IPC_RATE_LIMIT_BUDGETS)
        .filter((channel) => channel !== 'renderer-hydrated')
        .sort()
    )
  })

  it('are all registered when the app starts', () => {
    expect(names(app, /^ {4}(register\w+)\(/gm)).toEqual(
      names(source, /^export function (register\w+)\(/gm)
    )
    expect(app).toContain("listen('renderer-hydrated'")
  })
})
