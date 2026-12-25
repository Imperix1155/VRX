import type { AdapterEvent, Friend, InstanceInfo, Platform } from '@shared/types'
import {
  activityKindsOf,
  activitySearchText,
  matchesActivityFilter,
  matchesActivityListQuery,
  type ActivityEntry,
  type ActivityFilter,
  type ActivityKind,
  type ActivityPage,
  type ActivityPageRequest,
  type FriendListKind
} from '@shared/activity'
import {
  ACTIVITY_MAX_ENTRIES_PER_PLATFORM,
  ACTIVITY_PAGE_SIZE,
  ACTIVITY_STRETCH_MAX
} from '@shared/constants'
import { isWorldHidden } from '@shared/hotInstanceKey'
import { FriendAlerts, type FriendAlert } from './friendAlerts'
import { toActivityEntry, type HistoryAccess, type SavedActivityRow } from './historyDatabase'

/** Where an entry happened. Kept in main only, so a world name that resolves a
 *  moment after the move can still fill the entry in. Never kept for a hidden
 *  location. */
interface EntryLocation {
  worldId: string
  instanceId: string
}

interface StoredEntry extends ActivityEntry {
  location: EntryLocation | null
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
  /** Entries were added or filled in. */
  onChanged: () => void
}

/** A world name arriving later than this no longer changes an old entry. */
const BACKFILL_WINDOW_MS = 10 * 60_000

const PLATFORMS: readonly Platform[] = ['vrchat', 'chilloutvr']

/**
 * The in-app activity list. It runs its own copy of the friend alert
 * transition engine over the same adapter events, so "came online", "joined a
 * world", and "went offline" mean exactly what the alerts mean, without the
 * alerts' toast rate limit. It makes no requests. The newest entries per
 * platform stay in memory for the page; while history is saved, each one is
 * also saved under its account, so an account's list comes back when it signs
 * in again (`hydrate`) and older entries can be read a page at a time
 * (`page`). `history.ts` decides when either is forgotten, and says so.
 *
 * Privacy matches the alerts: a friend set to Ask Me or Do Not Disturb never
 * has a world recorded, and their moves between worlds are not recorded.
 */
