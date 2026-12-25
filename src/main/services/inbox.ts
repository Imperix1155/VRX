/**
 * The inbox: invites, invite requests and friend requests the two sockets
 * delivered while VRX was open.
 *
 * Memory-only, and nothing here talks to a platform: dismissing or clearing
 * hides a row in VRX and never answers, declines or marks anything on the
 * user's account. Answering a friend request is `FriendActionsService`'s job;
 * it looks the row up here and takes it out once the platform took the answer. Rows are bounded per platform, deduped by sender, and
 * cleared at every account boundary. Dismissed record IDs are remembered (also
 * bounded) so a socket replay after a reconnect stays hidden. Answered ones are
 * held back only for `INBOX_ANSWERED_HOLD_MS`: ChilloutVR names a request by
 * its sender, so a longer memory would hide that person's next request.
 *
 * Alerts read their switch at dispatch, default off, and are rate limited per
 * platform and per sender. Rows ChilloutVR sends just after its socket connects
 * show without an alert: they may be the list of what is still open from
 * before. Nothing logged here carries a name or world.
 */
import {
  MAX_INBOX_DISMISSED_PER_PLATFORM,
  MAX_INBOX_ITEMS_PER_PLATFORM,
  type InboxEntry,
  type InboxItem,
  type InboxKind,
  type InboxLocation,
  type InboxSnapshot
} from '@shared/inbox'
import type { AdapterEvent, Platform } from '@shared/types'

/** Alerts per platform in one window, and the window. */
export const INBOX_ALERT_LIMIT = 3
export const INBOX_ALERT_WINDOW_MS = 60_000
/** How long an answered request's record ID is held back: long enough for a
 *  socket to repeat its list, short enough that the person can ask again. */
export const INBOX_ANSWERED_HOLD_MS = 60_000
/** After ChilloutVR's socket connects, rows that arrive within this long show
 *  without an alert. Whether it lists still-open records on connect is
 *  unconfirmed (api-volatility.md); if it does, they are not news. */
export const INBOX_CONNECT_QUIET_MS = 10_000

export interface InboxServiceOptions {
  /** Wall clock (ms since epoch) for the time shown on each row. */
  now: () => number
  /** Monotonic clock for alert limits. */
  clock: () => number
  /** Rows changed; main tells the renderer to read again. */
  onChanged: () => void
  /** False when nothing was shown, so the alert does not count toward the limits. */
  notify: (item: InboxItem) => unknown
  isAlertEnabled: (kind: InboxKind) => boolean
}

interface StoredItem {
  item: InboxItem
  sourceId: string
  /** Invites only: where the invite leads. Never leaves main. */
  location: InboxLocation | null
}

interface PlatformInbox {
  /** Insertion order is arrival order, so the first key is the oldest row. */
  items: Map<string, StoredItem>
  /** Insertion-ordered set of dismissed item IDs, oldest first. */
  dismissed: Set<string>
  /** Answered item IDs and when (monotonic), oldest first; held back briefly. */
  answered: Map<string, number>
  recentAlerts: Array<{ at: number; key: string }>
  /** Monotonic time until which new rows show without an alert. */
  quietUntil: number
}

const itemIdOf = (entry: Pick<InboxEntry, 'kind' | 'sourceId'>): string =>
  `${entry.kind}:${entry.sourceId}`

function emptyInbox(): PlatformInbox {
  return {
    items: new Map(),
    dismissed: new Set(),
    answered: new Map(),
    recentAlerts: [],
    quietUntil: 0
  }
}

export class InboxService {
  private readonly platforms: Record<Platform, PlatformInbox> = {
    vrchat: emptyInbox(),
    chilloutvr: emptyInbox()
  }

  constructor(private readonly options: InboxServiceOptions) {}

  /** Adapter events in: inbox changes, plus a new friend settling their request. */
  consume(event: AdapterEvent): void {
    if (event.type === 'friend-added') {
      this.settleFriendRequest(event.platform, event.friend.platformUserId)
      return
    }
    if (event.type === 'connection') {
      // VRChat sends notifications only as they happen; only ChilloutVR's
      // frames may repeat what is still open as the socket connects.
      if (event.platform === 'chilloutvr' && event.health === 'live') {
        this.platforms.chilloutvr.quietUntil = this.options.clock() + INBOX_CONNECT_QUIET_MS
      }
      return
    }
    if (event.type !== 'inbox') return
    const { change, platform } = event
    switch (change.op) {
      case 'add':
        this.add(platform, change.entries)
        return
      case 'remove':
        this.removeSources(platform, change.sourceIds)
        return
      case 'clear':
        if (this.platforms[platform].items.size === 0) return
        this.platforms[platform].items.clear()
        this.options.onChanged()
        return
    }
  }

