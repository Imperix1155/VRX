import { ipcMain } from 'electron'
import type { ConnectionHealthByPlatform } from '@shared/types'
import type { AppStatusService } from '../services/appStatus'
import { isTrustedIpcSender } from './security'

export function registerAppStatusHandlers(appStatus: AppStatusService): void {
  ipcMain.handle('get-app-status', (event): ConnectionHealthByPlatform => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    return appStatus.snapshot()
  })
}
