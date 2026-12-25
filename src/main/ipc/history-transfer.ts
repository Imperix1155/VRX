import type { IpcMainInvokeEvent } from 'electron'
import type {
  HistoryBackupResult,
  HistoryRestoreResult,
  VrcxHistoryImportResult
} from '@shared/historyTransfer'
import { inHistoryTurn } from '../services/historyTransfer'
import { handle } from './handle'
import { nothing } from './schemas'

export interface HistoryTransferHandlerOptions {
  /** Bring VRCX's history in (`vrcxHistoryImport.ts`). */
  importVrcx: () => Promise<VrcxHistoryImportResult>
  /** Whether a backup or a restore can do anything right now. Asked before a
   *  dialog opens, so one never opens for nothing. */
  isKeeping: () => boolean
  /** The native save dialog over the sender's window: the picked path, or
   *  null when cancelled. */
  pickBackupTarget: (event: IpcMainInvokeEvent) => Promise<string | null>
  /** The native open dialog over the sender's window: the picked path, or
   *  null when cancelled. */
  pickBackupSource: (event: IpcMainInvokeEvent) => Promise<string | null>
  backUp: (targetPath: string) => Promise<HistoryBackupResult>
  restore: (sourcePath: string) => Promise<HistoryRestoreResult>
}

/**
 * Moving saved history. No renderer input on any of the three: main reads
 * VRCX's file itself, owns both dialogs and both paths, and answers with
 * counts or a reason. They run one at a time, in the order pressed, so a
 * restore never lands in the middle of an import.
 */
export function registerHistoryTransferHandlers(options: HistoryTransferHandlerOptions): void {
  const failed = { ok: false, reason: 'failed' } as const

  handle('import-vrcx-history', nothing, () => inHistoryTurn(options.importVrcx, failed))

  handle('backup-history', nothing, (_, event) =>
    inHistoryTurn<HistoryBackupResult>(async () => {
      if (!options.isKeeping()) return { ok: false, reason: 'off' }
      const target = await options.pickBackupTarget(event)
      return target === null ? { ok: false, reason: 'cancelled' } : options.backUp(target)
    }, failed)
  )

  handle('restore-history', nothing, (_, event) =>
    inHistoryTurn<HistoryRestoreResult>(async () => {
      if (!options.isKeeping()) return { ok: false, reason: 'off' }
      const source = await options.pickBackupSource(event)
      return source === null ? { ok: false, reason: 'cancelled' } : options.restore(source)
    }, failed)
  )
}
