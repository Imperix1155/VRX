import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnProfileService } from '../services/ownProfileService'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerOwnProfileHandlers } from './own-profile'

const service = {
  getOwnProfile: vi.fn(async () => 'profile'),
  saveOwnProfile: vi.fn(async () => 'saved')
}

beforeEach(() => {
  vi.clearAllMocks()
  registerOwnProfileHandlers(service as unknown as OwnProfileService)
})

describe('the own profile over IPC', () => {
  it('is read by platform', async () => {
    expect(await ask('get-own-profile', { platform: 'chilloutvr' })).toBe('profile')
    expect(service.getOwnProfile).toHaveBeenCalledExactlyOnceWith('chilloutvr')
    await expectRefused('get-own-profile', { platform: 'vrchat', userId: 'x' })
  })

  it('is saved with the fields VRX knows, and no other', async () => {
    const changes = { bio: 'Hi', pronouns: 'they/them', status: 'ask-me', statusText: 'Around' }
    expect(await ask('save-own-profile', { platform: 'vrchat', changes })).toBe('saved')
    expect(service.saveOwnProfile).toHaveBeenCalledExactlyOnceWith('vrchat', changes)
    for (const request of [
      null,
      { platform: 'vrchat' },
      { platform: 'steam', changes: {} },
      { platform: 'vrchat', changes: { displayName: 'x' } },
      { platform: 'vrchat', changes: { status: 'offline' } },
      { platform: 'vrchat', changes: { bio: 42 } },
      { platform: 'vrchat', changes: {}, accountId: 'usr_x' }
    ]) {
      await expectRefused('save-own-profile', request)
    }
    expect(service.saveOwnProfile).toHaveBeenCalledOnce()
  })
})
