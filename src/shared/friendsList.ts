/**
 * How a platform's friends list changes. Main keeps the list and each window
 * shows a copy, and both work it out here, so the two never disagree.
 */
import type { BroadcastAdapterEvent } from './ipc'
import type { Friend, InstanceInfo } from './types'

/** Nobody knows more about someone offline: no status, and no place. */
const offline = (friend: Friend): Friend => ({
  ...friend,
  presence: { state: 'offline' },
  status: null,
  statusDescription: null,
  instance: null
})

/** The profile of one and the whereabouts of the other. Both are of one platform. */
const placed = (profile: Friend, place: Pick<Friend, 'presence' | 'instance'>): Friend =>
  ({ ...profile, presence: place.presence, instance: place.instance }) as Friend

/** The list with what is said about each place changed. */
const withPlaces = (friends: Friend[], change: (place: InstanceInfo) => InstanceInfo): Friend[] =>
  friends.map((friend) =>
    friend.instance === null ? friend : { ...friend, instance: change(friend.instance) }
  )

/** A platform's list after one of its live events. */
export function applyFriendEvent(friends: Friend[], event: BroadcastAdapterEvent): Friend[] {
  switch (event.type) {
    case 'friend-added':
    case 'friend-presence': {
      const { friend } = event
      const at = friends.findIndex(({ platformUserId }) => platformUserId === friend.platformUserId)
      return at === -1 ? [...friends, friend] : friends.with(at, friend)
    }
    case 'friend-updated':
      // A profile only: it says nothing about where they are, nor that they are a friend.
      return friends.map((friend) =>
        friend.platformUserId === event.friend.platformUserId
          ? placed(event.friend, friend)
          : friend
      )
    case 'friend-offline':
      return friends.map((friend) =>
        friend.platformUserId === event.platformUserId ? offline(friend) : friend
      )
    case 'friend-removed':
      return friends.filter(({ platformUserId }) => platformUserId !== event.platformUserId)
    case 'presence-snapshot': {
      // Everyone who is online, by id alone: the others are not, and whoever the
      // list doesn't have yet comes with the next one that is read.
      const online = new Map(event.entries.map((entry) => [entry.platformUserId, entry]))
      return friends.map((friend) => {
        const entry = online.get(friend.platformUserId)
        return entry === undefined ? offline(friend) : placed(friend, entry)
      })
    }
    case 'world-metadata': {
      const { worldId, worldName, thumbnailUrl } = event
      return withPlaces(friends, (place) =>
        place.worldId === worldId ? { ...place, worldName, thumbnailUrl } : place
      )
    }
    case 'group-metadata': {
      const { groupId, groupName, groupImageUrl } = event
      return withPlaces(friends, (place) =>
        place.groupId === groupId ? { ...place, groupName, groupImageUrl } : place
      )
    }
    case 'auth-invalidated':
    case 'connection':
    case 'roster-changed':
      return friends
  }
}

/**
 * The list once one was read. A read that is not whole says nothing about the
 * friends it left out, so those stay. Friends keep their place in the list.
 */
export function withFriendsRead(known: Friend[], read: Friend[], isWhole: boolean): Friend[] {
  const news = new Map(read.map((friend) => [friend.platformUserId, friend]))
  const kept = known.flatMap((friend) => {
    const now = news.get(friend.platformUserId)
    news.delete(friend.platformUserId)
    return now ?? (isWhole ? [] : friend)
  })
  return [...kept, ...news.values()]
}
