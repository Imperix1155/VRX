import { z } from 'zod'
import type { AvatarLibraryService } from '../services/avatarLibraryService'
import { handle } from './handle'
import { platform, platformRequest } from './schemas'

// Shape only; the service accepts an ID only when it listed that avatar itself.
const avatarRequest = z.strictObject({ platform, avatarId: z.string().min(1).max(64) })

/** The renderer names a platform and an avatar main listed; main owns every request. */
export function registerAvatarLibraryHandlers(service: AvatarLibraryService): void {
  handle('get-avatar-library', platformRequest, ({ platform }) => service.getLibrary(platform))
  handle('get-current-avatar', platformRequest, ({ platform }) => service.getCurrent(platform))
  handle('get-avatar-details', avatarRequest, ({ platform, avatarId }) =>
    service.getDetails(platform, avatarId)
  )
  handle('switch-avatar', avatarRequest, ({ platform, avatarId }) =>
    service.switchAvatar(platform, avatarId)
  )
}
