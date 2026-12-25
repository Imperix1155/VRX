/**
 * What friends did, worked out once from the friends list before and after each
 * live event (`friendLists.ts`): who came online, went to another instance or
 * went offline, and which instances became hot. The alerts (`friendAlerts.ts`)
 * and the Activity list (`activityFeed.ts`) both read it, so the two never
 * disagree.
 */
import type { FriendAlertKind } from '@shared/alertPicks'
import { hotInstanceKey, isHotInstanceMember, isWorldHidden } from '@shared/hotInstanceKey'
import type { Friend, InstanceInfo, Platform } from '@shared/types'
import type { FriendsChange } from './friendLists'

/** An instance a friend is in. */
export interface Place {
  worldId: string
  instanceId: string
  /** Null until it is known. */
  worldName: string | null
}

/** What one friend did, as one event showed it. */
export interface FriendMove {
  platform: Platform
  platformUserId: string
  displayName: string
  /** In order: someone who comes online straight into a world did both. */
  kinds: readonly FriendAlertKind[]
  /** Where they are now. Null while they are nowhere, on their way, or hide it
   *  (Ask Me and Do Not Disturb). */
  place: Place | null
}

/** An instance that just reached the number of friends the user chose. */
export interface NewlyHot {
  platform: Platform
  instanceId: string
  friendCount: number
  worldName: string | null
}

/** What one event means. */
export interface FriendNews {
  moves: readonly FriendMove[]
  hot: readonly NewlyHot[]
}

export const NO_NEWS: FriendNews = { moves: [], hot: [] }

export class FriendMoves {
  /** Friends on their way to an instance, as they were before they set out. */
  private readonly setOut: Record<Platform, Map<string, Friend>> = {
    vrchat: new Map(),
    chilloutvr: new Map()
  }

  /** `hotThreshold`: how many friends make an instance hot. Read each time. */
  constructor(private readonly hotThreshold: () => number) {}

  /** What is different on a platform's list. */
  between(platform: Platform, { before, after }: FriendsChange): FriendNews {
    const setOut = this.setOut[platform]
    const last = new Map(before.map((friend) => [friend.platformUserId, friend]))
    const beforeSettingOut = (was: Friend): Friend =>
      (isOnTheWay(was) && setOut.get(was.platformUserId)) || was

    const hot = newlyHot(last, after, beforeSettingOut, this.hotThreshold())
    const moves: FriendMove[] = []
    for (const now of after) {
      const { platformUserId, displayName } = now
      const was = last.get(platformUserId)
      // Seen for the first time: whatever they are doing, nobody saw it happen.
      if (was === undefined || was === now) continue
      const kinds = kindsBetween(was, now, beforeSettingOut(was))
      if (kinds.length > 0) {
        moves.push({ platform, platformUserId, displayName, kinds, place: placeOf(now) })
      }
      if (!isOnTheWay(now)) setOut.delete(platformUserId)
      else if (!isOnTheWay(was)) setOut.set(platformUserId, was)
    }
    return { moves, hot }
  }

  /** The account is gone. */
  clearPlatform(platform: Platform): void {
    this.setOut[platform].clear()
  }
}

/** Between two instances: in the game, and nowhere yet. */
const isOnTheWay = ({ presence, instance }: Friend): boolean =>
  presence.state === 'in-game' && instance === null

/** A place left over from before they went offline is no place. */
const instanceOf = ({ platform, presence, instance }: Friend): string | null =>
  presence.state === 'in-game' && instance !== null ? hotInstanceKey(platform, instance) : null

function kindsBetween(was: Friend, now: Friend, setOutFrom: Friend): FriendAlertKind[] {
  const wasOnline = was.presence.state !== 'offline'
  const isOnline = now.presence.state !== 'offline'
  const kinds: FriendAlertKind[] = []
  if (isOnline !== wasOnline) kinds.push(isOnline ? 'online' : 'offline')
  // Back in the instance they were on their way from is no move.
  const instance = instanceOf(now)
  if (instance !== null && instance !== instanceOf(setOutFrom)) kinds.push('in-game')
  return kinds
}

/** Where a friend shows they are. */
function placeOf(friend: Friend): Place | null {
  const { instance } = friend
  if (instance === null || !isHotInstanceMember(friend)) return null
  const { worldId, instanceId } = instance
  return { worldId, instanceId, worldName: worldNameOf(instance) }
}

/**
 * A world's name, or null while it is not known. Until ChilloutVR says which
 * world an instance is in, the world's id repeats the instance's and the name is
 * the label someone gave the instance: fine on a card, but no world's name.
 */
export function worldNameOf({ worldId, instanceId, worldName }: InstanceInfo): string | null {
  return worldId === instanceId || !worldName?.trim() ? null : worldName
}

/** The instance a friend counts toward, or null: in none, or hidden. */
const countedIn = (friend: Friend | undefined): string | null =>
  friend && !isWorldHidden(friend) ? instanceOf(friend) : null

/**
 * Instances that reached the threshold with this event. Only the counts before
 * and after it are compared, so two friends who swap places in one ChilloutVR
 * list never look like a crowd.
 */
function newlyHot(
  before: ReadonlyMap<string, Friend>,
  after: readonly Friend[],
  beforeSettingOut: (was: Friend) => Friend,
  threshold: number
): NewlyHot[] {
  const earlier = Map.groupBy(before.values(), countedIn)
  const hot: NewlyHot[] = []
  for (const [instance, members] of Map.groupBy(after, countedIn)) {
    if (instance === null || members.length < threshold) continue
    if ((earlier.get(instance)?.length ?? 0) >= threshold) continue
    const were = members.map((friend) => before.get(friend.platformUserId))
    // A friend seen for the first time may have been there all along.
    if (were.includes(undefined)) continue
    // Friends back in the hot instance they were on their way from (Rejoin, a
    // portal back) are the same group, not a new one.
    if (were.every((was) => was && countedIn(beforeSettingOut(was)) === instance)) continue
    const places = members.flatMap((friend) => placeOf(friend) ?? [])
    hot.push({
      platform: members[0]!.platform,
      instanceId: places[0]!.instanceId,
      friendCount: members.length,
      worldName: places.find((place) => place.worldName !== null)?.worldName ?? null
    })
  }
  return hot
}
