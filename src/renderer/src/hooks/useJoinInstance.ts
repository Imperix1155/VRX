import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import type { ExploreRoom, ExploreWorld } from '@shared/explore'
import { hotInstanceKey } from '@shared/hotInstanceKey'
import type { InboxItem } from '@shared/inbox'
import type { InstanceActionResult } from '@shared/ipc'
import { isFriendJoinable, type JoinableFriend } from '@shared/joinability'
import type { Friend, JoinHandoff, JoinMode, JoinModePreference, Platform } from '@shared/types'
import { appStatusQueryKey, type ConnectionHealthByPlatform } from '../queries/appStatus'
import { friendsQueryKey } from '../queries/friends'
import { useSettingsStore } from '../stores/settings'

/** A Join through a friend, into the instance the user saw them in. */
export interface FriendJoin {
  source: 'friend'
  platform: Platform
  friend: JoinableFriend
  /** Pressed on a hot instance: it is for the instance, so another friend there will do. */
  fromHotInstance: boolean
  /** Main knows of a move that the friends list doesn't show yet; the list is being read. */
  waiting: boolean
}

/** A Join into a room of an Explore world. */
export interface ExploreJoin {
  source: 'explore'
  platform: Platform
  world: ExploreWorld
  room: ExploreRoom
}

/** A Join from an invite row. Where it leads stays in main. */
export interface InviteJoin {
  source: 'invite'
  platform: Platform
  id: string
  senderName: string
  worldName: string | null
}

type Join = FriendJoin | ExploreJoin | InviteJoin

/** The Join the dialog is open for. Each opening has its own `requestId`. */
export type PendingConfirm = Join & { requestId: number }

/** Why a Join did not go through, or how one reached a game that was already open. */
export type JoinFeedback =
  Exclude<InstanceActionResult, { ok: true }>['reason'] | 'unknown' | Exclude<JoinHandoff, 'launch'>

/** How long each line stays: a failure is a full sentence that says what to do next. */
const JOIN_NOTICE_MS = 8_000
export const JOIN_FAILURE_MS = 10_000
/** At most one friends read per platform this often for a Join main called stale. */
export const STALE_JOIN_REREAD_MIN_MS = 30_000

/** The line under a Join. */
export const JOIN_TEXT: Record<JoinFeedback, string> = {
  'in-game': 'friends.joinNotice.inGame',
  invite: 'friends.joinNotice.inviteSent',
  // The friend moved, changed privacy or left the list: checking the game
  // would be the wrong advice.
  'not-joinable': 'friends.joinFailure.notJoinable',
  'unknown-friend': 'friends.joinFailure.notJoinable',
  stale: 'friends.joinFailure.stale',
  cooldown: 'friends.joinFailure.cooldown',
  'rate-limited': 'friends.joinFailure.rateLimited',
  'target-changed': 'friends.joinFailure.targetChanged',
  'joining-disabled': 'friends.joinFailure.joiningDisabled',
  'invite-failed': 'friends.joinFailure.inviteFailed',
  // Nothing on this PC opened the game's link: the connection has nothing to
  // do with it, and another try won't help.
  'launch-failed': 'friends.joinFailure.launchFailed',
  'invalid-url': 'friends.joinFailed',
  unknown: 'friends.joinFailed'
}

/** The same under an invite's Join, which main turns down once the invite is gone. */
export const INVITE_JOIN_TEXT: Record<JoinFeedback, string> = {
  ...JOIN_TEXT,
  stale: 'inbox.join.gone',
  'not-joinable': 'inbox.join.gone',
  'unknown-friend': 'inbox.join.gone',
  'invalid-url': 'inbox.join.failed',
  'target-changed': 'inbox.join.failed'
}

/** The same under an Explore room's: a refresh shows what became of the room. */
export const ROOM_JOIN_TEXT: Record<JoinFeedback, string> = {
  ...JOIN_TEXT,
  stale: 'explore.joinFailed',
  'not-joinable': 'explore.joinFailed',
  'unknown-friend': 'explore.joinFailed',
  'target-changed': 'explore.joinFailed',
  'invalid-url': 'explore.joinFailed',
  unknown: 'explore.joinFailed'
}

/** One for the whole window: while a Join runs, every Join button waits for it. */
const useJoinStore = create<{
  joining: Platform | null
  pending: PendingConfirm | null
  /** How the last Join went, and the friend, room or invite it was for. */
  line: { platform: Platform; key: string; text: JoinFeedback } | null
}>(() => ({ joining: null, pending: null, line: null }))

/** Goes up with each Join and when one is called off: an answer to an older one changes nothing. */
let run = 0
let lineTimer: ReturnType<typeof setTimeout> | undefined

