/**
 * Reads the whole VRChat friends list in pages: first those who are there, then
 * those who are not. What cannot be read is left out and makes the list
 * `partial`, so that a page that failed never looks like friends who are gone.
 */
import { MAX_FRIENDS } from '@shared/constants'
import type { VrcFriend } from '@shared/types'
import { isPause, NetworkError, PlatformDataError } from '../errors'
import type { FriendRoster } from '../IPlatformAdapter'
import { listIn } from '../replyFields'
import { parseVrcFriend, type StateOf } from './parseFriend'

const PAGE_SIZE = 100

/** `get` asks VRChat for one path; `stateOf` says where each friend is. */
export async function fetchFriends(
  get: (path: string) => Promise<unknown>,
  stateOf: StateOf
): Promise<FriendRoster> {
  // One row per friend, the later one: someone who comes or goes between the
  // two passes is in both. The pages have moved then, so one may be missing.
  const friends = new Map<string, VrcFriend>()
  let complete = true
  try {
    for (const offline of [false, true]) {
      for (
        let offset = 0;
        offset < MAX_FRIENDS && friends.size < MAX_FRIENDS;
        offset += PAGE_SIZE
      ) {
        const query = `offset=${offset}&n=${PAGE_SIZE}&offline=${offline}`
        const page = await get(`/auth/user/friends?${query}`).then(listIn, asGap)
        if (page === null) {
          complete = false
          continue
        }
        for (const entry of page) {
          const friend = parseVrcFriend(entry, stateOf)
          if (!friend || friends.has(friend.platformUserId)) complete = false
          if (friend) friends.set(friend.platformUserId, friend)
        }
        if (page.length < PAGE_SIZE) break
      }
    }
  } catch (error) {
    // The pages there are still say something about those in them.
    const isUsable = isPause(error) || error instanceof PlatformDataError
    if (!isUsable || friends.size === 0) throw error
    complete = false
  }
  // Nothing at all because of a failure is not the same as having no friends.
  if (!complete && friends.size === 0) throw new PlatformDataError('No VRChat friend could be read')
  const isWhole = complete && friends.size < MAX_FRIENDS
  return {
    friends: [...friends.values()].slice(0, MAX_FRIENDS),
    completeness: isWhole ? 'complete' : 'partial'
  }
}

/** One page that did not come; the pages after it are still asked for. */
function asGap(error: unknown): null {
  if (error instanceof NetworkError) return null
  throw error
}
