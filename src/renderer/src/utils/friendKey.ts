import type { Friend } from '@shared/types'

/** A friend, or one account of a linked person. */
export type FriendAccount = Pick<Friend, 'platform' | 'platformUserId'>

/** That friend as one string, for maps, sets and React keys. */
export function friendKey({ platform, platformUserId }: FriendAccount): string {
  return `${platform}:${platformUserId}`
}