const friendKey = (friend: Pick<Friend, 'platform' | 'platformUserId'>): string =>
  `friend:${friend.platform}:${friend.platformUserId}`
const roomKey = (world: ExploreWorld, room: ExploreRoom): string =>
  `room:${world.platform}:${world.worldId}:${room.roomId}`
const inviteKey = ({ platform, id }: Pick<InboxItem, 'platform' | 'id'>): string =>
  `invite:${platform}:${id}`

function joinKey(join: Join): string {
  if (join.source === 'friend') return friendKey(join.friend)
  return join.source === 'explore' ? roomKey(join.world, join.room) : inviteKey(join)
}

function say(join: Join, text: JoinFeedback, ms = JOIN_FAILURE_MS): void {
  clearTimeout(lineTimer)
  useJoinStore.setState({ line: { platform: join.platform, key: joinKey(join), text } })
  lineTimer = setTimeout(() => useJoinStore.setState({ line: null }), ms)
}

/** Without a picker, only a ChilloutVR choice counts: VRChat's link has no launch mode. */
export function wireMode(platform: Platform, preference: JoinModePreference): JoinMode {
  return platform === 'chilloutvr' && preference === 'vr' ? 'vr' : 'desktop'
}

/** Whether a friend can be joined where `other`, of the same platform, was seen. */
export function isWith(friend: Friend, other: JoinableFriend): boolean {
  return (
    isFriendJoinable(friend) &&
    hotInstanceKey(friend.platform, friend.instance) ===
      hotInstanceKey(other.platform, other.instance)
  )
}

export function byName(a: Friend, b: Friend): number {
  return a.displayName.localeCompare(b.displayName)
}

/**
 * The friend a confirmation is about, as the list has them now. A Join from a
 * hot instance goes on through the next friend still there, by name; only once
 * nobody is left does the dialog follow the one it was pressed for.
 */
export function friendForPending(
  friends: readonly Friend[] = [],
  { friend, fromHotInstance }: Pick<FriendJoin, 'friend' | 'fromHotInstance'>
): Friend | undefined {
  const own = friends.find(({ platformUserId }) => platformUserId === friend.platformUserId)
  if (!fromHotInstance || (own !== undefined && isWith(own, friend))) return own
  return friends.filter((other) => isWith(other, friend)).sort(byName)[0] ?? own
}

/** One read of the friends list; one that is already running will do. */
function readFriends(client: QueryClient, platform: Platform): Promise<void> {
  return client.refetchQueries({ queryKey: friendsQueryKey(platform) }, { cancelRefetch: false })
}

const staleReads = new Map<Platform, number>()

/**
 * Main calls a Join stale until the friends read that follows a reconnect. If
 * the connection is live, this is that read. While it is down no read could
 * settle it.
 */
function readFriendsAfterStale(client: QueryClient, platform: Platform): void {
  const health = client.getQueryData<ConnectionHealthByPlatform>(appStatusQueryKey)
  const now = performance.now()
  const last = staleReads.get(platform) ?? -Infinity
  if (health?.[platform] !== 'live' || now - last < STALE_JOIN_REREAD_MIN_MS) return
  staleReads.set(platform, now)
  void readFriends(client, platform)
}

async function send(join: Join, mode: JoinMode): Promise<InstanceActionResult> {
  const { platform } = join
  if (join.source === 'invite') return window.vrx.joinInvite({ platform, id: join.id, mode })
  if (join.source === 'explore') {
    const { action } = join.room
    if (action.state !== 'available') return { ok: false, reason: 'not-joinable' }
    return window.vrx.joinExploreRoom({ platform, selectionRef: action.selectionRef, mode })
  }
  const { worldId, instanceId } = join.friend.instance
  return window.vrx.joinInstance({
    platform,
    friendId: join.friend.platformUserId,
    mode,
    expectedTarget: { worldId, instanceId }
  })
}

/** Sends one Join, never by itself again, and says how it went. True once the game has it. */
async function attempt(client: QueryClient, join: Join, mode: JoinMode): Promise<boolean> {
  const mine = ++run
  useJoinStore.setState({ joining: join.platform, line: null })
  const answer = await send(join, mode).catch(() => ({ ok: false, reason: 'unknown' }) as const)
  if (mine !== run) return false
  const { pending } = useJoinStore.getState()
  if (!answer.ok && join.source === 'friend') {
    const { platform, friend } = join
    if (answer.reason === 'stale') readFriendsAfterStale(client, platform)
    if (answer.reason === 'target-changed') {
      // Main is ahead of a list that still has the friend where they were.
      // Without a read, the next Join would ask for the same old place.
      const friends = client.getQueryData<Friend[]>(friendsQueryKey(platform)) ?? []
      const waiting = friends.some(
        (listed) => listed.platformUserId === friend.platformUserId && isWith(listed, friend)
      )
      const read = waiting ? readFriends(client, platform) : null
      if (pending?.source === 'friend') {
        // The dialog stays open to show where they went.
        useJoinStore.setState({ joining: null, pending: { ...pending, waiting } })
        await read
        if (mine === run) useJoinStore.setState({ pending: { ...pending, waiting: false } })
        return false
      }
    }
  }
  useJoinStore.setState({ joining: null, pending: null })
  if (!answer.ok) say(join, answer.reason)
  else if (answer.handoff === 'in-game' || answer.handoff === 'invite')
    say(join, answer.handoff, JOIN_NOTICE_MS)
  return answer.ok
}

