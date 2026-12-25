import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PERSON_ACTIONS } from '@shared/personActions'
import type { PersonActionsService } from '../services/personActions'
import { ask, expectRefused } from './__testutils__/ipcTestKit'
import { registerPersonActionHandler } from './person-actions'

const act = vi.fn(async () => ({ ok: true }))
const press = {
  platform: 'chilloutvr',
  userId: 'usr_5a3c1e2d-0000-4000-8000-000000000001',
  action: 'block'
}

beforeEach(() => {
  act.mockClear()
  registerPersonActionHandler({ act } as unknown as PersonActionsService)
})

describe('person-action', () => {
  it.each(PERSON_ACTIONS)('passes %s on for one person', async (action) => {
    expect(await ask('person-action', { ...press, action })).toEqual({ ok: true })
    expect(act).toHaveBeenCalledExactlyOnceWith('chilloutvr', press.userId, action)
  })

  it.each([
    null,
    { ...press, platform: 'steam' },
    { ...press, action: 'mute' },
    { ...press, action: undefined },
    { ...press, userId: '' },
    { ...press, userId: 'x'.repeat(65) },
    { ...press, userId: 42 },
    { ...press, userId: [press.userId] },
    { ...press, all: true }
  ])('refuses %j', async (request) => {
    await expectRefused('person-action', request)
    expect(act).not.toHaveBeenCalled()
  })
})
