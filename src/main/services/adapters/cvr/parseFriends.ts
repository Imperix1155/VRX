import { cvrUserId } from '@shared/platformIds'
import type { CvrFriend } from '@shared/types'
import { imageUrl, listIn, readList, record, text } from '../replyFields'
import { categoryIds } from './parseFavorites'

export interface CvrFriendList {
  friends: CvrFriend[]
  complete: boolean
  /** Friend id → the ids of the user's categories they are in. */
  categories: Map<string, string[]>
}

/**
 * `GET /friends`: who the friends are, with nothing about where. That comes over
 * the live connection (`CvrPipeline`), so here everyone is offline.
 */
export function parseCvrFriends(value: unknown): CvrFriendList {
  const { items, complete } = readList(
    listIn(value),
    (entry) => {
      const raw = record(entry)
      const platformUserId = cvrUserId(raw?.id)
      const displayName = text(raw?.name)
      if (platformUserId === null || displayName === null) return null
      const friend: CvrFriend = {
        platform: 'chilloutvr',
        platformUserId,
        displayName,
        avatarUrl: imageUrl(raw?.imageUrl),
        presence: { state: 'offline' },
        status: null,
        statusDescription: null,
        trustRank: null,
        instance: null
      }
      return { friend, categories: categoryIds(raw?.categories) ?? [] }
    },
    ({ friend }) => friend.platformUserId
  )
  return {
    friends: items.map(({ friend }) => friend),
    complete,
    categories: new Map(items.map((item) => [item.friend.platformUserId, item.categories]))
  }
}
