import type { IpcMainInvokeEvent } from 'electron'
import type { AppBackgroundResult } from '@shared/ipc'
import type { AppBackgroundStore } from '../services/appBackground'
import { handle } from './handle'
import { nothing } from './schemas'

/** No request names a picture: main owns the dialog, the path, and the file. */
export function registerAppBackgroundHandlers(
  store: Pick<AppBackgroundStore, 'load' | 'importFrom' | 'clear'>,
  /** The native open dialog over the sender's window; null when cancelled. */
  pickFile: (event: IpcMainInvokeEvent) => Promise<string | null>
): void {
  // One dialog at a time: a second press while it is open joins the first.
  let choosing: Promise<AppBackgroundResult> | null = null
  const choose = async (event: IpcMainInvokeEvent): Promise<AppBackgroundResult> => {
    try {
      const path = await pickFile(event)
      return path === null ? { ok: false, reason: 'cancelled' } : await store.importFrom(path)
    } catch {
      return { ok: false, reason: 'unreadable' }
    }
  }

  handle('get-app-background', nothing, () => store.load())
  handle(
    'choose-app-background',
    nothing,
    (_, event) => (choosing ??= choose(event).finally(() => (choosing = null)))
  )
  handle('clear-app-background', nothing, () => store.clear())
}
