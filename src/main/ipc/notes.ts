import { ipcMain } from 'electron'
import { z } from 'zod'
import { FRIEND_NOTE_MAX_LENGTH } from '@shared/accountNotes'
import type { IpcInvoke } from '@shared/ipc'
import type { AccountNoteService } from '../services/accountNotes'
import { accountRevision, platform, platformId } from './schemas'
import { isTrustedIpcSender } from './security'

const getRequest = z.strictObject({ platform, friendId: platformId })
const target = { platform, friendId: platformId, revision: accountRevision }
const setRequest = z.strictObject({
  ...target,
  note: z.string().refine((note) => note.trimEnd().length <= FRIEND_NOTE_MAX_LENGTH)
})
const syncRequest = z.strictObject({
  ...target,
  mode: z.enum(['check', 'save', 'keep-mine', 'use-account'])
})

export function registerNotesHandlers(notes: AccountNoteService): void {
  ipcMain.handle('get-friend-note', (event, req: IpcInvoke['get-friend-note']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = getRequest.safeParse(req)
    if (!parsed.success) throw new Error('Invalid get-friend-note request')
    return notes.read(parsed.data.platform, parsed.data.friendId)
  })

  ipcMain.handle('set-friend-note', (event, req: IpcInvoke['set-friend-note']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = setRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    return notes.save(parsed.data, parsed.data.note)
  })

  ipcMain.handle('sync-friend-note', (event, req: IpcInvoke['sync-friend-note']['req']) => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = syncRequest.safeParse(req)
    if (!parsed.success) return { ok: false, reason: 'invalid' }
    return notes.sync(parsed.data)
  })
}
