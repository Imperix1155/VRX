import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkChange } from '@shared/linkedProfiles'
import { registerLinksHandlers } from './links'

const { handlers, trusted } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  trusted: vi.fn(() => true)
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn) }
}))
vi.mock('./security', () => ({ isTrustedIpcSender: trusted }))

const links = { list: vi.fn(), apply: vi.fn() }
const invoke = (channel: string, request?: unknown): unknown =>
  handlers.get(channel)!({ senderFrame: {} }, request)

const link: LinkChange = {
  kind: 'link',
  friendIds: { vrchat: 'usr_a', chilloutvr: 'cvr_a' },
  preferredPlatform: 'vrchat'
}

beforeEach(() => {
  vi.clearAllMocks()
  trusted.mockReturnValue(true)
  registerLinksHandlers(links)
})

describe('linked friends over IPC', () => {
  it('answers only the VRX window', () => {
    trusted.mockReturnValue(false)
    expect(() => invoke('get-linked-profiles')).toThrow('Untrusted IPC sender')
    expect(() => invoke('change-linked-profile', link)).toThrow('Untrusted IPC sender')
    expect(links.list).not.toHaveBeenCalled()
    expect(links.apply).not.toHaveBeenCalled()
  })

  it('lists everyone linked, and says so when it cannot', () => {
    links.list.mockReturnValueOnce(['everyone']).mockImplementationOnce(() => {
      throw new Error('locked')
    })
    expect(invoke('get-linked-profiles')).toEqual(['everyone'])
    expect(() => invoke('get-linked-profiles')).toThrow('locked')
  })

  it.each<LinkChange>([
    link,
    { kind: 'unlink', personId: 'one' },
    { kind: 'update', personId: 'one', patch: { customName: null } },
    { kind: 'update', personId: 'one', patch: { customName: 'Al', sharedNote: '' } },
    { kind: 'update', personId: 'one', patch: { preferredPlatform: 'vrchat' } },
    { kind: 'update', personId: 'one', patch: { pictureMode: 'merged' } }
  ])('hands on the change %j', (change) => {
    links.apply.mockReturnValue('answer')
    expect(invoke('change-linked-profile', change)).toBe('answer')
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
  ])('turns down %j', (request) => {
    expect(invoke('change-linked-profile', request)).toEqual({ ok: false, reason: 'failed' })
    expect(links.apply).not.toHaveBeenCalled()
  })
})
