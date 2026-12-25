import type { Platform } from '@shared/types'
import {
  activityKindsOf,
  type ActivityEntry,
  type ActivityFilter,
  type ActivityKind,
  type ActivityListRequest,
  type FriendListKind,
  type HistoryList
} from '@shared/activity'
import type { BroadcastAdapterEvent } from '@shared/ipc'
import { worldNameOf, type FriendMove, type FriendNews, type Place } from './friendMoves'
import { HistoryDatabase, toActivityEntry, type HistoryAccess } from './historyDatabase'

interface NewEntry {
  kind: ActivityKind
  platform: Platform
  platformUserId: string
  displayName: string
  previousName?: string
  place?: Place | null
}

/** An entry whose world had no name yet. The place stays in main. */
interface UnnamedEntry {
  id: number
  platform: Platform
  at: number
  place: Place
}

export interface ActivityFeedOptions {
  /** Where entries are saved between runs. */
  saved: HistoryAccess
  /** Wall clock for the time shown on each entry. */
  now: () => number
  /** Read at each entry: whether the user has the activity list on. */
  isEnabled: () => boolean
  /** An entry was added or filled in. */
  onChanged: () => void
}

/** A world name arriving later than this no longer changes an old entry. */
const BACKFILL_WINDOW_MS = 10 * 60_000

/**
 * The in-app activity list. It records what friends did as `friendMoves.ts`
 * works it out, so "came online", "joined a world" and "went offline" mean
 * exactly what the alerts mean, only without their limit. It makes no requests.
 * An entry belongs to the account signed in when it happened, and only that
 * account's list shows it. `history.ts` decides what is saved and what is
 * forgotten, and says so.
 */
export class ActivityFeed {
  /** The entries that are not in the file: every one while nothing is being
   *  saved, and any the file could not take. Gone when VRX closes. */
  private readonly unsaved = new HistoryDatabase({ path: null })
  private nextId: number
  private unnamed: UnnamedEntry[] = []

  constructor(private readonly options: ActivityFeedOptions) {
    this.nextId = options.saved.database.maxActivityId() + 1
  }

  consume(event: BroadcastAdapterEvent, { moves }: FriendNews): void {
    if (this.options.isEnabled()) for (const move of moves) this.recordMove(move)
    this.nameWorlds(event)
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

  private add({ place = null, ...entry }: NewEntry): void {
    const { database, readKey, saveKey } = this.options.saved
    const { platform } = entry
    const accountKey = readKey(platform)
    if (accountKey === null) return
    const row = {
      previousName: null,
      ...entry,
      worldName: place?.worldName ?? null,
      id: this.nextId++,
      accountKey,
      at: this.options.now()
    }
    const isSaved = saveKey(platform) !== null && database.insertActivity(row)
    if (!isSaved) this.unsaved.insertActivity(row)
    if (place !== null && place.worldName === null) {
      this.unnamed.push({ id: row.id, platform, at: row.at, place })
    }
    this.options.onChanged()
  }

  private recordMove({ kinds, ...move }: FriendMove): void {
    // Coming online straight into a world is one entry, which names the world.
    if (kinds.includes('online')) this.add({ kind: 'online', ...move })
    else if (kinds.includes('offline')) this.add({ kind: 'offline', ...move })
    // With no place to name, the friend hides it, and then the move is private too.
    else if (move.place !== null) this.add({ kind: 'world', ...move })
  }

  /** Names the world of recent entries, once an event says what it is called. */
  private nameWorlds(event: BroadcastAdapterEvent): void {
    let nameOf: (place: Place) => string | null | undefined
    if (event.type === 'world-metadata') {
      nameOf = ({ worldId }) => (worldId === event.worldId ? event.worldName : null)
    } else if (event.type === 'presence-snapshot') {
      const names = new Map(
        event.entries.flatMap(({ instance }) =>
          instance === null ? [] : [[instance.instanceId, worldNameOf(instance)]]
        )
      )
      nameOf = ({ instanceId }) => names.get(instanceId)
    } else return
    const cutoff = this.options.now() - BACKFILL_WINDOW_MS
    this.unnamed = this.unnamed.filter((entry) => {
      if (entry.at < cutoff) return false
      const name = entry.platform === event.platform ? nameOf(entry.place) : null
      if (!name?.trim()) return true
      this.unsaved.setActivityWorldName(entry.id, name)
      this.options.saved.database.setActivityWorldName(entry.id, name)
      this.options.onChanged()
      return false
    })
  }
}