  snapshot(): InboxSnapshot {
    const items = [
      ...this.platforms.vrchat.items.values(),
      ...this.platforms.chilloutvr.items.values()
    ].map(({ item }) => ({ ...item }))
    items.sort((a, b) => b.receivedAt - a.receivedAt)
    return { items }
  }

  /** A roster read: anyone on it is a friend now, so their request is settled.
   *  This is how ChilloutVR requests clear, since its socket names no one. */
  settleRoster(platform: Platform, friends: ReadonlyArray<{ platformUserId: string }>): void {
    const inbox = this.platforms[platform]
    if (inbox.items.size === 0) return
    const friendIds = new Set(friends.map((friend) => friend.platformUserId))
    let changed = false
    for (const [id, stored] of inbox.items) {
      if (stored.item.kind === 'friend-request' && friendIds.has(stored.item.senderId)) {
        inbox.items.delete(id)
        changed = true
      }
    }
    if (changed) this.options.onChanged()
  }

  /** The platform record behind a friend request row, or null when there is none. */
  friendRequest(platform: Platform, id: string): { sourceId: string; senderId: string } | null {
    const stored = this.platforms[platform].items.get(id)
    if (!stored || stored.item.kind !== 'friend-request') return null
    return { sourceId: stored.sourceId, senderId: stored.item.senderId }
  }

  /** Where an invite row leads, or null when the row is gone, is not an
   *  invite, or named no instance. A copy: callers cannot change the row. */
  inviteTarget(
    platform: Platform,
    id: string
  ): { location: InboxLocation; senderId: string } | null {
    const stored = this.platforms[platform].items.get(id)
    if (!stored || stored.item.kind !== 'invite' || stored.location === null) return null
    return { location: { ...stored.location }, senderId: stored.item.senderId }
  }

  /** Hide one row in VRX. False when it is already gone. */
  dismiss(platform: Platform, id: string): boolean {
    const inbox = this.platforms[platform]
    if (!inbox.items.delete(id)) return false
    this.remember(inbox, id)
    this.options.onChanged()
    return true
  }

  /** The platform took an answer to this row: it leaves, and its ID is held
   *  back only for `INBOX_ANSWERED_HOLD_MS`, unlike a hidden row, so the same
   *  person can ask again. False when it is already gone. */
  answered(platform: Platform, id: string): boolean {
    const inbox = this.platforms[platform]
    if (!inbox.items.delete(id)) return false
    inbox.answered.delete(id)
    inbox.answered.set(id, this.options.clock())
    while (inbox.answered.size > MAX_INBOX_DISMISSED_PER_PLATFORM) {
      const oldest = inbox.answered.keys().next().value
      if (oldest === undefined) break
      inbox.answered.delete(oldest)
    }
    this.options.onChanged()
    return true
  }

  /** Hide every row for these platforms. */
  clear(platforms: readonly Platform[]): void {
    let changed = false
    for (const platform of new Set(platforms)) {
      const inbox = this.platforms[platform]
      for (const id of inbox.items.keys()) this.remember(inbox, id)
      if (inbox.items.size > 0) changed = true
      inbox.items.clear()
    }
    if (changed) this.options.onChanged()
  }

  /** Account boundary: nothing from the old account may stay. */
  resetPlatform(platform: Platform): void {
    const hadItems = this.platforms[platform].items.size > 0
    this.platforms[platform] = emptyInbox()
    if (hadItems) this.options.onChanged()
  }

