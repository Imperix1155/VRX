import {
  COMMUNITY_MAX_BADGES,
  type CommunityGroup,
  type CommunityWorld,
  type PersonProfile,
  type PersonSummary,
  type ProfileBadge
} from '@shared/community'
import { isGroupId, isUserId, isWorldId } from '@shared/platformIds'
import { PlatformDataError } from '../errors'
import {
  imageUrl,
  listIn,
  readList,
  record,
  recordOf,
  text,
  wholeNumber,
  type Fields,
  type ReadList
} from '../replyFields'
import { smallerPicture, vrcPicture } from './parseFriend'
import { parseTrustRank } from './parseTrustRank'

/** Group icons show at most about 100 px wide; the banner fills a sheet header. */
const GROUP_ICON_WIDTH = 256
const GROUP_BANNER_WIDTH = 1024

/** A person from `GET /users?search=` or `GET /users/{id}`. */
export function parseVrcPerson(value: unknown): PersonSummary | null {
  const raw = record(value)
  const displayName = text(raw?.displayName)
  if (!raw || !isUserId('vrchat', raw.id) || displayName === null) return null
  return { platform: 'vrchat', userId: raw.id, displayName, imageUrl: vrcPicture(raw) }
}

/** Showcased badges first, hidden ones never. */
function parseBadges(value: unknown): ProfileBadge[] {
  const shown = (Array.isArray(value) ? value : []).flatMap((entry) => {
    const raw = record(entry)
    const name = text(raw?.badgeName)
    if (!raw || raw.hidden === true || name === null) return []
    return [{ name, imageUrl: imageUrl(raw.badgeImageUrl), isShowcased: raw.showcased === true }]
  })
  return shown
    .sort((a, b) => Number(b.isShowcased) - Number(a.isShowcased))
    .slice(0, COMMUNITY_MAX_BADGES)
    .map(({ name, imageUrl }) => ({ name, imageUrl }))
}

/** `GET /users/{id}`: the profile fields VRX shows, nothing else. */
export function parseVrcProfile(value: unknown, userId: string): PersonProfile {
  const raw = recordOf(value, userId)
  const person = parseVrcPerson(raw)
  if (!person) throw new PlatformDataError('Unreadable VRChat profile')
  const rank = parseTrustRank(raw.tags)
  return {
    ...person,
    pronouns: text(raw.pronouns),
    bio: text(raw.bio),
    rank: rank && { kind: 'vrchat-trust', value: rank },
    badges: parseBadges(raw.badges)
  }
}

export function parseVrcPeople(value: unknown, max: number): ReadList<PersonSummary> {
  return readList(listIn(value), parseVrcPerson, (person) => person.userId, max)
}

/** `GET /worlds?userId=`: a person's public worlds, for display only. */
export function parseVrcProfileWorlds(value: unknown, max: number): ReadList<CommunityWorld> {
  const read = (entry: unknown): CommunityWorld | null => {
    const raw = record(entry)
    const name = text(raw?.name)
    if (!raw || !isWorldId('vrchat', raw.id) || name === null) return null
    const picture = imageUrl(raw.thumbnailImageUrl, raw.imageUrl)
    return { platform: 'vrchat', worldId: raw.id, name, imageUrl: picture }
  }
  return readList(listIn(value), read, (world) => world.worldId, max)
}

function groupCode(raw: Fields): string | null {
  const shortCode = text(raw.shortCode)
  const discriminator = text(raw.discriminator)
  return shortCode && discriminator ? `${shortCode}.${discriminator}` : shortCode
}

/**
 * The groups in `GET /users/{id}/groups`. There `id` is the membership
 * (`gmem_`) and `groupId` the group; a plain group record uses `id`. `selfId`
 * names the signed-in user for their own list, which gives the role.
 */
export function parseVrcGroups(
  value: unknown,
  selfId: string | null,
  max: number
): ReadList<CommunityGroup> {
  const read = (entry: unknown): CommunityGroup | null => {
    const raw = record(entry)
    const groupId = [raw?.groupId, raw?.id].find((id) => isGroupId('vrchat', id))
    const name = text(raw?.name)
    if (!raw || groupId === undefined || name === null) return null
    return {
      platform: 'vrchat',
      groupId,
      name,
      code: groupCode(raw),
      description: text(raw.description),
      imageUrl: imageUrl(smallerPicture(raw.iconUrl, GROUP_ICON_WIDTH)),
      bannerUrl: imageUrl(smallerPicture(raw.bannerUrl, GROUP_BANNER_WIDTH)),
      memberCount: wholeNumber(raw.memberCount),
      role: selfId === null ? null : raw.ownerId === selfId ? 'owner' : 'member'
    }
  }
  return readList(listIn(value), read, (group) => group.groupId, max)
}

/** `GET /visits` answers with a bare number: everyone online on VRChat now. */
export function parseVrcPlayersOnline(value: unknown): number {
  const count = wholeNumber(value)
  if (count === null) throw new PlatformDataError('VRChat answered no player count')
  return count
}
