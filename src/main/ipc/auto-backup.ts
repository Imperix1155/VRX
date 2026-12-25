import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { isBackupId, type AutoBackup } from '../services/autoBackup'
import { handle } from './handle'
import { nothing } from './schemas'

/** The backup's directory name only, never a path. */
const restoreRequest = z.strictObject({ id: z.string().refine(isBackupId) })

/**
 * Scheduled local backups. The renderer never sends or receives a path.
 * Main owns the folder dialog and answers with a name or a reason.
 */
export function registerAutoBackupHandlers(
  backups: Pick<AutoBackup, 'status' | 'setDirectory' | 'restore'>,
  /** The native folder dialog over the sender's window. Null when cancelled. */
  pickFolder: (event: IpcMainInvokeEvent) => Promise<string | null>
): void {
  handle('get-auto-backup', nothing, () => backups.status())
  handle('choose-auto-backup-folder', nothing, async (_, event) => {
    const picked = await pickFolder(event)
    return picked === null ? { ok: false, reason: 'cancelled' } : backups.setDirectory(picked)
  })
  // VRX's own folder again.
  handle('reset-auto-backup-folder', nothing, () => backups.setDirectory(null))
  handle('restore-auto-backup', restoreRequest, ({ id }) => backups.restore(id))
}
