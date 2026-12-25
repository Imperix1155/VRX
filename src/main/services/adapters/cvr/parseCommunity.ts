import type {
  CommunityGroup,
  CommunityWorld,
  PersonProfile,
  PersonSummary,
  ProfileBadge
} from '@shared/community'
import { isGroupId, isUserId, isWorldId } from '@shared/platformIds'
import type { CommunitySearchPage } from '../CommunityAdapter'
import { PlatformDataError } from '../errors'
import {
  imageUrl,
  listIn,
  readList,
  record,
  recordOf,
  text,
  wholeNumber,
  type ReadList
} from '../replyFields'
import { parseCvrExploreCandidates } from './parseExplore'

/** ChilloutVR's text for "nothing featured". */
const NO_BADGE = 'No badge featured'

/** What a group without a banner names as its banner. The file does not exist. */
const NO_BANNER =
  '/groups/00000000-0000-0000-0000-000000000000/banners/00000000-0000-0000-0000-000000000000.png'

/** A person from `GET /search/{term}` or `GET /users/{id}`. */
export function parseCvrPerson(value: unknown): PersonSummary | null {
  const raw = record(value)
  const displayName = text(raw?.name)
  if (!raw || !isUserId('chilloutvr', raw.id) || displayName === null) return null
  return {
    platform: 'chilloutvr',
    // The one spelling every reader uses, so that it matches the friends list.
    userId: raw.id.toLowerCase(),
    displayName,
    imageUrl: imageUrl(raw.imageUrl, raw.image)
  }
}

function parseFeaturedBadge(value: unknown): ProfileBadge[] {
  const raw = record(value)
  const name = text(raw?.name)
  if (name === null || name === NO_BADGE) return []
  return [{ name, imageUrl: imageUrl(raw?.imageUrl, raw?.image) }]
}

/** `GET /users/{id}`: the profile fields VRX shows, nothing else. */
export function parseCvrProfile(value: unknown, userId: string): PersonProfile {
  const raw = recordOf(value, userId)
  const person = parseCvrPerson(raw)
  if (!person) throw new PlatformDataError('Unreadable ChilloutVR profile')
  const rank = text(raw.rank)
  return {
    ...person,
    pronouns: text(raw.profilePronouns),
    bio: text(raw.profileBio),
    rank: rank === null ? null : { kind: 'label', value: rank },
    badges: parseFeaturedBadge(raw.featuredBadge)
  }
}

/** `GET /search/{term}`: users, worlds, avatars and props in one list. */
export function parseCvrSearch(value: unknown, max: number): CommunitySearchPage {
  const ofType = (type: string): unknown[] =>
    listIn(value).filter((entry) => text(record(entry)?.type)?.toLowerCase() === type)
  return {
    people: readList(ofType('user'), parseCvrPerson, (person) => person.userId, max).items,
    worlds: parseCvrExploreCandidates({ entries: ofType('world').slice(0, max) })
  }
}

/** `GET /users/{id}/worlds`: a person's public worlds, for display only. */
export function parseCvrProfileWorlds(value: unknown, max: number): ReadList<CommunityWorld> {
  const read = (entry: unknown): CommunityWorld | null => {
    const raw = record(entry)
    const name = text(raw?.name)
    if (!raw || !isWorldId('chilloutvr', raw.id) || name === null) return null
    return {
      platform: 'chilloutvr',
      worldId: raw.id.toLowerCase(),
      name,
      imageUrl: imageUrl(raw.imageUrl, raw.image)
    }
  }
  return readList(listIn(value), read, (world) => world.worldId, max)
}

/**
 * `GET /groups` (the user's own) and `GET /users/{id}/groups`, both
 * `{ owned, member }`. Only in the user's own is that split their role.
 */
export function parseCvrGroups(
  value: unknown,
  isOwn: boolean,
  max: number
): ReadList<CommunityGroup> {
  const raw = record(value)
  const owned: unknown[] = Array.isArray(raw?.owned) ? raw.owned : []
  const member = Array.isArray(raw?.owned) && !Array.isArray(raw.member) ? [] : listIn(raw?.member)
  const read = (entry: unknown): CommunityGroup | null => {
    const group = record(entry)
    const name = text(group?.name)
    if (!group || !isGroupId('chilloutvr', group.id) || name === null) return null
    const bannerUrl = imageUrl(group.banner)
    return {
      platform: 'chilloutvr',
      groupId: group.id.toLowerCase(),
      name,
      code: text(group.tag),
      description: text(group.description),
      imageUrl: imageUrl(group.image, group.imageUrl),
      bannerUrl: bannerUrl?.includes(NO_BANNER) ? null : bannerUrl,
      memberCount: wholeNumber(group.memberCount),
      role: !isOwn ? null : owned.includes(entry) ? 'owner' : 'member'
    }
  }
  return readList([...owned, ...member], read, (group) => group.groupId, max)
}

/** `GET /public/userstats`: everyone online on ChilloutVR now. */
export function parseCvrPlayersOnline(value: unknown): number {
  const count = wholeNumber(record(record(value)?.usersOnline)?.overall)
  if (count === null) throw new PlatformDataError('ChilloutVR answered no player count')
  return count
}