  private add(platform: Platform, entries: readonly InboxEntry[]): void {
    const inbox = this.platforms[platform]
    const fresh: InboxItem[] = []
    let changed = false
    for (const entry of entries) {
      const id = itemIdOf(entry)
      if (inbox.dismissed.has(id) || this.justAnswered(inbox, id)) continue
      const location = entry.kind === 'invite' ? (entry.location ?? null) : null
      const existing = inbox.items.get(id)
      // The same record from someone else is not a replay: the platform reused
      // the ID, so the newer record replaces the row instead of mixing the two.
      if (existing && existing.item.senderId !== entry.senderId) inbox.items.delete(id)
      else if (existing) {
        // A replay of a known record: refresh names, keep its time and place.
        // A replay may add an instance or drop it, but never swaps one place
        // for another: the row keeps the place and world name it showed, so a
        // Join (and a confirmation already open) goes where the row said.
        const { item } = existing
        const moved =
          existing.location !== null &&
          location !== null &&
          (existing.location.worldId !== location.worldId ||
            existing.location.instanceId !== location.instanceId)
        if (!moved) existing.location = location
        const worldName = moved ? item.worldName : entry.worldName
        const canJoin = existing.location !== null
        if (
          item.senderName !== entry.senderName ||
          item.worldName !== worldName ||
          (item.canJoin === true) !== canJoin
        ) {
          const next: InboxItem = {
            ...item,
            senderName: entry.senderName,
            worldName
          }
          if (canJoin) next.canJoin = true
          else delete next.canJoin
          existing.item = next
          changed = true
        }
        continue
      }
      // One row per sender and kind: a newer invite replaces the older one,
      // which stays hidden if a replay brings it back.
      for (const [otherId, other] of inbox.items) {
        if (other.item.kind === entry.kind && other.item.senderId === entry.senderId) {
          inbox.items.delete(otherId)
          this.remember(inbox, otherId)
        }
      }
      const item: InboxItem = {
        id,
        platform,
        kind: entry.kind,
        senderId: entry.senderId,
        senderName: entry.senderName,
        worldName: entry.worldName,
        receivedAt: this.options.now(),
        ...(location !== null ? { canJoin: true } : {})
      }
      inbox.items.set(id, { item, sourceId: entry.sourceId, location })
      fresh.push(item)
      changed = true
      while (inbox.items.size > MAX_INBOX_ITEMS_PER_PLATFORM) {
        const oldest = inbox.items.keys().next().value
        if (oldest === undefined) break
        inbox.items.delete(oldest)
      }
    }
    if (changed) this.options.onChanged()
    if (this.options.clock() < inbox.quietUntil) return
    for (const item of fresh) {
      if (inbox.items.has(item.id)) this.alert(inbox, item)
    }
  }

  private removeSources(platform: Platform, sourceIds: readonly string[]): void {
    const inbox = this.platforms[platform]
    const targets = new Set(sourceIds)
    let changed = false
    for (const [id, stored] of inbox.items) {
      if (targets.has(stored.sourceId)) {
        inbox.items.delete(id)
        changed = true
      }
    }
    if (changed) this.options.onChanged()
  }

  private settleFriendRequest(platform: Platform, senderId: string): void {
    const inbox = this.platforms[platform]
    let changed = false
    for (const [id, stored] of inbox.items) {
      if (stored.item.kind === 'friend-request' && stored.item.senderId === senderId) {
        inbox.items.delete(id)
        changed = true
      }
    }
    if (changed) this.options.onChanged()
  }

  private remember(inbox: PlatformInbox, id: string): void {
    inbox.dismissed.delete(id)
    inbox.dismissed.add(id)
    while (inbox.dismissed.size > MAX_INBOX_DISMISSED_PER_PLATFORM) {
      const oldest = inbox.dismissed.values().next().value
      if (oldest === undefined) break
      inbox.dismissed.delete(oldest)
    }
  }

  /** Answered moments ago, so this is the socket repeating itself. */
  private justAnswered(inbox: PlatformInbox, id: string): boolean {
    const at = inbox.answered.get(id)
    if (at === undefined) return false
    if (this.options.clock() - at < INBOX_ANSWERED_HOLD_MS) return true
    inbox.answered.delete(id)
    return false
  }

  private alert(inbox: PlatformInbox, item: InboxItem): void {
    let enabled: boolean
    try {
      enabled = this.options.isAlertEnabled(item.kind)
    } catch {
      enabled = false
    }
    if (!enabled) return
    const now = this.options.clock()
    const cutoff = now - INBOX_ALERT_WINDOW_MS
    inbox.recentAlerts = inbox.recentAlerts.filter((entry) => entry.at > cutoff && entry.at <= now)
    const key = `${item.kind}:${item.senderId}`
    if (inbox.recentAlerts.length >= INBOX_ALERT_LIMIT) return
    if (inbox.recentAlerts.some((entry) => entry.key === key)) return
    try {
      if (this.options.notify({ ...item }) !== false) inbox.recentAlerts.push({ at: now, key })
    } catch {
      // A failing notifier never blocks the inbox; the notifier logs itself.
    }
  }
}
