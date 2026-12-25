import type { IpcMainInvokeEvent } from 'electron'
import type { DataExportResult } from '@shared/ipc'
import { PLATFORMS } from '@shared/types'
import {
  buildDataExport,
  dataExportFileName,
  serializeDataExport,
  type DataExportSources
} from '../services/dataExport'
import { handle } from './handle'
import { nothing } from './schemas'

export interface DataExportHandlerOptions {
  sources: DataExportSources
  /**
   * Show the native save dialog over the sender's window and write `content`
   * to the file the user picks. False when the dialog was cancelled; throws
   * when the file could not be written.
   */
  saveFile: (event: IpcMainInvokeEvent, suggestedName: string, content: string) => Promise<boolean>
  /**
   * Runs once an export is known to be possible, before the file is built:
   * waits for the once-per-sign-in favorites read. Never a refresh, never a
   * write, and bounded in time by the caller.
   */
  prepare: () => Promise<void>
}

/**
 * Export friends, notes and favorites. No renderer input: main builds the
 * file from what it already holds, owns the dialog and the path, and answers
 * with counts only. The one thing it may wait for is the favorites read VRX
 * makes once per sign-in anyway (`prepare`); an account that changes during
 * that wait gets `stale` and no dialog.
 */
export function registerDataExportHandlers({
  sources,
  saveFile,
  prepare
}: DataExportHandlerOptions): void {
  const accounts = (): string => PLATFORMS.map(sources.accountId).join()
  const save = async (event: IpcMainInvokeEvent): Promise<DataExportResult> => {
    try {
      const pressedUnder = accounts()
      // Refuse first, so a signed-out or still-loading app starts no read.
      const ready = buildDataExport(sources)
      if (!ready.ok) return ready
      await prepare().catch(() => undefined)
      // Another account, or none, after the wait ends this export: the next
      // press starts over. Nothing waits between this check and the build,
      // and the dialog saves the text built here.
      if (accounts() !== pressedUnder) return { ok: false, reason: 'stale' }
      const built = buildDataExport(sources)
      if (!built.ok) return built
      const name = dataExportFileName(sources.now())
      const saved = await saveFile(event, name, serializeDataExport(built.file))
      if (!saved) return { ok: false, reason: 'cancelled' }
      return { ok: true, ...built.counts, gameFavoritesMissing: built.gameFavoritesMissing }
    } catch {
      return { ok: false, reason: 'save-failed' }
    }
  }

  // One dialog at a time: a second press while it is open joins the first.
  let saving: Promise<DataExportResult> | null = null
  handle(
    'export-data',
    nothing,
    (_, event) => (saving ??= save(event).finally(() => (saving = null)))
  )
}
