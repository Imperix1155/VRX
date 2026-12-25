import { z } from 'zod'
import type { InboxService } from '../services/inbox'
import { handle } from './handle'
import { nothing, platform, platforms } from './schemas'

/** `<kind>:<platform record ID>`, as `InboxService` issues it. */
const itemId = z
  .string()
  .max(160)
  .regex(/^(invite|invite-request|friend-request):[A-Za-z0-9_:.-]+$/)

/**
 * The inbox. Every action here only changes what VRX shows: nothing reaches
 * either platform, so dismissing never answers or declines anything. Answering
 * a friend request lives in `person-actions.ts`.
 */
export function registerInboxHandlers(inbox: InboxService): void {
  handle('get-inbox', nothing, () => inbox.snapshot())
  handle('dismiss-inbox-item', z.strictObject({ platform, id: itemId }), ({ platform, id }) => {
    inbox.dismiss(platform, id)
  })
  handle('clear-inbox', z.strictObject({ platforms }), ({ platforms }) => inbox.clear(platforms))
}