export class ActivityFeed {
  private readonly engine: FriendAlerts
  private readonly entries = new Map<Platform, StoredEntry[]>(
    PLATFORMS.map((platform) => [platform, []])
  )
  private nextId = 1
  private current: AdapterEvent | null = null
  /** Friends who came online during the current event. */
  private readonly cameOnline = new Set<string>()
  private changed = false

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
    this.flush()
  }

  /** Learn roster friends silently, as the alerts do. */
  seedRoster(platform: Platform, friends: readonly Friend[]): void {
    this.engine.seedRoster(platform, friends)
  }

  /** Newest first, both platforms. */
  list(): ActivityEntry[] {
    const all: ActivityEntry[] = []
    for (const platformEntries of this.entries.values()) {
      for (const entry of platformEntries) all.push(toPublicEntry(entry))
    }
    return all.sort((a, b) => b.id - a.id)
  }

  /**
   * An account is signed in on this platform: bring its saved entries back
   * into the list. Entries already in memory stay; nothing is saved twice.
   * A platform with fewer than its allowance in memory then holds every entry
   * saved for the account, which is how the page knows nothing older exists.
   */
  hydrate(platform: Platform): void {
    const { database, readKey } = this.options.saved
    const accountKey = readKey(platform)
    if (accountKey === null) return
    const platformEntries = this.platformEntries(platform)
    const known = new Set(platformEntries.map((entry) => entry.id))
    const saved = toEntries(database.recentActivity(accountKey, ACTIVITY_MAX_ENTRIES_PER_PLATFORM))
      .filter((entry) => !known.has(entry.id))
      .map((entry) => ({ ...entry, location: null }))
    this.replace(
      platform,
      [...platformEntries, ...saved]
        .sort((a, b) => a.id - b.id)
        .slice(-ACTIVITY_MAX_ENTRIES_PER_PLATFORM)
    )
  }

  /**
   * Older entries than the list holds, or one friend's entries: newest first,
   * one page at a time, or a stretch that is already open (`downTo`). What is
   * saved and what is in memory together: an entry that is not saved, by
   * choice or because the file could not be written, is in memory alone. Like
   * every read here, it asks no platform for anything.
   */
  page(request: ActivityPageRequest): ActivityPage {
    const size = request.downTo === undefined ? ACTIVITY_PAGE_SIZE : ACTIVITY_STRETCH_MAX
    const found = new Map<number, ActivityEntry>()
    for (const entry of [
      ...this.pageFromMemory(request, size + 1),
      ...this.pageFromSaved(request, size + 1)
    ]) {
      found.set(entry.id, entry)
    }
    const entries = [...found.values()].sort((a, b) => b.id - a.id)
    return { entries: entries.slice(0, size), hasMore: entries.length > size }
  }

  /** Saving was just turned on: save what the list holds now. */
  saveAll(): void {
    for (const platformEntries of this.entries.values()) {
      for (const entry of platformEntries) this.save(entry)
    }
  }

  /** An account boundary: its entries leave memory. Saved ones stay under it. */
  clearPlatform(platform: Platform): void {
    this.engine.clearPlatform(platform)
    this.replace(platform, [])
  }

  /** The page's Clear: forget what it shows, these platforms' entries of the
   *  shown kind. History the page hides (the other platform, other kinds)
   *  stays. */
  clear(platforms: readonly Platform[], filter: ActivityFilter): void {
    const { database, readKey } = this.options.saved
    const kinds = activityKindsOf(filter)
    for (const platform of new Set(platforms)) {
      const accountKey = readKey(platform)
      // The saved copy can hold older entries than memory does.
      if (accountKey !== null) database.deleteActivity(accountKey, kinds)
      this.keepOnly(platform, (entry) => !matchesActivityFilter(entry.kind, filter))
      // Older saved entries of the kinds that stay move up into the list.
      this.hydrate(platform)
    }
  }

  /** Forget what is in memory, for every account. */
  forget(): void {
    for (const platform of PLATFORMS) this.replace(platform, [])
  }

  /** What Keep activity for deleted leaves the list too, or a later choice to
   *  save again would write it back. */
  forgetBefore(at: number): void {
    for (const platform of PLATFORMS) this.keepOnly(platform, (entry) => entry.at >= at)
  }

  /**
   * The saved copy was replaced (a restored backup): the list starts over
   * from what is saved now for the accounts signed in. Ids already given out
   * are never given again.
   */
  reload(): void {
    this.nextId = Math.max(this.nextId, this.options.saved.database.maxActivityId() + 1)
    this.forget()
    for (const platform of PLATFORMS) this.hydrate(platform)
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
    if (change.displayName.trim() === '') return
    const entry: StoredEntry = {
      id: this.nextId++,
      kind: change.kind,
      platform: change.platform,
      platformUserId: change.platformUserId,
      displayName: change.displayName,
      worldName: null,
      ...(change.kind === 'renamed' && change.previousName
        ? { previousName: change.previousName }
        : {}),
      at: this.options.now(),
      location: null
    }
    this.push(entry)
    this.flush()
  }

  /** Add one entry to memory and the saved copy, within the allowance. */
  private push(entry: StoredEntry): void {
    const platformEntries = this.platformEntries(entry.platform)
    this.replace(
      entry.platform,
      [...platformEntries, entry].slice(-ACTIVITY_MAX_ENTRIES_PER_PLATFORM)
    )
    this.save(entry)
    this.changed = true
  }

  private save(entry: StoredEntry): void {
    const { database, saveKey } = this.options.saved
    const accountKey = saveKey(entry.platform)
    if (accountKey === null) return
    // Field by field, so the location never reaches the file.
    database.insertActivity({
      id: entry.id,
      accountKey,
      kind: entry.kind,
      platformUserId: entry.platformUserId,
      displayName: entry.displayName,
      worldName: entry.worldName,
      previousName: entry.previousName ?? null,
      at: entry.at
    })
  }

  private record(alert: FriendAlert): void {
    if (alert.type === 'hot-instance') return
    // Read at the decision point, like the alert switches.
    if (!this.options.isEnabled()) return
    const key = `${alert.platform}\u0000${alert.platformUserId}`
    const { hidden, location } = this.locationOf(alert.platform, alert.platformUserId)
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
    const keepsWorld = kind !== 'offline' && !hidden
    const entry: StoredEntry = {
      id: this.nextId++,
      kind,
      platform: alert.platform,
      platformUserId: alert.platformUserId,
      displayName: alert.displayName,
      worldName: keepsWorld ? cleanWorldName(alert.worldName) : null,
      at: this.options.now(),
      location: keepsWorld ? location : null
    }
    this.push(entry)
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
    const { database, saveKey } = this.options.saved
    const cutoff = this.options.now() - BACKFILL_WINDOW_MS
    const platformEntries = this.platformEntries(event.platform)
    for (let i = platformEntries.length - 1; i >= 0; i--) {
      const entry = platformEntries[i]
      if (entry === undefined) continue
      if (entry.at < cutoff) break
      if (entry.worldName !== null || entry.location === null) continue
      const name = cleanWorldName(match(entry.location) ?? null)
      if (name === null) continue
      platformEntries[i] = { ...entry, worldName: name }
      if (saveKey(event.platform) !== null) database.setActivityWorldName(entry.id, name)
      this.changed = true
    }
  }

  private pageFromSaved(request: ActivityPageRequest, limit: number): ActivityEntry[] {
    const { database, readKey } = this.options.saved
    const accounts = request.scope.flatMap(({ platform, beforeId }) => {
      const accountKey = readKey(platform)
      return accountKey === null ? [] : [{ platform, accountKey, beforeId }]
    })
    const friends = request.friends?.flatMap(({ platform, friendId }) => {
      const account = accounts.find((account) => account.platform === platform)
      return account ? [{ accountKey: account.accountKey, platformUserId: friendId }] : []
    })
    return toEntries(
      database.pageActivity({
        accounts,
        kinds: activityKindsOf(request.filter),
        friends: friends ?? null,
        limit,
        downTo: request.downTo ?? null,
        text: request.query?.text ?? null,
        from: request.query?.from ?? null,
        to: request.query?.to ?? null
      })
    )
  }

  private pageFromMemory(request: ActivityPageRequest, limit: number): ActivityEntry[] {
    const before = new Map<Platform, number | null>()
    for (const cursor of request.scope) {
      if (!before.has(cursor.platform)) before.set(cursor.platform, cursor.beforeId)
    }
    const isBefore = (entry: ActivityEntry): boolean => {
      const beforeId = before.get(entry.platform)
      return beforeId !== undefined && (beforeId === null || entry.id < beforeId)
    }
    const friends =
      request.friends === undefined
        ? null
        : new Set(request.friends.map((friend) => `${friend.platform}\u0000${friend.friendId}`))
    const storedNames =
      activitySearchText(request.query?.text) === null ? null : namesStoredIn(this.list())
    return this.list()
      .filter(
        (entry) =>
          isBefore(entry) &&
          (request.downTo === undefined || entry.id >= request.downTo) &&
          matchesActivityFilter(entry.kind, request.filter) &&
          (friends === null || friends.has(`${entry.platform}\u0000${entry.platformUserId}`)) &&
          matchesActivityListQuery(
            entry,
            request.query,
            storedNames?.get(`${entry.platform}\u0000${entry.platformUserId}`)
          )
      )
      .slice(0, limit)
  }

  private flush(): void {
    if (!this.changed) return
    this.changed = false
    this.options.onChanged()
  }

  private platformEntries(platform: Platform): StoredEntry[] {
    return this.entries.get(platform) ?? []
  }

  private replace(platform: Platform, platformEntries: StoredEntry[]): void {
    this.entries.set(platform, platformEntries)
  }

  private keepOnly(platform: Platform, keeps: (entry: StoredEntry) => boolean): void {
    this.replace(platform, this.platformEntries(platform).filter(keeps))
  }
}

