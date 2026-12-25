/**
 * A friend as VRChat describes one, in the friends list and in live events. The
 * dot and the pill are two things (DESIGN.md §5): where someone is comes from
 * outside their record, what they say about it is their own `status`.
 */
import { OWN_STATUSES, type OwnStatus } from '@shared/ownProfile'
import type { PresenceState, UserStatus, VrcFriend } from '@shared/types'
import { imageUrl, record, text, type Fields } from '../replyFields'
import { parseLocation } from './parseLocation'
import { parseTrustRank } from './parseTrustRank'

/** VRChat's words for the status a user picks. */
export const VRC_STATUS_WORDS: Readonly<Record<OwnStatus, string>> = {
  'join-me': 'join me',
  online: 'active',
  'ask-me': 'ask me',
  dnd: 'busy'
}

/** The status behind VRChat's word, or null for none and for a word VRX does not know. */
export function vrcStatus(word: unknown): OwnStatus | null {
  if (typeof word !== 'string') return null
  return OWN_STATUSES.find((status) => VRC_STATUS_WORDS[status] === word.toLowerCase()) ?? null
}

function friendStatus(word: unknown): UserStatus {
  if (typeof word !== 'string' || word.toLowerCase() === 'offline') return null
  // An unknown word still says that they are there.
  return vrcStatus(word) ?? 'online'
}

/** Where a friend is now. */
export type StateOf = (userId: string) => PresenceState

/**
 * Where the signed-in user's own record says their friends are: in a world, on
 * the website or in the app, or offline. Null when it does not say, which is
 * not the same as everyone being offline.
 */
export function parseVrcStates(me: Fields): StateOf | null {
  const ids = (value: unknown): Set<unknown> | null =>
    Array.isArray(value) && value.every((id) => typeof id === 'string') ? new Set(value) : null
  const inGame = ids(me.onlineFriends)
  const active = ids(me.activeFriends)
  if (!inGame || !active || !ids(me.offlineFriends)) return null
  return (userId) => (inGame.has(userId) ? 'in-game' : active.has(userId) ? 'active' : 'offline')
}

/**
 * VRChat's smaller copy of an uploaded picture, `width` pixels wide: the
 * original can be over the picture cache's 3 MiB limit. Any other address stays
 * as it is.
 */
export function smallerPicture(url: unknown, width = 256): string | null {
  if (typeof url !== 'string') return null
  return url.replace(
    /^https:\/\/api\.vrchat\.cloud\/api\/1\/file\/(file_[a-f0-9-]+)\/(\d+)(?:\/file)?\/?$/,
    `https://api.vrchat.cloud/api/1/image/$1/$2/${width}`
  )
}

/**
 * Someone's picture: the one they chose before their avatar's, which shows a
 * gray robot for private avatars. Friends carry `iconUrl` today; the others are
 * older fields VRChat still sends in places.
 */
export function vrcPicture(user: Fields): string | null {
  return imageUrl(
    smallerPicture(user.iconUrl),
    user.userIcon,
    user.profilePicOverrideThumbnail,
    user.currentAvatarThumbnailImageUrl,
    smallerPicture(user.currentAvatarImageUrl)
  )
}

export function parseVrcFriend(value: unknown, stateOf: StateOf): VrcFriend | null {
  const raw = record(value)
  const platformUserId = text(raw?.id)
  const displayName = text(raw?.displayName)
  if (!raw || platformUserId === null || displayName === null) return null
  return {
    platform: 'vrchat',
    platformUserId,
    displayName,
    avatarUrl: vrcPicture(raw),
    presence: { state: stateOf(platformUserId) },
    status: friendStatus(raw.status),
    statusDescription: text(raw.statusDescription),
    trustRank: parseTrustRank(raw.tags),
    instance: parseLocation(raw.location)
  }
}
