import { z } from 'zod'
import { OWN_STATUSES } from '@shared/ownProfile'
import type { OwnProfileService } from '../services/ownProfileService'
import { handle } from './handle'
import { platform, platformRequest } from './schemas'

const text = z.string().optional()
const saveRequest = z.strictObject({
  platform,
  changes: z.strictObject({
    bio: text,
    pronouns: text,
    status: z.enum(OWN_STATUSES).optional(),
    statusText: text
  })
})

/** The renderer names a platform and, for a Save, the changed fields; main
 *  owns the account, the request and the one-Save-at-a-time rule. */
export function registerOwnProfileHandlers(service: OwnProfileService): void {
  handle('get-own-profile', platformRequest, ({ platform }) => service.getOwnProfile(platform))
  handle('save-own-profile', saveRequest, ({ platform, changes }) =>
    service.saveOwnProfile(platform, changes)
  )
}
