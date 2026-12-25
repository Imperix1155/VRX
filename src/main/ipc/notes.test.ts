import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountNoteService } from '../services/accountNotes'

const handlers = new Map<string, (event: unknown, req: unknown) => unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, fn: (event: unknown, req: unknown) => unknown) => {
      handlers.set(channel, fn)
    })
  }
}))
const trusted = vi.hoisted(() => ({ value: true }))
vi.mock('./security', () => ({ isTrustedIpcSender: vi.fn(() => trusted.value) }))

import { registerNotesHandlers } from './notes'

const target = { platform: 'vrchat', accountId: 'usr_me', friendId: 'usr_a' }
const synced = { ok: true, state: 'saved', note: 'Good friend' }

describe('notes handlers', () => {
  const notes = {
    read: vi.fn(() => 'Good friend'),
    save: vi.fn(() => ({ ok: true })),
    sync: vi.fn(async () => synced)
  }
  const invoke = (channel: string, req: unknown): unknown =>
    handlers.get(channel)!({ senderFrame: {} }, req)

  beforeEach(() => {
    handlers.clear()
    vi.clearAllMocks()
    trusted.value = true
    registerNotesHandlers(notes as unknown as AccountNoteService)
  })

  function expectUntouched(): void {
    for (const method of Object.values(notes)) expect(method).not.toHaveBeenCalled()
  }

  it('rejects an untrusted sender', () => {
    trusted.value = false
    for (const channel of ['get-friend-note', 'set-friend-note', 'sync-friend-note']) {
      expect(() => invoke(channel, target)).toThrow('Untrusted IPC sender')
    }
    expectUntouched()
  })

  it('passes well-formed requests to the service', async () => {
    expect(invoke('get-friend-note', target)).toBe('Good friend')
    expect(notes.read).toHaveBeenCalledWith(target)

    const longest = `${'a'.repeat(500)}   `
    expect(invoke('set-friend-note', { ...target, note: longest })).toEqual({ ok: true })
    expect(notes.save).toHaveBeenCalledWith(expect.objectContaining(target), longest)

    await expect(invoke('sync-friend-note', { ...target, mode: 'save' })).resolves.toBe(synced)
    expect(notes.sync).toHaveBeenCalledWith({ ...target, mode: 'save' })
  })

  it.each([
    ['an unknown platform', { platform: 'steam' }],
    ['no friend', { friendId: '' }],
    ['an unsafe friend id', { friendId: '__proto__' }],
    ['a friend id with a space', { friendId: 'usr a' }],
    ['an overlong friend id', { friendId: 'a'.repeat(129) }],
    ['no account', { accountId: undefined }],
    ['an unsafe account id', { accountId: 'usr:me' }],
    ['an unknown field', { extra: 1 }]
  ])('refuses %s', (_case, bad) => {
    const refused = { ok: false, reason: 'invalid' }
    expect(invoke('set-friend-note', { ...target, note: 'x', ...bad })).toEqual(refused)
    expect(invoke('sync-friend-note', { ...target, mode: 'check', ...bad })).toEqual(refused)
    expect(() => invoke('get-friend-note', { ...target, ...bad })).toThrow('Invalid')
    expectUntouched()
  })

  it('refuses a note over 500 characters and an unknown sync mode', () => {
    const refused = { ok: false, reason: 'invalid' }
    expect(invoke('set-friend-note', { ...target, note: 'a'.repeat(501) })).toEqual(refused)
    expect(invoke('sync-friend-note', { ...target, mode: 'push-all' })).toEqual(refused)
    expectUntouched()
  })
})
