import { z } from 'zod'
import type { AccountRevision } from '@shared/types'
import { isPlatformId } from '../services/accountSession'
import { SOCIAL_LIST_MAX } from '../services/socialStore'

/** Parts of a request that several channels share. */
export const platform = z.enum(['vrchat', 'chilloutvr'])
export const platformRequest = z.strictObject({ platform })
export const platformId = z.string().refine(isPlatformId)
export const accountRevision: z.ZodType<AccountRevision> = z.strictObject({
  platformAccountId: platformId,
  epoch: z.number().int()
})
export const friendIds = z.array(platformId).min(1).max(SOCIAL_LIST_MAX)
