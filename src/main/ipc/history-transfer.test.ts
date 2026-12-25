import { describe, expect, it, vi } from 'vitest'
import type { AutoBackupRestoreResult } from '@shared/autoBackup'
import { inHistoryTurn } from '../services/historyTransfer'
import { ask, event, expectRefused } from './__testutils__/ipcTestKit'
import {
  registerHistoryTransferHandlers,
  type HistoryTransferHandlerOptions
} from './history-transfer'

function setup(
  overrides: Partial<HistoryTransferHandlerOptions> = {}
): HistoryTransferHandlerOptions {
  const options: HistoryTransferHandlerOptions = {
    importVrcx: vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        friendsSince: 1,
        names: 2,
        visits: 3,
        olderSkipped: false,
        otherAccountSkipped: false
      })
    ),
    isKeeping: () => true,
    pickBackupTarget: vi.fn(() => Promise.resolve('/picked/backup.sqlite3')),
    pickBackupSource: vi.fn(() => Promise.resolve('/picked/backup.sqlite3')),
    backUp: vi.fn(() => Promise.resolve({ ok: true as const })),
    restore: vi.fn(() => Promise.resolve({ ok: true as const })),
    ...overrides
  }
  registerHistoryTransferHandlers(options)
  return options
}

describe('history transfer handlers', () => {
  it('take no input: a request cannot name a file', async () => {
    const options = setup()
    await expectRefused('import-vrcx-history', { path: '/elsewhere' })
    await expectRefused('backup-history', { path: '/elsewhere' })
    await expectRefused('restore-history', { path: '/elsewhere' })
    expect(options.importVrcx).not.toHaveBeenCalled()
    expect(options.pickBackupTarget).not.toHaveBeenCalled()
    expect(options.pickBackupSource).not.toHaveBeenCalled()
  })

  it('answers the import with what main counted', async () => {
    setup()
    await expect(ask('import-vrcx-history')).resolves.toEqual({
      ok: true,
      friendsSince: 1,
      names: 2,
      visits: 3,
      olderSkipped: false,
      otherAccountSkipped: false
    })
  })

  it('backs up to the path main picked, and only main picks it', async () => {
    const options = setup()
    await expect(ask('backup-history')).resolves.toEqual({ ok: true })
    expect(options.pickBackupTarget).toHaveBeenCalledExactlyOnceWith(event)
    expect(options.backUp).toHaveBeenCalledWith('/picked/backup.sqlite3')
  })

  it('opens no dialog while history is not kept', async () => {
    const options = setup({ isKeeping: () => false })
    await expect(ask('backup-history')).resolves.toEqual({ ok: false, reason: 'off' })
    await expect(ask('restore-history')).resolves.toEqual({ ok: false, reason: 'off' })
    expect(options.pickBackupTarget).not.toHaveBeenCalled()
    expect(options.pickBackupSource).not.toHaveBeenCalled()
  })

  it('reports a cancelled dialog and touches nothing', async () => {
    const options = setup({
      pickBackupTarget: () => Promise.resolve(null),
      pickBackupSource: () => Promise.resolve(null)
    })
    await expect(ask('backup-history')).resolves.toEqual({ ok: false, reason: 'cancelled' })
    await expect(ask('restore-history')).resolves.toEqual({ ok: false, reason: 'cancelled' })
    expect(options.backUp).not.toHaveBeenCalled()
    expect(options.restore).not.toHaveBeenCalled()
  })

  it('runs one at a time, in the order pressed', async () => {
    const order: string[] = []
    let finishImport: () => void = () => undefined
    setup({
      importVrcx: () =>
        new Promise((resolve) => {
          order.push('import starts')
          finishImport = () => {
            order.push('import ends')
            resolve({ ok: false, reason: 'no-history' })
          }
        }),
      restore: () => {
        order.push('restore')
        return Promise.resolve({ ok: true })
      }
    })
    const importing = ask('import-vrcx-history')
    const restoring = ask('restore-history')
    await Promise.resolve()
    await Promise.resolve()
    expect(order).toEqual(['import starts'])
    finishImport()
    await importing
    await restoring
    expect(order).toEqual(['import starts', 'import ends', 'restore'])
  })

  it('holds a scheduled restore until the import in progress finishes', async () => {
    let finishImport: () => void = () => undefined
    setup({
      importVrcx: () =>
        new Promise((resolve) => {
          finishImport = () => resolve({ ok: false, reason: 'no-history' })
        })
    })
    const importing = ask('import-vrcx-history')
    let ran = false
    const scheduled = inHistoryTurn<AutoBackupRestoreResult>(
      async () => {
        ran = true
        return { ok: true }
      },
      { ok: false, reason: 'failed' }
    )
    await Promise.resolve()
    expect(ran).toBe(false)
    finishImport()
    await importing
    await scheduled
    expect(ran).toBe(true)
  })

  it('answers failed when a step throws, and the next press still runs', async () => {
    setup({ importVrcx: () => Promise.reject(new Error('boom')) })
    await expect(ask('import-vrcx-history')).resolves.toEqual({ ok: false, reason: 'failed' })
    await expect(ask('backup-history')).resolves.toEqual({ ok: true })
  })
})
