import type { AdapterEvent, Friend, InstanceInfo, Platform } from '@shared/types'
import {
  activityKindsOf,
  type ActivityEntry,
  type ActivityFilter,
  type ActivityKind,
  type ActivityListRequest,
  type FriendListKind,
  type HistoryList
} from '@shared/activity'
import { isWorldHidden } from '@shared/hotInstanceKey'
import { FriendAlerts, type FriendAlert } from './friendAlerts'
import { HistoryDatabase, toActivityEntry, type HistoryAccess } from './historyDatabase'

/** Where an entry happened. Kept in main only, so a world name that resolves a
 *  moment after the move can still fill the entry in. Never kept for a hidden
 *  location. */
interface EntryLocation {
  worldId: string
  instanceId: string
}

interface NewEntry {
  kind: ActivityKind
  platform: Platform
  platformUserId: string
  displayName: string
  worldName?: string | null
  previousName?: string
  location?: EntryLocation | null
}

/** An entry whose world had no name yet. */
interface UnnamedEntry {
  id: number
  platform: Platform
  at: number
  location: EntryLocation
}

interface EventLocation {
  hidden: boolean
  location: EntryLocation | null
}

export interface ActivityFeedOptions {
  /** Where entries are saved between runs. */
  saved: HistoryAccess
  /** Wall clock for the time shown on each entry. */
  now: () => number
  /** Monotonic clock for the transition engine. */
  clock: () => number
  /** Read at each transition: whether the user has the activity list on. */
  isEnabled: () => boolean
  resolveName: (platform: Platform, platformUserId: string) => string | null
  /** An entry was added or filled in. */
  onChanged: () => void
}

/** A world name arriving later than this no longer changes an old entry. */
const BACKFILL_WINDOW_MS = 10 * 60_000

/**
 * The in-app activity list. It runs its own copy of the friend alert
 * transition engine over the same adapter events, so "came online", "joined a
 * world", and "went offline" mean exactly what the alerts mean, without the
 * alerts' toast rate limit. It makes no requests. An entry belongs to the
 * account signed in when it happened, and only that account's list shows it.
 * `history.ts` decides what is saved and what is forgotten, and says so.
 *
 * Privacy matches the alerts: a friend set to Ask Me or Do Not Disturb never
 * has a world recorded, and their moves between worlds are not recorded.
 */
export class ActivityFeed {
  private readonly engine: FriendAlerts
  /** The entries that are not in the file: every one while nothing is being
   *  saved, and any the file could not take. Gone when VRX closes. */
  private readonly unsaved = new HistoryDatabase({ path: null })
  private nextId: number
  private unnamed: UnnamedEntry[] = []
  private current: AdapterEvent | null = null
  /** Friends who came online during the current event. */
  private readonly cameOnline = new Set<string>()

  constructor(private readonly options: ActivityFeedOptions) {
    this.nextId = options.saved.database.maxActivityId() + 1
    this.engine = new FriendAlerts({
      notify: (alert) => this.record(alert),
      clock: options.clock,
      isEnabled: (type) => type !== 'hot-instance',
      resolveName: options.resolveName,
      rateLimited: false
    })
  }

  consume(event: AdapterEvent): void {
    this.current = event
    this.cameOnline.clear()
    try {
      this.engine.consume(event)
      this.fillWorldNames(event)
    } finally {
      this.current = null
      this.cameOnline.clear()
    }
  }

  /** Learn roster friends silently, as the alerts do. */
  seedRoster(platform: Platform, friends: readonly Friend[]): void {
    this.engine.seedRoster(platform, friends)
  }

  /** The newest entries that match, for the accounts signed in right now. */
  list({
    platforms,
    filter,
    friends,
    query,
    count
  }: ActivityListRequest): HistoryList<ActivityEntry> {
    const { database, readKey } = this.options.saved
    const accounts = platforms.flatMap((platform) => {
      const accountKey = readKey(platform)
      if (accountKey === null) return []
      const theirs = friends?.filter((friend) => friend.platform === platform)
      return [{ accountKey, friends: theirs?.map((friend) => friend.friendId) ?? null }]
    })
    // One more than asked, to know whether there are older ones.
    const wanted = { accounts, kinds: activityKindsOf(filter), query, limit: count + 1 }
    const rows = [...this.unsaved.newestActivity(wanted), ...database.newestActivity(wanted)].sort(
      (a, b) => b.id - a.id
    )
    return { rows: rows.slice(0, count).map(toActivityEntry), hasMore: rows.length > count }
  }

  /** Save what is not in the file yet. */
  save(): void {
    this.unsaved.moveActivityTo(this.options.saved.database)
  }

  /** An account boundary: what follows is about whoever signs in. */
  clearPlatform(platform: Platform): void {
    this.engine.clearPlatform(platform)
  }

  /** The page's Clear: forget what it shows, these platforms' entries of the
   *  shown kind. History the page hides (the other platform, other kinds)
   *  stays. */
  clear(platforms: readonly Platform[], filter: ActivityFilter): void {
    const { database, readKey } = this.options.saved
    for (const platform of platforms) {
      const accountKey = readKey(platform)
      if (accountKey === null) continue
      for (const held of [this.unsaved, database]) {
        held.deleteActivity(accountKey, activityKindsOf(filter))
      }
    }
  }

