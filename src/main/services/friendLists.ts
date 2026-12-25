/**
 * Each platform's friends list as VRX knows it now: the one place where a list
 * that was read and the live events meet. The windows show copies of it, and
 * whatever in main asks who is a friend, or where one is, asks here.
 *
 * Reading a list takes a while (VRChat's comes a page a second), and friends
 * move meanwhile. So what the live events said since the read began is said
 * again on top of it.
 */
import { applyFriendEvent, withFriendsRead } from '@shared/friendsList'
import type { BroadcastAdapterEvent, FriendsAnswer } from '@shared/ipc'
import type { Friend, Platform } from '@shared/types'
import log from '../logger'
import { RateLimitError } from './adapters/errors'
import type { IPlatformAdapter, RosterCompleteness } from './adapters/IPlatformAdapter'

/** One read of a list, shared by everyone who asks while its answer will do. */
class Reading {
  /** `outdated`: the list changed after this read had begun, so it may miss that. */
  state: 'waiting' | 'begun' | 'outdated' = 'waiting'
  readonly answer: Promise<FriendsAnswer>

  constructor(run: (reading: Reading) => Promise<FriendsAnswer>) {
    this.answer = run(this)
  }
}

interface FriendList {
  friends: Friend[]
  /** The most that was read since this account signed in; null before the first list. */
  read: RosterCompleteness | null
  /** The newest read, while it runs or waits for the one before it. */
  reading: Reading | null
  /** What the live events said since the read that is running began. */
  since: BroadcastAdapterEvent[]
  isLive: boolean
  /** VRChat: friends whose place was read or told since the connection opened. */
  placed: Set<string>
  /** ChilloutVR: who is online, as this connection last said. Its list does not. */
  online: Extract<BroadcastAdapterEvent, { type: 'presence-snapshot' }> | null
}

const nothingYet = (): FriendList => ({
  friends: [],
  read: null,
  reading: null,
  since: [],
  isLive: false,
  placed: new Set(),
  online: null
})

/** Whether the open connection vouches for where a friend is. */
const isSure = (list: FriendList, { platform, platformUserId }: Friend): boolean =>
  platform === 'chilloutvr' ? list.online !== null : list.placed.has(platformUserId)

/** The friends VRX was sure about just before an event, and just after it. */
export interface FriendsChange {
  before: Friend[]
  after: Friend[]
}

export type FriendPlace =
  { ok: true; friend: Friend } | { ok: false; reason: 'unknown-friend' | 'stale' }

export class FriendLists {
  private readonly lists: Record<Platform, FriendList> = {
    vrchat: nothingYet(),
    chilloutvr: nothingYet()
  }
  private events = 0

  /** `onRead` hears of each list that was read, with the live events on it. */
  constructor(
    private readonly adapters: ReadonlyMap<Platform, Pick<IPlatformAdapter, 'getFriends'>>,
    private readonly onRead: (
      platform: Platform,
      friends: Friend[],
      completeness: RosterCompleteness
    ) => void
  ) {}

  /** The number of the newest live event. */
  get revision(): number {
    return this.events
  }

  consume(event: BroadcastAdapterEvent): FriendsChange {
    const list = this.lists[event.platform]
    const sure = (): Friend[] => list.friends.filter((friend) => isSure(list, friend))
    const before = sure()
    this.events += 1
    list.friends = applyFriendEvent(list.friends, event)
    if (event.type === 'presence-snapshot') list.online = event
    else if (list.reading !== null) list.since.push(event)
    switch (event.type) {
      case 'friend-added':
      case 'friend-presence':
        list.placed.add(event.friend.platformUserId)
        break
      case 'friend-offline':
        list.placed.add(event.platformUserId)
        break
      case 'connection':
        // Nobody says where friends went while there was no connection.
        list.isLive = event.health === 'live'
        list.placed.clear()
        list.online = null
        if (list.isLive) this.outdate(list)
        break
      case 'roster-changed':
        this.outdate(list)
    }
    return { before, after: sure() }
  }

