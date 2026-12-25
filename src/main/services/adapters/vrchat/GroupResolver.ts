/**
 * VRChat group names and icons (VRX-260), from `GET /groups/{groupId}`, cached
 * for 24 hours within one account (see MetadataResolver).
 */

import { z } from 'zod'
import {
  MetadataResolver,
  type MetadataResolverOptions,
  type MetadataSnapshotEntry
} from '../MetadataResolver'
import { profileThumbnail } from './fetchFriends'

/** The Hot Instances group card shows the icon about 200 px wide. */
const GROUP_CARD_ICON_WIDTH = 512

/**
 * The full uploaded icon can be over the 3 MiB image limit, so use VRChat's
 * bounded rendition, as friend pictures and the Groups page do.
 */
function boundedIcon(url: string | null): string | null {
  return profileThumbnail(url, GROUP_CARD_ICON_WIDTH) ?? null
}

const rawGroupSchema = z.object({
  /** Group display name is the only critical field; a missing/blank name is unusable. */
  name: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, { message: 'group name must be non-empty' }),
  iconUrl: z.string().nullable().catch(null).optional()
})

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
      const parsed = rawGroupSchema.safeParse(await fetcher(groupId))
      if (!parsed.success) return null
      return { name: parsed.data.name, iconUrl: boundedIcon(parsed.data.iconUrl ?? null) }
    }
  })
}

/** Older builds stored the full-size icon link; upgrade it on the way in. */
export function upgradeStoredGroups(
  entries: readonly MetadataSnapshotEntry<GroupMeta>[]
): MetadataSnapshotEntry<GroupMeta>[] {
  return entries.map((entry) => ({
    ...entry,
    meta: { ...entry.meta, iconUrl: boundedIcon(entry.meta.iconUrl) }
  }))
}
