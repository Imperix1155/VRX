import { ipcMain } from 'electron'
import { z } from 'zod'
import type { IpcInvoke } from '@shared/ipc'
import { PERSON_ACTIONS } from '@shared/personActions'
import type { PersonActionsService } from '../services/personActions'
import { person } from './schemas'
import { isTrustedIpcSender } from './security'

const request = z.strictObject({ ...person, action: z.enum(PERSON_ACTIONS) })

/** One press, one action, one person. The service decides whether it goes out. */
export function registerPersonActionHandler(service: PersonActionsService): void {
  ipcMain.handle('person-action', (event, req: IpcInvoke['person-action']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const { platform, userId, action } = request.parse(req)
    return service.act(platform, userId, action)
  })
}
