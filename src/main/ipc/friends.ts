import {
  CircuitOpenError,
  RateLimitError,
  RequestQueueFullError
} from '../services/adapters/errors'
import type { FriendLists } from '../services/friendLists'
import { handle } from './handle'
import { platformRequest } from './schemas'

export function registerFriendsHandlers(friendLists: Pick<FriendLists, 'read'>): void {
  handle('get-friends', platformRequest, async ({ platform }) => {
    try {
      return await friendLists.read(platform)
    } catch (error) {
      // Error properties do not survive Electron's invoke wrapping. Reuse the
      // preload-normalized marker that the query client never retries.
      // A paused platform (three failures in a row) is the same kind of local
      // refusal: retrying inside the pause sends nothing and only spins Retry.
      if (
        error instanceof RateLimitError ||
        error instanceof RequestQueueFullError ||
        error instanceof CircuitOpenError
      ) {
        throw new Error('rate_limited', { cause: error })
      }
      throw error
    }
  })
}
