import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { PERSON_ACTIONS } from '@shared/personActions'
import type { PersonActionsService } from '../services/personActions'

const { handlers, trusted } = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, request: unknown) => unknown>(),
  trusted: { value: true }
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: IpcMainInvokeEvent, request: unknown) => unknown) =>
      handlers.set(channel, handler)
  }
}))
vi.mock('./security', () => ({ isTrustedIpcSender: () => trusted.value }))
import { registerPersonActionHandler } from './person-actions'

const act = vi.fn(async () => ({ ok: true }))
const call = (req: unknown): unknown =>
  handlers.get('person-action')!({ senderFrame: {} } as IpcMainInvokeEvent, req)
const USER = 'usr_5a3c1e2d-0000-4000-8000-000000000001'

beforeEach(() => {
  handlers.clear()
  trusted.value = true
  act.mockClear()
  registerPersonActionHandler({ act } as unknown as PersonActionsService)
})

describe('Person action IPC boundary', () => {
  it('guards the channel before parsing or delegating', () => {
    trusted.value = false
    expect(() => call({ platform: 'vrchat', userId: USER, action: 'block' })).toThrow(
      'Untrusted IPC sender'
    )
    expect(act).not.toHaveBeenCalled()
  })

  it.each(PERSON_ACTIONS)('passes %s on for one person', async (action) => {
    await expect(call({ platform: 'chilloutvr', userId: USER, action })).resolves.toEqual({
      ok: true
    })
    expect(act.mock.calls).toEqual([['chilloutvr', USER, action]])
  })

  it('rejects unknown platforms and actions, extra keys, lists and unbounded IDs', () => {
    for (const req of [
      null,
      {},
      { platform: 'vrchat', userId: USER },
      { platform: 'steam', userId: USER, action: 'block' },
      { platform: 'vrchat', userId: USER, action: 'mute' },
      { platform: 'vrchat', userId: '', action: 'add' },
      { platform: 'vrchat', userId: 'x'.repeat(65), action: 'add' },
      { platform: 'vrchat', userId: 42, action: 'add' },
      { platform: 'vrchat', userId: [USER], action: 'block' },
      { platform: 'vrchat', userIds: [USER], action: 'block' },
      { platform: 'vrchat', userId: USER, action: 'block', all: true }
    ]) {
      expect(() => call(req)).toThrow()
    }
    expect(act).not.toHaveBeenCalled()
  })
})
