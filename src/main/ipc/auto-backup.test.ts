import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutoBackupStatus } from '@shared/autoBackup'
import type { AutoBackup } from '../services/autoBackup'
import { ask, event, expectRefused } from './__testutils__/ipcTestKit'
import { registerAutoBackupHandlers } from './auto-backup'

const idle: AutoBackupStatus = {
  usingDefaultFolder: true,
  folderName: 'backups',
  lastBackupAt: null,
  lastError: null,
  copies: []
}
const folder = { ok: true, usingDefaultFolder: false, folderName: 'picked' } as const
const backups = {
  status: vi.fn<AutoBackup['status']>(async () => idle),
  setDirectory: vi.fn<AutoBackup['setDirectory']>(async () => folder),
  restore: vi.fn<AutoBackup['restore']>(async () => ({ ok: true }))
}
const pickFolder = vi.fn<() => Promise<string | null>>()

beforeEach(() => {
  vi.clearAllMocks()
  pickFolder.mockResolvedValue('/picked/backups')
  registerAutoBackupHandlers(backups, pickFolder)
})

describe('scheduled backups', () => {
  it('say what they last did', async () => {
    expect(await ask('get-auto-backup')).toBe(idle)
  })

  it('go to the folder picked in the dialog, and stay where they are after Cancel', async () => {
    await expectRefused('choose-auto-backup-folder', { path: '/elsewhere' })
    expect(await ask('choose-auto-backup-folder')).toBe(folder)
    expect(pickFolder).toHaveBeenCalledExactlyOnceWith(event)
    expect(backups.setDirectory).toHaveBeenCalledExactlyOnceWith('/picked/backups')

    pickFolder.mockResolvedValue(null)
    expect(await ask('choose-auto-backup-folder')).toEqual({ ok: false, reason: 'cancelled' })
    expect(backups.setDirectory).toHaveBeenCalledOnce()
  })

  it('go back to VRX’s own folder, or say that this did not stick', async () => {
    const failed = { ok: false, reason: 'failed' } as const
    backups.setDirectory.mockResolvedValueOnce(failed)
    expect(await ask('reset-auto-backup-folder')).toBe(failed)
    expect(backups.setDirectory).toHaveBeenCalledExactlyOnceWith(null)
  })

  it.each([
    'vrx-backup-20261125T053301123Z',
    // The copy an earlier restore made of what it replaced.
    'vrx-safety-20261125T053301123Z'
  ])('restore the named copy and nothing else (%s)', async (id) => {
    expect(await ask('restore-auto-backup', { id })).toEqual({ ok: true })
    expect(backups.restore).toHaveBeenCalledExactlyOnceWith(id)
  })

  it.each([
    { id: '../credentials.json' },
    { id: 'vrx-backup-20261125T053301123Z', extra: true },
    'vrx-backup-20261125T053301123Z'
  ])('restore nothing for %j', async (request) => {
    await expectRefused('restore-auto-backup', request)
    expect(backups.restore).not.toHaveBeenCalled()
  })
})
