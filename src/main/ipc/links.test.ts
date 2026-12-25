import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkChange } from '@shared/linkedProfiles'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerLinksHandlers } from './links'

const links = { list: vi.fn(), apply: vi.fn() }

const link: LinkChange = {
  kind: 'link',
  friendIds: { vrchat: 'usr_a', chilloutvr: 'cvr_a' },
  preferredPlatform: 'vrchat'
}

beforeEach(() => {
  vi.clearAllMocks()
  registerLinksHandlers(links)
})

describe('linked friends over IPC', () => {
  it('lists everyone linked, and says so when it cannot', async () => {
    links.list.mockReturnValueOnce(['everyone']).mockImplementationOnce(() => {
      throw new Error('locked')
    })
    expect(await ask('get-linked-profiles')).toEqual(['everyone'])
    await expect(ask('get-linked-profiles')).rejects.toThrow('locked')
  })

  it.each<LinkChange>([
    link,
    { kind: 'unlink', personId: 'one' },
    { kind: 'update', personId: 'one', patch: { customName: null } },
    { kind: 'update', personId: 'one', patch: { customName: 'Al', sharedNote: '' } },
    { kind: 'update', personId: 'one', patch: { preferredPlatform: 'vrchat' } },
    { kind: 'update', personId: 'one', patch: { pictureMode: 'merged' } }
  ])('hands on the change %j', async (change) => {
    links.apply.mockReturnValue('answer')
    expect(await ask('change-linked-profile', change)).toBe('answer')
    expect(links.apply).toHaveBeenCalledExactlyOnceWith(change)
  })

  it.each([
    undefined,
    { ...link, kind: 'replace' },
    { ...link, friendIds: { vrchat: 'usr_a' } },
    { ...link, friendIds: { vrchat: '../bad', chilloutvr: 'cvr_a' } },
    { ...link, preferredPlatform: 'other' },
    { ...link, platformAccountId: 'mine' },
    { kind: 'unlink', personId: '__proto__' },
    { kind: 'update', personId: 'one' },
    { kind: 'update', personId: 'one', patch: { customName: ' ' } },
    { kind: 'update', personId: 'one', patch: { sharedNote: 'n'.repeat(501) } },
    // Main's own: the window can't set them.
    { kind: 'update', personId: 'one', patch: { defaultName: 'Al' } },
    { kind: 'update', personId: 'one', patch: { members: [] } }
  ])('turns down %j', async (request) => {
    await expectRefused('change-linked-profile', request)
    expect(links.apply).not.toHaveBeenCalled()
  })
})
