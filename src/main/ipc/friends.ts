import { isPause } from '../services/adapters/errors'
import type { FriendLists } from '../services/friendLists'
import { handle } from './handle'
import { platformRequest } from './schemas'

export function registerFriendsHandlers(friendLists: Pick<FriendLists, 'read'>): void {
  handle('get-friends', platformRequest, async ({ platform }) => {
    try {
      return await friendLists.read(platform)
    } catch (error) {
      // An error's class does not survive Electron's invoke, so a wait has a
      // message of its own (`isRateLimitedError`): asking again sends nothing.
      throw isPause(error) ? new Error('rate_limited', { cause: error }) : error
    }
  })
}
