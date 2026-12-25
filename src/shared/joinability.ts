import { isHotInstanceMember } from './hotInstanceKey'
import type { Friend, InstanceInfo } from './types'

const HIDDEN_WORLD_IDS = new Set(['', 'private', 'offline', 'traveling'])

/** A friend in an instance that can be joined. */
export type JoinableFriend = Friend & { instance: InstanceInfo }

/** Shared, platform-neutral gate used before any friend-instance action. */
export function isFriendJoinable(friend: Friend): friend is JoinableFriend {
  const { platform, instance } = friend
  return (
    instance !== null &&
    isHotInstanceMember(friend) &&
    !HIDDEN_WORLD_IDS.has(instance.worldId) &&
    (platform !== 'chilloutvr' || instance.type !== 'offline')
  )
}
