import type { AvatarItem } from '@shared/avatarLibrary'
import { isAvatarId } from '@shared/platformIds'
import { PlatformDataError } from '../errors'
import {
  imageUrl,
  isoDate,
  listIn,
  readList,
  record,
  recordOf,
  text,
  type ReadList
} from '../replyFields'

/** ChilloutVR tags the signed-in user's own uploads with this category. */
const OWN_AVATAR_CATEGORY = 'avtrmine'

/**
 * `GET /avatars/{id}`: the whole record. Lists and "what someone wears" name
 * only the avatar and its picture, so the rest is null there.
 */
export function parseCvrAvatar(value: unknown): AvatarItem | null {
  const raw = record(value)
  const name = text(raw?.name)
  if (!raw || !isAvatarId('chilloutvr', raw.id) || name === null) return null
  return {
    platform: 'chilloutvr',
    avatarId: raw.id.toLowerCase(),
    name,
    description: text(raw.description),
    imageUrl: imageUrl(raw.imageUrl),
    authorName: text(record(raw.author)?.name),
    visibility: raw.isPublished === true ? 'public' : raw.isPublished === false ? 'private' : null,
    createdAt: isoDate(raw.uploadedAt),
    updatedAt: isoDate(raw.updatedAt)
  }
}

/**
 * `GET /avatars` lists every avatar the user can wear: their own, ones shared
 * with them, and favorites. VRX keeps their own uploads, so that the list means
 * the same as VRChat's.
 */
export function parseCvrOwnAvatars(
  value: unknown,
  me: { userId: string; name: string | null },
  max: number
): ReadList<AvatarItem> {
  const own = listIn(value).filter((entry) => {
    const raw = record(entry)
    if (typeof raw?.authorGuid === 'string') {
      return raw.authorGuid.toLowerCase() === me.userId.toLowerCase()
    }
    // One that cannot be read may be theirs: the list says so.
    if (!raw) return true
    return Array.isArray(raw.categories) && raw.categories.includes(OWN_AVATAR_CATEGORY)
  })
  const list = readList(own, parseCvrAvatar, (avatar) => avatar.avatarId, max)
  return { ...list, items: list.items.map((avatar) => ({ ...avatar, authorName: me.name })) }
}

/** `GET /users/{id}`: the avatar this person wears now, or null when it names none. */
export function parseCvrWornAvatar(value: unknown, userId: string): AvatarItem | null {
  const { avatar } = recordOf(value, userId)
  if (avatar === undefined || avatar === null) return null
  const worn = parseCvrAvatar(avatar)
  if (worn === null) throw new PlatformDataError('Unreadable ChilloutVR avatar')
  return worn
}
