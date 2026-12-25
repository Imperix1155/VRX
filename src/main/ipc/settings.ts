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
 *
 * `onApplied` sees the settings after every save, so what mirrors one of them in
 * main (the native window theme) follows it.
 */
export function registerSettingsHandlers(onApplied?: (settings: Settings) => void): void {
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
      const saved = settingsStore.save(patch)
      // The change is live at once, also when the file cannot take it.
      onApplied?.(settingsStore.current())
      return saved
    }
  )
}
