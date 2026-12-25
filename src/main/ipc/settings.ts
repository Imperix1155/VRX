import { ipcMain } from 'electron'
import type { IpcInvoke } from '@shared/ipc'
import { isRecord } from '@shared/isRecord'
import type { Settings } from '@shared/settings'
import { settingsStore } from '../services/settings'
import { isTrustedIpcSender } from './security'

/**
 * Settings channels (VRX-184) over `services/settings.ts`, which checks every
 * value. `save-settings` settles when the file has the change, and rejects when
 * it cannot.
 */
export function registerSettingsHandlers(): void {
  ipcMain.handle('get-settings', (event): IpcInvoke['get-settings']['res'] => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    return settingsStore.forWindow()
  })

  ipcMain.handle(
    'save-settings',
    (event, req: IpcInvoke['save-settings']['req'] | undefined): Promise<Settings> => {
      if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
      const patch: unknown = req?.patch
      if (!isRecord(patch)) throw new Error('save-settings: patch must be an object')
      return settingsStore.save(patch)
    }
  )
}
