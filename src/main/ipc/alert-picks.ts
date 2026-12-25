import { ipcMain } from 'electron'
import { z } from 'zod'
import { ALERT_CHOICES } from '@shared/alertPicks'
import type { IpcInvoke } from '@shared/ipc'
import type { FriendAlertPicks } from '../services/friendAlertPicks'
import { account, friendIds } from './schemas'
import { isTrustedIpcSender } from './security'

const getRequest = z.strictObject(account)
const setRequest = z.strictObject({
  ...account,
  friendIds,
  choice: z.enum(ALERT_CHOICES),
  on: z.boolean()
})

/** Which friends alert the user. Nothing here reaches a platform. */
export function registerAlertPicksHandlers(picks: FriendAlertPicks): void {
  ipcMain.handle('get-alert-picks', (event, req: IpcInvoke['get-alert-picks']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = getRequest.safeParse(req)
    if (!parsed.success) throw new Error('Invalid get-alert-picks request')
    return picks.list(parsed.data)
  })

  ipcMain.handle('set-alert-pick', (event, req: IpcInvoke['set-alert-pick']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = setRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    const { friendIds, choice, on, ...target } = parsed.data
    return picks.set(target, friendIds, choice, on)
  })
}
