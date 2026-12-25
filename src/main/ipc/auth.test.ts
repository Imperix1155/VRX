import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoginResult, Platform } from '@shared/types'
import type { IPlatformAdapter } from '../services/adapters/IPlatformAdapter'
import { stubPlatformAdapters } from '../services/adapters/__testutils__/adapterTestKit'
import { ask, expectRefused, log } from './__testutils__/ipcTestKit'
import { registerAuthHandlers } from './auth'

let adapters: Record<Platform, IPlatformAdapter>
const importSession = vi.fn<(platform: Platform) => Promise<LoginResult>>()
const onLogout = vi.fn()
const VRCHAT = { platform: 'vrchat' }
const credentials = { username: 'neo', password: 'redpill' }

beforeEach(() => {
  vi.resetAllMocks()
  adapters = stubPlatformAdapters()
  registerAuthHandlers(adapters, { importSession, onLogout })
})

describe('signing in', () => {
  it.each([
    credentials,
    { ...credentials, twoFactorCode: '123456' },
    // Each as long as it may be.
    { username: 'u'.repeat(256), password: 'p'.repeat(1_024), twoFactorCode: '1'.repeat(64) }
  ])('hands the typed credentials to the platform', async (typed) => {
    expect(await ask('login', { platform: 'chilloutvr', credentials: typed })).toEqual({ ok: true })
    expect(adapters.chilloutvr.login).toHaveBeenCalledExactlyOnceWith(typed)
    expect(adapters.vrchat.login).not.toHaveBeenCalled()
  })

  it.each([
    null,
    { platform: 'steam', credentials },
    VRCHAT,
    { ...VRCHAT, credentials: { ...credentials, username: 1 } },
    { ...VRCHAT, credentials: { ...credentials, password: 1 } },
    { ...VRCHAT, credentials: { ...credentials, twoFactorCode: 123456 } },
    { ...VRCHAT, credentials: { ...credentials, username: 'u'.repeat(257) } },
    { ...VRCHAT, credentials: { ...credentials, password: 'p'.repeat(1_025) } },
    { ...VRCHAT, credentials: { ...credentials, twoFactorCode: '1'.repeat(65) } }
  ])('is refused in any other shape (%#)', async (request) => {
    await expectRefused('login', request)
    expect(adapters.vrchat.login).not.toHaveBeenCalled()
  })

  it('takes a code on its own', async () => {
    expect(await ask('verify-2fa', { ...VRCHAT, code: '123456' })).toEqual({ ok: true })
    expect(adapters.vrchat.verify2fa).toHaveBeenCalledExactlyOnceWith('123456')
    await expectRefused('verify-2fa', { ...VRCHAT, code: 123456 })
    await expectRefused('verify-2fa', { ...VRCHAT, code: '1'.repeat(65) })
  })

  it('with the sign-in of another app names only the platform', async () => {
    const failed = { ok: false, needs2fa: false, error: 'import_not_found' } as const
    importSession.mockResolvedValue(failed)
    expect(await ask('import-session', { platform: 'chilloutvr' })).toBe(failed)
    expect(importSession).toHaveBeenCalledExactlyOnceWith('chilloutvr')
    await expectRefused('import-session', { ...VRCHAT, path: '/elsewhere' })
  })

  it('has a state', async () => {
    expect(await ask('get-auth-status', VRCHAT)).toMatchObject({ state: 'unauthenticated' })
    await expectRefused('get-auth-status', { platform: 'evil' })
  })
})

describe('signing out', () => {
  it('clears the one platform’s session, then tells main', async () => {
    onLogout.mockImplementation(() =>
      expect(adapters.chilloutvr.clearSession).toHaveBeenCalledOnce()
    )
    await ask('logout', { platform: 'chilloutvr' })
    expect(onLogout).toHaveBeenCalledExactlyOnceWith('chilloutvr')
    expect(adapters.vrchat.clearSession).not.toHaveBeenCalled()
    await expectRefused('logout', {})
  })

  it('fails when the credentials could not be deleted', async () => {
    vi.mocked(adapters.vrchat.clearSession).mockImplementation(() => {
      throw new Error('credential deletion failed')
    })
    await expect(ask('logout', VRCHAT)).rejects.toThrow('credential deletion failed')
    expect(onLogout).not.toHaveBeenCalled()
  })

  it('succeeds even when what follows throws', async () => {
    onLogout.mockImplementation(() => {
      throw new Error('disk busy')
    })
    await ask('logout', VRCHAT)
    expect(log.warn).toHaveBeenCalledWith('onLogout callback failed for vrchat: disk busy')
  })
})
