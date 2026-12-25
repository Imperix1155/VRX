/**
 * What friends did, worked out once from the live events: who came online,
 * went to another instance or went offline, and which instances became hot.
 * The alerts (`friendAlerts.ts`) and the Activity list (`activityFeed.ts`) both
 * read it, so the two never disagree.
 *
 * Holds how VRX last saw each friend, in memory only, and asks for nothing.
 */
import type { FriendAlertKind } from '@shared/alertPicks'
import { hotInstanceKey, isHotInstanceMember, isWorldHidden } from '@shared/hotInstanceKey'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import type { Friend, InstanceInfo, Platform, PresenceState } from '@shared/types'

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

export interface FriendMovesOptions {
  /** A name from the friends list, for events that carry none (ChilloutVR's). */
  nameOf: (platform: Platform, platformUserId: string) => string | null
  /** How many friends make an instance hot. Read at every event. */
  hotThreshold: () => number
}

/** One friend, as VRX last saw them. */
interface Seen {
  platform: Platform
  id: string
  name: string | null
  presence: { state: PresenceState }
  status: Friend['status']
  /** Where they are while in a world. Null between two instances ("traveling"). */
  instance: InstanceInfo | null
  /** Between two instances: how they were seen in the last one. */
  left: Seen | null
}

export class FriendMoves {
  private readonly seen: Record<Platform, Map<string, Seen>> = {
    vrchat: new Map(),
    chilloutvr: new Map()
  }
  /** Platforms whose list of who is online arrived since they last connected. */
  private readonly listed = new Set<Platform>()

  constructor(private readonly options: FriendMovesOptions) {}

  consume(event: BroadcastAdapterEvent): FriendNews {
    const { platform } = event
    const friends = this.seen[platform]
    switch (event.type) {
      case 'connection':
        // What happened while the connection was away is not told as news.
        if (event.health === 'live') this.clearPlatform(platform)
        return NO_NEWS
      case 'auth-invalidated':
        this.clearPlatform(platform)
        return NO_NEWS
      case 'friend-added':
      case 'friend-presence':
        return this.look(platform, [sight(platform, event.friend)])
      case 'friend-offline':
        return this.look(platform, [offline(platform, event.platformUserId)])
      case 'friend-updated': {
        // Says nothing about where they are, but a new status hides or shows it.
        const { platformUserId, displayName, status } = event.friend
        const known = friends.get(platformUserId)
        if (known === undefined) return NO_NEWS
        return this.look(platform, [{ ...known, name: displayName, status }])
      }
      case 'friend-removed':
        friends.delete(event.platformUserId)
        return NO_NEWS
      case 'presence-snapshot': {
        // Everyone who is online: the others are not.
        const online = new Set(event.entries.map((entry) => entry.platformUserId))
        const others = [...friends.keys()].filter((id) => !online.has(id))
        const news = this.look(platform, [
          ...others.map((id) => offline(platform, id)),
          ...event.entries.map((entry) => sight(platform, entry))
        ])
        // The first list says how things stand, not what changed.
        if (this.listed.has(platform)) return news
        this.listed.add(platform)
        return NO_NEWS
      }
      case 'roster-changed':
      case 'world-metadata':
      case 'group-metadata':
        return NO_NEWS
    }
  }

  /**
   * A friends list was read. Learns everyone not seen yet, so that a friend who
   * was offline at launch is news when they come online. What the live events
   * said is newer than the list and stays.
   */
  seedRoster(platform: Platform, roster: readonly Friend[]): void {
    const friends = this.seen[platform]
    for (const friend of roster) {
      if (!friends.has(friend.platformUserId)) {
        friends.set(friend.platformUserId, sight(platform, friend))
      }
    }
  }

  /** The account is gone, or its live connection starts anew. */
  clearPlatform(platform: Platform): void {
    this.seen[platform].clear()
    this.listed.delete(platform)
  }

