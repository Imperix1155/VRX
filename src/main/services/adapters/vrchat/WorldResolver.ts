/**
 * VRChat world names and pictures (VRX-46), from `GET /worlds/:worldId`, cached
 * for 24 hours within one account (see MetadataResolver).
 */

import { WORLD_CACHE_TTL_MS } from '@shared/constants'
import { imageUrl, record, text } from '../avatarItemFields'
import { MetadataResolver, type MetadataResolverOptions } from '../MetadataResolver'

export interface WorldMeta {
  name: string
  thumbnailUrl: string | null
}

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
      const world = record(await fetcher(worldId))
      const name = text(world?.name)
      // Without a name there is nothing to show; without a picture there is.
      return name === null ? null : { name, thumbnailUrl: imageUrl(world?.thumbnailImageUrl) }
    }
  })
}
