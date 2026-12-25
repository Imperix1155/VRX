import { z } from 'zod'
import { PICTURE_RENDITIONS } from '@shared/types'
import { AVATAR_MAX_URL_LENGTH, avatarCache } from '../services/avatarCache'
import { handle } from './handle'

const pictureRequest = z.strictObject({
  url: z.string().max(AVATAR_MAX_URL_LENGTH),
  rendition: z.enum(PICTURE_RENDITIONS),
  keptOnly: z.boolean().optional()
})

export function registerAvatarHandlers(): void {
  handle('get-avatar', pictureRequest, ({ url, rendition, keptOnly }) => {
    if (keptOnly) return avatarCache.peek(url, rendition)
    return rendition === 'picture' ? avatarCache.getPicture(url) : avatarCache.get(url, rendition)
  })
}
