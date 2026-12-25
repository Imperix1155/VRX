import { ipcMain } from 'electron'
import { z } from 'zod'
import type { IpcInvoke } from '@shared/ipc'
import type { FriendAlertPicks } from '../services/friendAlertPicks'
import { accountRevision, friendIds, platform, platformRequest } from './schemas'
import { isTrustedIpcSender } from './security'

const friends = { platform, friendIds, revision: accountRevision }
const pickRequest = z.strictObject({ ...friends, picked: z.boolean() })
const alertRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    ...friends,
    kind: z.literal('type'),
    type: z.enum(['online', 'in-game', 'offline']),
    enabled: z.boolean()
  }),
  z.strictObject({ ...friends, kind: z.literal('bypass'), enabled: z.boolean() })
])

/** Local "alert me about this friend" picks. Nothing here reaches a platform. */
export function registerAlertPicksHandlers(picks: FriendAlertPicks): void {
  ipcMain.handle('get-alert-picks', (event, req: IpcInvoke['get-alert-picks']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = platformRequest.safeParse(req)
    if (!parsed.success) throw new Error('Invalid get-alert-picks request')
    return picks.list(parsed.data.platform)
  })

  ipcMain.handle('set-alert-pick', (event, req: IpcInvoke['set-alert-pick']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = pickRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    const { platform, friendIds, picked, revision } = parsed.data
    return picks.set(platform, friendIds, picked, revision)
  })

  ipcMain.handle('set-friend-alert', (event, req: IpcInvoke['set-friend-alert']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = alertRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    const { platform, friendIds, revision, ...change } = parsed.data
    return picks.setFriendAlert(platform, friendIds, change, revision)
  })
}