function toEntries(rows: readonly SavedActivityRow[]): ActivityEntry[] {
  return rows.map(toActivityEntry).filter((entry) => entry !== null)
}

/** Names saved on this friend's entries: the name at the time, and the one before a rename. */
function namesStoredIn(entries: readonly ActivityEntry[]): Map<string, string[]> {
  const names = new Map<string, string[]>()
  for (const entry of entries) {
    const key = `${entry.platform}\u0000${entry.platformUserId}`
    const stored = names.get(key) ?? []
    stored.push(entry.displayName)
    if (entry.previousName !== undefined) stored.push(entry.previousName)
    names.set(key, stored)
  }
  return names
}

/** The renderer's copy: the backfill location stays in main. */
function toPublicEntry(entry: StoredEntry): ActivityEntry {
  return {
    id: entry.id,
    kind: entry.kind,
    platform: entry.platform,
    platformUserId: entry.platformUserId,
    displayName: entry.displayName,
    worldName: entry.worldName,
    ...(entry.previousName === undefined ? {} : { previousName: entry.previousName }),
    at: entry.at
  }
}

function locationOfInstance(instance: InstanceInfo | null): EntryLocation | null {
  return instance === null ? null : { worldId: instance.worldId, instanceId: instance.instanceId }
}

/** A usable world name, or null. The renderer trims display-only suffixes. */
function cleanWorldName(worldName: string | null): string | null {
  return worldName === null || worldName.trim() === '' ? null : worldName
}
