import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountNoteService } from '../services/accountNotes'

import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerNotesHandlers } from './notes'

const target = { platform: 'vrchat', accountId: 'usr_me', friendId: 'usr_a' }
const synced = { ok: true, state: 'saved', note: 'Good friend' }

describe('notes handlers', () => {
  const notes = {
    read: vi.fn(() => 'Good friend'),
    save: vi.fn(() => ({ ok: true })),
    sync: vi.fn(async () => synced)
  }
  beforeEach(() => {
    vi.clearAllMocks()
    registerNotesHandlers(notes as unknown as AccountNoteService)
  })

  function expectUntouched(): void {
    for (const method of Object.values(notes)) expect(method).not.toHaveBeenCalled()
  }

  it('passes well-formed requests to the service', async () => {
    expect(await ask('get-friend-note', target)).toBe('Good friend')
    expect(notes.read).toHaveBeenCalledWith(target)

    const longest = `${'a'.repeat(500)}   `
    expect(await ask('set-friend-note', { ...target, note: longest })).toEqual({ ok: true })
    expect(notes.save).toHaveBeenCalledWith(expect.objectContaining(target), longest)

    expect(await ask('sync-friend-note', { ...target, mode: 'save' })).toBe(synced)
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
  ])('refuses %s', async (_case, bad) => {
    await expectRefused('set-friend-note', { ...target, note: 'x', ...bad })
    await expectRefused('sync-friend-note', { ...target, mode: 'check', ...bad })
    await expectRefused('get-friend-note', { ...target, ...bad })
    expectUntouched()
  })

  it('refuses a note over 500 characters and an unknown sync mode', async () => {
    await expectRefused('set-friend-note', { ...target, note: 'a'.repeat(501) })
    await expectRefused('sync-friend-note', { ...target, mode: 'push-all' })
    expectUntouched()
  })
})
