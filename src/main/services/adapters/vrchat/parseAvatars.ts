import type { AvatarItem } from '@shared/avatarLibrary'
import { isAvatarId } from '@shared/platformIds'
import { imageUrl, isoDate, record, text } from '../replyFields'

/** An avatar as VRChat's list, its own record and "what someone wears" describe it. */
export function parseVrcAvatar(value: unknown): AvatarItem | null {
  const raw = record(value)
  const name = text(raw?.name)
  if (!raw || !isAvatarId('vrchat', raw.id) || name === null) return null
  return {
    platform: 'vrchat',
    avatarId: raw.id,
    name,
    description: text(raw.description),
    // The thumbnail is the small picture VRChat makes for lists.
    imageUrl: imageUrl(raw.thumbnailImageUrl, raw.imageUrl),
    authorName: text(raw.authorName),
    visibility:
      raw.releaseStatus === 'public' || raw.releaseStatus === 'private' ? raw.releaseStatus : null,
    createdAt: isoDate(raw.created_at),
    updatedAt: isoDate(raw.updated_at)
  }
}