  /** Forget what is not in the file. */
  forget(): void {
    this.unsaved.deleteEverything(this.options.now())
  }

  /** A backup took the place of the file. Ids already given out are never
   *  given again. */
  restored(): void {
    this.forget()
    this.unnamed = []
    this.nextId = Math.max(this.nextId, this.options.saved.database.maxActivityId() + 1)
  }

  /**
   * The friends list changed (`friendLog.ts`): a new friend, someone no longer
   * on the list, a friend's new name. Listed like any other entry.
   */
  recordFriendChange(change: {
    kind: FriendListKind
    platform: Platform
    platformUserId: string
    displayName: string
    previousName?: string
  }): void {
    if (!this.options.isEnabled()) return
    if (change.displayName.trim() !== '') this.add(change)
  }

  private add({ location, ...entry }: NewEntry): void {
    const { database, readKey, saveKey } = this.options.saved
    const { platform } = entry
    const accountKey = readKey(platform)
    if (accountKey === null) return
    const row = {
      worldName: null,
      previousName: null,
      ...entry,
      id: this.nextId++,
      accountKey,
      at: this.options.now()
    }
    const isSaved = saveKey(platform) !== null && database.insertActivity(row)
    if (!isSaved) this.unsaved.insertActivity(row)
    if (location && row.worldName === null) {
      this.unnamed.push({ id: row.id, platform, at: row.at, location })
    }
    this.options.onChanged()
  }

  private record(alert: FriendAlert): void {
    if (alert.type === 'hot-instance') return
    // Read at the decision point, like the alert switches.
    if (!this.options.isEnabled()) return
    const { platform, platformUserId, displayName } = alert
    const key = `${platform}\u0000${platformUserId}`
    const { hidden, location } = this.locationOf(platform, platformUserId)
    let kind: ActivityKind
    if (alert.type === 'in-game') {
      // A hidden friend's moves stay private, even without a world name.
      if (hidden) return
      // Coming online straight into a world is one entry that names the world.
      if (this.cameOnline.has(key)) return
      kind = 'world'
    } else if (alert.type === 'online') {
      this.cameOnline.add(key)
      kind = 'online'
    } else {
      kind = 'offline'
    }
    const world =
      kind === 'offline' || hidden ? {} : { worldName: cleanWorldName(alert.worldName), location }
    this.add({ kind, platform, platformUserId, displayName, ...world })
  }

  /** The location the current event reports for one friend. */
  private locationOf(platform: Platform, platformUserId: string): EventLocation {
    const event = this.current
    if (event === null || event.platform !== platform) return { hidden: false, location: null }
    switch (event.type) {
      case 'friend-presence':
      case 'friend-added':
        if (event.friend.platformUserId !== platformUserId) break
        return {
          hidden: isWorldHidden(event.friend),
          location: isWorldHidden(event.friend) ? null : locationOfInstance(event.friend.instance)
        }
      case 'presence-snapshot': {
        // ChilloutVR only: it has no status that hides a location.
        const entry = event.entries.find((item) => item.platformUserId === platformUserId)
        return { hidden: false, location: locationOfInstance(entry?.instance ?? null) }
      }
      default:
        break
    }
    return { hidden: false, location: null }
  }

  /** Fill recent entries whose world name was not known yet. */
  private fillWorldNames(event: AdapterEvent): void {
    const names = new Map<string, string>()
    let match: (location: EntryLocation) => string | undefined
    switch (event.type) {
      case 'world-metadata':
        match = (location) => (location.worldId === event.worldId ? event.worldName : undefined)
        break
      case 'friend-presence': {
        const instance = event.friend.instance
        if (
          isWorldHidden(event.friend) ||
          instance === null ||
          !instance.worldName ||
          instance.worldId === instance.instanceId
        )
          return
        match = (location) =>
          location.worldId === instance.worldId && location.instanceId === instance.instanceId
            ? (instance.worldName ?? undefined)
            : undefined
        break
      }
      case 'presence-snapshot':
        for (const entry of event.entries) {
          const instance = entry.instance
          // Until ChilloutVR resolves the world, its world id repeats the
          // instance id and the name is the instance's own label.
          if (instance === null || !instance.worldName || instance.worldId === instance.instanceId)
            continue
          names.set(instance.instanceId, instance.worldName)
        }
        if (names.size === 0) return
        match = (location) => names.get(location.instanceId)
        break
      default:
        return
    }
    const cutoff = this.options.now() - BACKFILL_WINDOW_MS
    this.unnamed = this.unnamed.filter((entry) => {
      if (entry.at < cutoff) return false
      if (entry.platform !== event.platform) return true
      const name = cleanWorldName(match(entry.location) ?? null)
      if (name === null) return true
      this.unsaved.setActivityWorldName(entry.id, name)
      this.options.saved.database.setActivityWorldName(entry.id, name)
      this.options.onChanged()
      return false
    })
  }
}

function locationOfInstance(instance: InstanceInfo | null): EntryLocation | null {
  return instance === null ? null : { worldId: instance.worldId, instanceId: instance.instanceId }
}

/** A usable world name, or null. The renderer trims display-only suffixes. */
function cleanWorldName(worldName: string | null): string | null {
  return worldName === null || worldName.trim() === '' ? null : worldName
}
