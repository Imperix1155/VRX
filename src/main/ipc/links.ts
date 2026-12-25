import { ipcMain } from 'electron'
import { z } from 'zod'
import type { LinkChange, LinkedProfile, LinkResult } from '@shared/linkedProfiles'
import { linkPatchSchema, type LinkGraphStore } from '../services/linkGraphStore'
import { platform, platformId } from './schemas'
import { isTrustedIpcSender } from './security'

const changeRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('link'),
    friendIds: z.strictObject({ vrchat: platformId, chilloutvr: platformId }),
    preferredPlatform: platform
  }),
  z.strictObject({ kind: z.literal('update'), personId: platformId, patch: linkPatchSchema }),
  z.strictObject({ kind: z.literal('unlink'), personId: platformId })
])

/** Linked friends. Local to VRX: nothing here reaches a platform. */
export function registerLinksHandlers(links: Pick<LinkGraphStore, 'list' | 'apply'>): void {
  ipcMain.handle('get-linked-profiles', (event): LinkedProfile[] => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    return links.list()
  })

  ipcMain.handle('change-linked-profile', (event, req: LinkChange): LinkResult => {
    if (!isTrustedIpcSender(event.senderFrame)) throw new Error('Untrusted IPC sender')
    const parsed = changeRequest.safeParse(req)
    return parsed.success ? links.apply(parsed.data) : { ok: false, reason: 'failed' }
  })
}
