/**
 * VRChat group names and icons (VRX-260), from `GET /groups/{groupId}`, cached
 * for 24 hours within one account (see MetadataResolver).
 */

import { imageUrl, record, text } from '../avatarItemFields'
import { MetadataResolver, type MetadataResolverOptions } from '../MetadataResolver'
import { profileThumbnail } from './fetchFriends'

/** The Hot Instances group card shows the icon about 200 px wide. */
const GROUP_CARD_ICON_WIDTH = 512

export interface GroupMeta {
  name: string
  iconUrl: string | null
}

/** Group names change rarely; the same window as worlds. */
export const GROUP_CACHE_TTL_MS = 86_400_000

export function createGroupResolver(
  options: Omit<MetadataResolverOptions<GroupMeta>, 'fetch' | 'ttlMs'> & {
    fetcher: (groupId: string) => Promise<unknown>
  }
): MetadataResolver<GroupMeta> {
  const { fetcher, ...cache } = options
  return new MetadataResolver<GroupMeta>({
    ...cache,
    ttlMs: GROUP_CACHE_TTL_MS,
    fetch: async (groupId) => {
      const group = record(await fetcher(groupId))
      const name = text(group?.name)
      if (name === null) return null
      // The full uploaded icon can be over the 3 MiB image limit, so VRX asks for
      // VRChat's bounded rendition, as for friend pictures and the Groups page.
      const icon = profileThumbnail(imageUrl(group?.iconUrl), GROUP_CARD_ICON_WIDTH)
      return { name, iconUrl: icon ?? null }
    }
  })
}