/** The one gate of every Join button: opens the dialog, or joins at once where asking is off. */
async function start(client: QueryClient, join: Join): Promise<void> {
  const { joining, pending } = useJoinStore.getState()
  if (joining !== null || pending !== null) return
  const { allowJoinInstances, confirmJoin, joinMode } = useSettingsStore.getState().settings
  if (!allowJoinInstances) say(join, 'joining-disabled')
  else if (confirmJoin)
    useJoinStore.setState({ pending: { ...join, requestId: ++run }, line: null })
  else await attempt(client, join, wireMode(join.platform, joinMode))
}

/** Sends the Join the dialog shows. A second press while it runs does nothing. */
async function confirm(client: QueryClient, join: Join, mode: JoinMode): Promise<boolean> {
  const { joining, pending } = useJoinStore.getState()
  return joining === null && pending !== null && attempt(client, join, mode)
}

/** The user has seen where the friend went, and would join them there. */
export function reviewMove(friend: JoinableFriend): void {
  const { pending } = useJoinStore.getState()
  if (pending?.source === 'friend') useJoinStore.setState({ pending: { ...pending, friend } })
}

/** Closes the dialog. Once Join was pressed, the Join decides when it closes. */
export function cancelPending(): void {
  if (useJoinStore.getState().joining !== null) return
  run += 1
  useJoinStore.setState({ pending: null })
}

/** Forgets every Join of an account that is gone (of both platforms without one). */
export function invalidatePending(platform?: Platform): void {
  const { joining, pending, line } = useJoinStore.getState()
  if (platform && ![joining, pending?.platform, line?.platform].includes(platform)) return
  run += 1
  useJoinStore.setState({ joining: null, pending: null, line: null })
}

/**
 * Joining, for every page: friends, hot instances, Explore rooms and invites.
 * The window names only who or what to join, and main decides where that leads.
 */
export function useJoinInstance(): {
  isJoining: boolean
  pendingConfirm: PendingConfirm | null
  join: (friend: JoinableFriend, options?: { fromHotInstance?: boolean }) => Promise<void>
  joinExplore: (world: ExploreWorld, room: ExploreRoom) => Promise<void>
  joinInvite: (
    item: Pick<InboxItem, 'platform' | 'id' | 'worldName'>,
    senderName: string
  ) => Promise<void>
  /** The dialog's Join. True once the game has it. */
  confirmPending: (join: PendingConfirm, mode: JoinMode) => Promise<boolean>
  /** What the last Join through any of these friends said. */
  joinFailureFor: (...friends: Pick<Friend, 'platform' | 'platformUserId'>[]) => JoinFeedback | null
  joinExploreFailureFor: (world: ExploreWorld, room: ExploreRoom) => JoinFeedback | null
  joinInviteFailureFor: (item: Pick<InboxItem, 'platform' | 'id'>) => JoinFeedback | null
} {
  const client = useQueryClient()
  const { joining, pending, line } = useJoinStore()
  const lineOf = (...keys: string[]): JoinFeedback | null =>
    line !== null && keys.includes(line.key) ? line.text : null
  return {
    isJoining: joining !== null,
    pendingConfirm: pending,
    join: (friend, { fromHotInstance = false } = {}) => {
      const { platform } = friend
      return start(client, { source: 'friend', platform, friend, fromHotInstance, waiting: false })
    },
    joinExplore: (world, room) =>
      start(client, { source: 'explore', platform: world.platform, world, room }),
    joinInvite: ({ platform, id, worldName }, senderName) =>
      start(client, { source: 'invite', platform, id, worldName, senderName }),
    confirmPending: (join, mode) => confirm(client, join, mode),
    joinFailureFor: (...friends) => lineOf(...friends.map(friendKey)),
    joinExploreFailureFor: (world, room) => lineOf(roomKey(world, room)),
    joinInviteFailureFor: (item) => lineOf(inviteKey(item))
  }
}
