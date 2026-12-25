import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AvatarLibraryService } from '../services/avatarLibraryService'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerAvatarLibraryHandlers } from './avatar-library'

const AVATAR = 'avtr_5a3c1e2d-0000-4000-8000-000000000001'
const service = {
  getLibrary: vi.fn(async () => 'library'),
  getCurrent: vi.fn(async () => 'current'),
  getDetails: vi.fn(async () => 'details'),
  switchAvatar: vi.fn(async () => 'switched')
}

beforeEach(() => {
  vi.clearAllMocks()
  registerAvatarLibraryHandlers(service as unknown as AvatarLibraryService)
})

describe('avatars over IPC', () => {
  it('names a platform, and an avatar where one is meant', async () => {
    expect(await ask('get-avatar-library', { platform: 'chilloutvr' })).toBe('library')
    expect(service.getLibrary).toHaveBeenCalledExactlyOnceWith('chilloutvr')
    expect(await ask('get-current-avatar', { platform: 'chilloutvr' })).toBe('current')
    expect(service.getCurrent).toHaveBeenCalledExactlyOnceWith('chilloutvr')
    expect(await ask('get-avatar-details', { platform: 'vrchat', avatarId: AVATAR })).toBe(
      'details'
    )
    expect(service.getDetails).toHaveBeenCalledExactlyOnceWith('vrchat', AVATAR)
    expect(await ask('switch-avatar', { platform: 'vrchat', avatarId: AVATAR })).toBe('switched')
    expect(service.switchAvatar).toHaveBeenCalledExactlyOnceWith('vrchat', AVATAR)
  })

  it('refuses an unknown platform, anything more and an unbounded avatar ID', async () => {
    for (const request of [null, { platform: 'steam' }, { platform: 'vrchat', avatarId: AVATAR }]) {
      await expectRefused('get-avatar-library', request)
      await expectRefused('get-current-avatar', request)
    }
    for (const request of [
      { platform: 'vrchat' },
      { platform: 'vrchat', avatarId: '' },
      { platform: 'vrchat', avatarId: 'x'.repeat(65) },
      { platform: 'vrchat', avatarId: 42 },
      { platform: 'vrchat', avatarId: AVATAR, url: 'https://example.com' }
    ]) {
      await expectRefused('switch-avatar', request)
      await expectRefused('get-avatar-details', request)
    }
    for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled()
  })
})