  /** Takes in what one event shows, and tells what is different now. */
  private look(platform: Platform, sights: readonly Seen[]): FriendNews {
    const friends = this.seen[platform]
    const before = new Map(friends)
    const moves: FriendMove[] = []
    for (const sighted of sights) {
      const { id } = sighted
      const last = friends.get(id)
      if (last === undefined) {
        // Seen for the first time: whatever they are doing, nobody saw it happen.
        friends.set(id, sighted)
        continue
      }
      const now = follow(last, sighted)
      friends.set(id, now)
      const kinds = kindsBetween(last, now)
      const displayName = this.options.nameOf(platform, id) ?? now.name
      // Never the id in place of a name. The move is not told later either.
      if (kinds.length === 0 || !displayName?.trim()) continue
      moves.push({ platform, platformUserId: id, displayName, kinds, place: placeOf(now) })
    }
    return { moves, hot: newlyHot(before, friends, this.options.hotThreshold()) }
  }
}

function sight(
  platform: Platform,
  shown: Pick<Friend, 'platformUserId'> &
    Partial<Pick<Friend, 'displayName' | 'status'>> &
    Pick<Seen, 'presence' | 'instance'>
): Seen {
  const { platformUserId, displayName, presence, status, instance } = shown
  return {
    platform,
    id: platformUserId,
    name: displayName ?? null,
    presence,
    status: status ?? null,
    // A place left over from before they went offline is no place.
    instance: presence.state === 'in-game' ? instance : null,
    left: null
  }
}

const offline = (platform: Platform, platformUserId: string): Seen =>
  sight(platform, { platformUserId, presence: { state: 'offline' }, instance: null })

/** A new sight of a friend, with what it does not say itself. */
function follow(last: Seen, now: Seen): Seen {
  const isBetween = now.presence.state === 'in-game' && now.instance === null
  return {
    ...now,
    name: now.name ?? last.name,
    left: isBetween ? (last.instance === null ? last.left : last) : null
  }
}

function kindsBetween(last: Seen, now: Seen): FriendAlertKind[] {
  const wasOnline = last.presence.state !== 'offline'
  const isOnline = now.presence.state !== 'offline'
  const kinds: FriendAlertKind[] = []
  if (isOnline !== wasOnline) kinds.push(isOnline ? 'online' : 'offline')
  // Back in the instance they were on their way from is no move.
  if (now.instance !== null && instanceOf(now) !== instanceOf(last.left ?? last)) {
    kinds.push('in-game')
  }
  return kinds
}

const instanceOf = ({ platform, instance }: Seen): string | null =>
  instance === null ? null : hotInstanceKey(platform, instance)

/** Where a friend shows they are. */
function placeOf(friend: Seen): Place | null {
  if (friend.instance === null || isWorldHidden(friend)) return null
  const { worldId, instanceId } = friend.instance
  return { worldId, instanceId, worldName: worldNameOf(friend.instance) }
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
const countedIn = (friend: Seen | null | undefined): string | null =>
  friend && isHotInstanceMember(friend) ? instanceOf(friend) : null

/**
 * Instances that reached the threshold with this event. Only the counts before
 * and after it are compared, so two friends who swap places in one ChilloutVR
 * list never look like a crowd.
 */
function newlyHot(
  before: ReadonlyMap<string, Seen>,
  after: ReadonlyMap<string, Seen>,
  threshold: number
): NewlyHot[] {
  const earlier = Map.groupBy(before.values(), countedIn)
  const hot: NewlyHot[] = []
  for (const [instance, members] of Map.groupBy(after.values(), countedIn)) {
    if (instance === null || members.length < threshold) continue
    if ((earlier.get(instance)?.length ?? 0) >= threshold) continue
    const arrivals = members
      .map((friend) => before.get(friend.id))
      .filter((last) => countedIn(last) !== instance)
    // A friend seen for the first time may have been there all along.
    if (arrivals.includes(undefined)) continue
    // Friends back in the hot instance they were on their way from (Rejoin, a
    // portal back) are the same group, not a new one.
    if (arrivals.every((last) => countedIn(last?.left) === instance)) continue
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
