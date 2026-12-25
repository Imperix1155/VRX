import { z } from 'zod'
import { PLATFORMS } from '@shared/types'
import { isPlatformId } from '../services/accountSession'
import { SOCIAL_LIST_MAX } from '../services/socialStore'

/** Parts of a request that several channels share. */
export const platform = z.enum(PLATFORMS)
export const platformRequest = z.strictObject({ platform })
export const platformId = z.string().refine(isPlatformId)
/** Which account a request is for (`AccountRef`). */
export const account = { platform, accountId: platformId }
export const friendIds = z.array(platformId).min(1).max(SOCIAL_LIST_MAX)
