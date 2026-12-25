import { z } from 'zod'
import { ALERT_CHOICES } from '@shared/alertPicks'
import type { FriendAlertPicks } from '../services/friendAlertPicks'
import { handle } from './handle'
import { account, friendIds } from './schemas'

const pickRequest = z.strictObject({
  ...account,
  friendIds,
  choice: z.enum(ALERT_CHOICES),
  on: z.boolean()
})

/** Which friends alert the user. Nothing here reaches a platform. */
export function registerAlertPicksHandlers(picks: FriendAlertPicks): void {
  handle('get-alert-picks', z.strictObject(account), (asked) => picks.list(asked))
  handle('set-alert-pick', pickRequest, ({ friendIds, choice, on, ...asked }) =>
    picks.set(asked, friendIds, choice, on)
  )
}
