import { z } from 'zod'
import { JOIN_MODES, PLATFORMS } from '@shared/types'
import { isPlatformId } from '../services/accountSession'
import { SOCIAL_LIST_MAX } from '../services/socialStore'

/** The request of a channel that takes none. */
export const nothing = z.void()

/** Parts of a request that several channels share. */
export const platform = z.enum(PLATFORMS)
export const platformRequest = z.strictObject({ platform })
/** Each platform at most once, and at least one. */
export const platforms = z
  .array(platform)
  .min(1)
  .refine((named) => new Set(named).size === named.length)
export const joinMode = z.enum(JOIN_MODES)
/** Someone on a platform. A shape only: main acts on people it knows. */
export const person = { platform, userId: z.string().min(1).max(64) }
export const platformId = z.string().refine(isPlatformId)
/** Which account a request is for (`AccountRef`). */
export const account = { platform, accountId: platformId }
export const friendIds = z.array(platformId).min(1).max(SOCIAL_LIST_MAX)
/** The reference Explore handed out for a world or a room. */
export const exploreRef = z.string().min(1).max(128)
