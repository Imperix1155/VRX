/**
 * The inbox: invites, invite requests and friend requests the two sockets
 * delivered while VRX was open.
 *
 * Memory-only, and nothing here talks to a platform: dismissing or clearing
 * hides a row in VRX and never answers, declines or marks anything on the
 * user's account. Answering a friend request is `PersonActionsService`'s job;
 * it looks the row up here and takes it out once the platform took the answer. Rows
 * are bounded per platform, deduped by sender, and cleared at every account
 * boundary. Dismissed record IDs are remembered (also bounded) so a socket replay
 * after a reconnect stays hidden. Answered ones are held back only for
 * `INBOX_ANSWERED_HOLD_MS`: ChilloutVR names a request by its sender, so a longer
 * memory would hide that person's next request.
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
  /** Shows an alert, unless something holds it back. Whether it was shown. */
  notify: (item: InboxItem) => boolean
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
  /** Records a replay must not bring back, and until when (monotonic), oldest first. */
  heldBack: Map<string, number>
  recentAlerts: Array<{ at: number; key: string }>
  /** Monotonic time until which new rows show without an alert. */
  quietUntil: number
}

const itemIdOf = (entry: Pick<InboxEntry, 'kind' | 'sourceId'>): string =>
  `${entry.kind}:${entry.sourceId}`

function emptyInbox(): PlatformInbox {
  return {
    items: new Map(),
    heldBack: new Map(),
    recentAlerts: [],
    quietUntil: 0
  }
}

/** Drops the oldest entries over `max`. */
function trim(entries: Map<string, unknown>, max: number): void {
  for (const id of entries.keys()) {
    if (entries.size <= max) return
    entries.delete(id)
  }
}

function holdBack(inbox: PlatformInbox, id: string, until: number): void {
  inbox.heldBack.delete(id)
  inbox.heldBack.set(id, until)
  trim(inbox.heldBack, MAX_INBOX_DISMISSED_PER_PLATFORM)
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
      this.settleRoster(event.platform, [event.friend])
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
        this.drop(platform, ({ sourceId }) => change.sourceIds.includes(sourceId))
        return
      case 'clear':
        this.drop(platform, () => true)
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
    const friendIds = new Set(friends.map((friend) => friend.platformUserId))
    this.drop(
      platform,
      ({ item }) => item.kind === 'friend-request' && friendIds.has(item.senderId)
    )
  }

  /** The platform's record of the friend request someone sent, or null when none waits. */
  friendRequest(platform: Platform, senderId: string): string | null {
    return this.requestOf(platform, senderId)?.sourceId ?? null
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
    return this.hide(platform, id, Infinity)
  }

  /** The platform took an answer to someone's friend request: its row leaves,
   *  and its ID is held back only for `INBOX_ANSWERED_HOLD_MS`, unlike a hidden
   *  row, so the same person can ask again. */
  answered(platform: Platform, senderId: string): void {
    const request = this.requestOf(platform, senderId)
    if (request === undefined) return
    this.hide(platform, request.item.id, this.options.clock() + INBOX_ANSWERED_HOLD_MS)
  }

  /** Hide every row for these platforms. */
  clear(platforms: readonly Platform[]): void {
    let changed = false
    for (const platform of new Set(platforms)) {
      const inbox = this.platforms[platform]
      for (const id of inbox.items.keys()) holdBack(inbox, id, Infinity)
      if (inbox.items.size > 0) changed = true
      inbox.items.clear()
    }
    if (changed) this.options.onChanged()
  }

  /** Account boundary: nothing from the old account may stay. */
  clearPlatform(platform: Platform): void {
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
      if ((inbox.heldBack.get(id) ?? 0) > this.options.clock()) continue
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
          holdBack(inbox, otherId, Infinity)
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
      trim(inbox.items, MAX_INBOX_ITEMS_PER_PLATFORM)
    }
    if (changed) this.options.onChanged()
    if (this.options.clock() < inbox.quietUntil) return
    for (const item of fresh) {
      if (inbox.items.has(item.id)) this.alert(inbox, item)
    }
  }

  /** Someone has at most one request waiting: a newer one takes its place. */
  private requestOf(platform: Platform, senderId: string): StoredItem | undefined {
    return [...this.platforms[platform].items.values()].find(
      ({ item }) => item.kind === 'friend-request' && item.senderId === senderId
    )
  }

  private hide(platform: Platform, id: string, until: number): boolean {
    const inbox = this.platforms[platform]
    if (!inbox.items.delete(id)) return false
    holdBack(inbox, id, until)
    this.options.onChanged()
    return true
  }

  /** Takes out the rows the platform settled. A replay may bring one back. */
  private drop(platform: Platform, isSettled: (stored: StoredItem) => boolean): void {
    const { items } = this.platforms[platform]
    const before = items.size
    for (const [id, stored] of items) if (isSettled(stored)) items.delete(id)
    if (items.size !== before) this.options.onChanged()
  }

  private alert(inbox: PlatformInbox, item: InboxItem): void {
    const now = this.options.clock()
    const cutoff = now - INBOX_ALERT_WINDOW_MS
    inbox.recentAlerts = inbox.recentAlerts.filter((entry) => entry.at > cutoff && entry.at <= now)
    const key = `${item.kind}:${item.senderId}`
    if (inbox.recentAlerts.length >= INBOX_ALERT_LIMIT) return
    if (inbox.recentAlerts.some((entry) => entry.key === key)) return
    try {
      // One that was not shown takes nothing from the limits.
      if (this.options.notify({ ...item })) inbox.recentAlerts.push({ at: now, key })
    } catch {
      // A failing notifier never blocks the inbox; the notifier logs itself.
    }
  }
}
