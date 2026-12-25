/** The favorites in the signed-in user's VRChat account, grouped as VRCX shows them. */
import {
  GAME_FAVORITE_GROUP_NAME_MAX,
  GAME_FAVORITE_GROUPS_MAX,
  type GameFavoriteKind
} from '@shared/gameFavorites'
import { isUserId, isWorldId } from '@shared/platformIds'
import type { GameFavoriteGroupInfo, GameFavoriteMembership } from '../GameFavoritesAdapter'
import { cleanText, listIn, record, wholeNumber } from '../replyFields'

const GROUP_TYPES = ['friend', 'world', 'vrcPlusWorld'] as const
const GROUP_NAME = /^[A-Za-z0-9_]{1,32}$/
const ENTRY_ID = /^fvrt_[0-9a-f-]{36}$/i

/** A favorite group VRX can write to. VRX names it by its key, `<type>:<name>`. */
export interface VrcFavoriteGroup {
  type: (typeof GROUP_TYPES)[number]
  name: string
}

function groupOf(type: unknown, name: unknown): VrcFavoriteGroup | null {
  const known = GROUP_TYPES.find((one) => one === type)
  return known && typeof name === 'string' && GROUP_NAME.test(name) ? { type: known, name } : null
}

function keyOf({ type, name }: VrcFavoriteGroup): string {
  return `${type}:${name}`
}

/** The group behind a key VRX made, or null for anything else. */
export function parseVrcGroupKey(key: string): VrcFavoriteGroup | null {
  const [type, name, more] = key.split(':')
  return more === undefined ? groupOf(type, name) : null
}

/** VRCX's defaults for what the limits reply leaves out. */
const DEFAULT_GROUPS = { friend: 3, world: 4 }
const DEFAULT_CAPACITY = { friend: 150, world: 100, vrcPlusWorld: 100 }
const CAPACITY_MAX = 1_000

/**
 * The groups VRCX shows, from `GET /auth/user/favoritelimits` and
 * `GET /favorite/groups`: `group_0…` for friends and `worlds1…` for worlds, as
 * many as the limits allow, with the names the user gave them. A group of the
 * account under another name takes a free place. VRC+ world groups show only
 * where the account has them.
 */
export function parseVrcFavoriteGroups(
  limits: unknown,
  groups: unknown
): Record<GameFavoriteKind, GameFavoriteGroupInfo[]> {
  const limit = (field: string, type: string, usual: number, max: number): number => {
    const value = wholeNumber(record(record(limits)?.[field])?.[type])
    return value !== null && value <= max ? value : usual
  }
  const own = listIn(groups).flatMap((entry) => {
    const raw = record(entry)
    const group = groupOf(raw?.type, raw?.name)
    return group
      ? [{ ...group, label: cleanText(raw?.displayName, GAME_FAVORITE_GROUP_NAME_MAX) }]
      : []
  })
  const shown = (group: VrcFavoriteGroup, label: string | null): GameFavoriteGroupInfo => ({
    key: keyOf(group),
    name: label,
    capacity: limit('maxFavoritesPerGroup', group.type, DEFAULT_CAPACITY[group.type], CAPACITY_MAX)
  })
  const places = (
    type: GameFavoriteKind,
    usualName: (index: number) => string
  ): GameFavoriteGroupInfo[] => {
    const count = limit('maxFavoriteGroups', type, DEFAULT_GROUPS[type], GAME_FAVORITE_GROUPS_MAX)
    const names = Array.from({ length: count }, (_, index) => usualName(index))
    const ofType = own.filter((group) => group.type === type)
    const others = ofType.filter((group) => !names.includes(group.name))
    return names.map((name) => {
      const group = ofType.find((one) => one.name === name) ?? others.shift()
      return group ? shown(group, group.label) : shown({ type, name }, null)
    })
  }
  const plus = own.filter((group) => group.type === 'vrcPlusWorld')
  return {
    friend: places('friend', (index) => `group_${index}`),
    world: [
      ...places('world', (index) => `worlds${index + 1}`),
      ...plus.map((group) => shown(group, group.label))
    ].slice(0, GAME_FAVORITE_GROUPS_MAX)
  }
}

/** VRChat's own id for one favorite; removing it can name that. */
function entryId(value: unknown): string | null {
  return typeof value === 'string' && ENTRY_ID.test(value) ? value : null
}

/** `GET /favorites?type=friend`: the groups of each friend. */
export function parseVrcFriendFavorites(
  entries: readonly unknown[]
): Map<string, GameFavoriteMembership[]> {
  const friends = new Map<string, GameFavoriteMembership[]>()
  for (const entry of entries) {
    const raw = record(entry)
    const tag: unknown = Array.isArray(raw?.tags) ? raw.tags[0] : undefined
    const group = groupOf(raw?.type, tag)
    if (group?.type !== 'friend' || !isUserId('vrchat', raw?.favoriteId)) continue
    const membership = { key: keyOf(group), entryId: entryId(raw.id) }
    friends.set(raw.favoriteId, [...(friends.get(raw.favoriteId) ?? []), membership])
  }
  return friends
}

/** `GET /worlds/favorites`: the one group of each world, by its bare name. */
export function parseVrcWorldFavorites(
  entries: readonly unknown[],
  groups: readonly GameFavoriteGroupInfo[]
): Map<string, GameFavoriteMembership[]> {
  const worlds = new Map<string, GameFavoriteMembership[]>()
  for (const entry of entries) {
    const raw = record(entry)
    const group = groupOf('world', raw?.favoriteGroup)
    if (!group || !isWorldId('vrchat', raw?.id) || worlds.has(raw.id)) continue
    const plusKey = keyOf({ ...group, type: 'vrcPlusWorld' })
    const isPlus = groups.some(({ key }) => key === plusKey)
    worlds.set(raw.id, [{ key: isPlus ? plusKey : keyOf(group), entryId: entryId(raw.favoriteId) }])
  }
  return worlds
}

/** The id `POST /favorites` gave the new favorite, or null when it did not say. */
export function parseVrcAddedFavorite(value: unknown, id: string): string | null {
  const raw = record(value)
  return raw?.favoriteId === id ? entryId(raw.id) : null
}