  /**
   * The friends list, read now. Whoever asks while a read is running gets its
   * answer, or the next one's once something changed that this one may miss:
   * one read runs at a time, and at most one waits.
   */
  read(platform: Platform): Promise<FriendsAnswer> {
    const list = this.lists[platform]
    const { reading } = list
    if (reading !== null && reading.state !== 'outdated') return reading.answer
    list.reading = new Reading((next) => this.run(platform, list, next, reading))
    return list.reading.answer
  }

  /** Everyone on the list, or null before one was read. */
  friends(platform: Platform): readonly Friend[] | null {
    const { friends, read } = this.lists[platform]
    return read === null ? null : friends
  }

  isFriend(platform: Platform, friendId: string): boolean {
    return this.find(platform, friendId) !== undefined
  }

  nameOf(platform: Platform, friendId: string): string | null {
    return this.find(platform, friendId)?.displayName ?? null
  }

  /** Where a friend is, if VRX is sure. */
  locate(platform: Platform, friendId: string): FriendPlace {
    const list = this.lists[platform]
    const friend = this.find(platform, friendId)
    if (friend !== undefined && isSure(list, friend)) return { ok: true, friend }
    const isStranger = friend === undefined && list.read === 'complete'
    return { ok: false, reason: isStranger ? 'unknown-friend' : 'stale' }
  }

  /** The session or the account is gone, and a read that still runs with it. */
  clearPlatform(platform: Platform): void {
    this.lists[platform] = nothingYet()
  }

  private find(platform: Platform, friendId: string): Friend | undefined {
    return this.lists[platform].friends.find((friend) => friend.platformUserId === friendId)
  }

  /** A read that has asked nothing yet will hear of the change itself. */
  private outdate({ reading }: FriendList): void {
    if (reading?.state === 'begun') reading.state = 'outdated'
  }

  private async run(
    platform: Platform,
    list: FriendList,
    reading: Reading,
    before: Reading | null
  ): Promise<FriendsAnswer> {
    // One at a time: the read before this one first, however it ends.
    const wasRead = await before?.answer.then(
      () => true,
      () => false
    )
    try {
      this.assertCurrent(platform, list)
      await this.readInto(platform, list, reading)
    } catch (error) {
      // Asked to slow down before it could be read again: what came a moment ago will do.
      if (!wasRead || !(error instanceof RateLimitError)) throw error
      this.assertCurrent(platform, list)
    } finally {
      list.since = []
      if (list.reading === reading) list.reading = null
    }
    return { friends: list.friends, revision: this.events, isWhole: list.read === 'complete' }
  }

  private async readInto(platform: Platform, list: FriendList, reading: Reading): Promise<void> {
    const adapter = this.adapters.get(platform)
    if (adapter === undefined) throw new Error(`No adapter registered for platform: ${platform}`)
    const { friends, completeness } = await adapter.getFriends(() => {
      if (reading.state !== 'waiting') return
      reading.state = 'begun'
      list.since = []
    })
    this.assertCurrent(platform, list)
    const isWhole = completeness === 'complete'
    const events = list.online === null ? list.since : [list.online, ...list.since]
    list.friends = events.reduce(applyFriendEvent, withFriendsRead(list.friends, friends, isWhole))
    // VRChat's list says where friends are, for as long as the connection it began under.
    if (list.isLive && reading.state !== 'outdated') {
      for (const { platformUserId } of friends) list.placed.add(platformUserId)
    }
    if (isWhole || list.read === null) list.read = completeness
    try {
      this.onRead(platform, list.friends, completeness)
    } catch (error) {
      // The list was read, whatever became of it elsewhere.
      const message = error instanceof Error ? error.message : String(error)
      log.warn('a friends list was read but not taken in everywhere', { platform, message })
    }
  }

  private assertCurrent(platform: Platform, list: FriendList): void {
    if (this.lists[platform] !== list) throw new Error('Session ended')
  }
}
