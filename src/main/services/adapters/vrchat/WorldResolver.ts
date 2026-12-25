/**
 * VRChat world names and pictures (VRX-46), from `GET /worlds/:worldId`, cached
 * for 24 hours within one account (see MetadataResolver).
 */

import { z } from 'zod'
import { WORLD_CACHE_TTL_MS } from '@shared/constants'
import { MetadataResolver, type MetadataResolverOptions } from '../MetadataResolver'

export interface WorldMeta {
  name: string
  thumbnailUrl: string | null
}

/**
 * Only `name` is critical: a world with no name has nothing to show. An odd
 * picture reads as none instead of losing the name with it.
 */
const worldSchema = z.object({
  name: z.string(),
  thumbnailImageUrl: z.string().nullable().catch(null)
})

export function createWorldResolver(
  options: Omit<MetadataResolverOptions<WorldMeta>, 'fetch' | 'ttlMs'> & {
    fetcher: (worldId: string) => Promise<unknown>
  }
): MetadataResolver<WorldMeta> {
  const { fetcher, ...cache } = options
  return new MetadataResolver<WorldMeta>({
    ...cache,
    ttlMs: WORLD_CACHE_TTL_MS,
    fetch: async (worldId) => {
      const parsed = worldSchema.safeParse(await fetcher(worldId))
      if (!parsed.success) return null
      return { name: parsed.data.name, thumbnailUrl: parsed.data.thumbnailImageUrl }
    }
  })
}
