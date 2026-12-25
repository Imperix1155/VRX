/** The categories in the signed-in user's ChilloutVR account, as CVRX reads them. */
import {
  GAME_FAVORITE_GROUP_NAME_MAX,
  GAME_FAVORITE_GROUPS_MAX,
  type GameFavoriteKind
} from '@shared/gameFavorites'
import { PlatformDataError } from '../errors'
import type { GameFavoriteGroupInfo } from '../GameFavoritesAdapter'
import { cleanText, readList, record, recordOf } from '../replyFields'

/** What the user's own categories are called; `wrldmine` and the like are ChilloutVR's. */
const USER_CATEGORY: Record<GameFavoriteKind, RegExp> = {
  friend: /^friends_(?!online$|offline$)[A-Za-z0-9_-]{1,96}$/,
  world: /^worlds_[A-Za-z0-9_-]{1,96}$/
}

/** Whether a category is one the user made, and so one VRX may write to. */
export function isCvrUserCategory(kind: GameFavoriteKind, id: unknown): id is string {
  return typeof id === 'string' && USER_CATEGORY[kind].test(id)
}

/** `GET /categories`: the user's own friend and world categories. */
export function parseCvrCategories(
  value: unknown
): Record<GameFavoriteKind, GameFavoriteGroupInfo[]> {
  const raw = record(value)
  if (!raw) throw new PlatformDataError('Unreadable ChilloutVR categories')
  const read = (kind: GameFavoriteKind, entries: unknown): GameFavoriteGroupInfo[] =>
    readList(
      Array.isArray(entries) ? entries : [],
      (entry) => {
        const category = record(entry)
        if (!isCvrUserCategory(kind, category?.id)) return null
        const name = cleanText(category.name, GAME_FAVORITE_GROUP_NAME_MAX)
        return { key: category.id, name, capacity: null }
      },
      (group) => group.key,
      GAME_FAVORITE_GROUPS_MAX
    ).items
  return { friend: read('friend', raw.friends), world: read('world', raw.worlds) }
}

/** Category ids, or null when the value is not a list of them. */
export function categoryIds(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : null
}

/**
 * Every category a person or a world is in, from `GET /users/{id}` or
 * `GET /worlds/{id}`. A write replaces them all, so VRX needs to be sure.
 */
export function parseCvrItemCategories(value: unknown, id: string): string[] {
  const ids = categoryIds(recordOf(value, id).categories)
  if (ids === null) throw new PlatformDataError('ChilloutVR did not name the categories')
  return ids
}
