import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboxService } from '../services/inbox'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerInboxHandlers } from './inbox'

const inbox = { snapshot: vi.fn(() => ({ items: [] })), dismiss: vi.fn(() => true), clear: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  registerInboxHandlers(inbox as unknown as InboxService)
})

describe('inbox handlers', () => {
  it('returns the snapshot and passes valid dismissals and clears through', async () => {
    expect(await ask('get-inbox')).toEqual({ items: [] })
    await ask('dismiss-inbox-item', { platform: 'chilloutvr', id: 'friend-request:abc-1' })
    expect(inbox.dismiss).toHaveBeenCalledWith('chilloutvr', 'friend-request:abc-1')
    await ask('clear-inbox', { platforms: ['vrchat', 'chilloutvr'] })
    expect(inbox.clear).toHaveBeenCalledWith(['vrchat', 'chilloutvr'])
  })

  it.each([
    undefined,
    null,
    [],
    { platform: 'steam', id: 'invite:not_1' },
    { platform: 'vrchat' },
    { platform: 'vrchat', id: 'not_1' },
    { platform: 'vrchat', id: 'invite:' },
    { platform: 'vrchat', id: 'invite:a b' },
    { platform: 'vrchat', id: `invite:${'x'.repeat(200)}` },
    { platform: 'vrchat', id: 7 }
  ])('refuses a malformed dismissal %#', async (request) => {
    await expectRefused('dismiss-inbox-item', request)
    expect(inbox.dismiss).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    { platforms: [] },
    { platforms: 'vrchat' },
    { platforms: ['vrchat', 'steam'] },
    { platforms: ['vrchat', 'vrchat', 'vrchat'] }
  ])('refuses a malformed clear %#', async (request) => {
    await expectRefused('clear-inbox', request)
    expect(inbox.clear).not.toHaveBeenCalled()
  })
})
