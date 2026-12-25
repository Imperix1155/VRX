/**
 * VRChat's live connection, the Pipeline (`wss://pipeline.vrchat.cloud`): where
 * friends are, and what arrives for the inbox. VRX only listens on it.
 *
 * A message is `{ type, content }`, with `content` usually JSON text inside the
 * JSON. The type of a friend event says where the friend is. Whatever VRX does
 * not use or cannot read is logged by its type and dropped.
 */
import { VRC_PIPELINE_URL } from '@shared/constants'
import type { OwnStatus } from '@shared/ownProfile'
import type { AdapterEvent, PresenceState, VrcFriend } from '@shared/types'
import {
  ReconnectingPipeline,
  type PipelineDeps,
  type PipelineSocket
} from '../ReconnectingPipeline'
import { record, text, type Fields } from '../replyFields'
import { parseVrcFriend, vrcStatus } from './parseFriend'
import { parseLocation } from './parseLocation'
import { notificationIdOf, parseVrcNotification } from './parseNotification'

export interface VrcPipelineDeps extends PipelineDeps {
  /** The token for the next attempt. */
  tokenProvider: () => Promise<string>
  /** The status the user has now, whenever VRChat says it. */
  onOwnStatus: (status: OwnStatus) => void
  socketFactory: (url: string) => PipelineSocket
}

/**
 * How long a `friend-delete` keeps out presence for that person. VRChat can
 * deliver a location or online event a moment after the delete; without this
 * it would put the person back on the list until the list is read again.
 */
export const VRC_REMOVED_FRIEND_GRACE_MS = 2 * 60_000

/** Some notification events carry a bare id, or nothing, instead of JSON. */
function decoded(content: unknown): unknown {
  if (typeof content !== 'string') return content
  try {
    return JSON.parse(content)
  } catch {
    return content
  }
}

/** The friend a live event is about, or null when it does not say. */
function friendIn(event: Fields | null, state: PresenceState): VrcFriend | null {
  const friend = parseVrcFriend(event?.user, () => state)
  // `friend-active` spells it `userid`.
  const userId = event?.userId ?? event?.userid ?? friend?.platformUserId
  // The event names one person; a user object for someone else is not theirs.
  if (!event || !friend || userId !== friend.platformUserId) return null
  // On the website or offline they are in no world, whatever their record says.
  if (state !== 'in-game') return { ...friend, instance: null }
  // The event's own location is newer than the record's. On the way to another
  // world it names none, which shows as Private until the next event.
  return event.location === undefined
    ? friend
    : { ...friend, instance: parseLocation(event.location) }
}

/** Requests are often accepted in the game, so a new friend's own state counts. */
function stateOfNewFriend(event: Fields | null): PresenceState {
  const state = record(event?.user)?.state
  return state === 'online' ? 'in-game' : state === 'offline' ? 'offline' : 'active'
}

export class VrcPipeline extends ReconnectingPipeline<string> {
  protected readonly platform = 'vrchat' as const
  /** People a `friend-delete` just removed, with when; a `friend-add` clears one. */
  private readonly removedAt = new Map<string, number>()

  constructor(private readonly wiring: VrcPipelineDeps) {
    super(wiring)
  }

  protected prepareConnection(): Promise<string> {
    return this.wiring.tokenProvider()
  }

  protected openSocket(token: string): PipelineSocket {
    // The address carries the token, so it must never reach a log line.
    return this.wiring.socketFactory(`${VRC_PIPELINE_URL}?authToken=${encodeURIComponent(token)}`)
  }

  protected readFrame(frame: unknown): AdapterEvent | null {
    const message = record(frame)
    const type = text(message?.type)
    const event = type === null ? null : this.eventFrom(type, decoded(message?.content))
    if (event === null) this.log('debug', 'pipeline: message not used', { type })
    return event
  }

  private eventFrom(type: string, content: unknown): AdapterEvent | null {
    const { platform } = this
    const raw = record(content)
    switch (type) {
      case 'friend-online':
      case 'friend-location':
      case 'friend-active': {
        const friend = friendIn(raw, type === 'friend-active' ? 'active' : 'in-game')
        if (!friend || this.wasJustRemoved(friend.platformUserId)) return null
        return { type: 'friend-presence', platform, friend }
      }
      case 'friend-offline': {
        const platformUserId = text(raw?.userId)
        return platformUserId === null ? null : { type: 'friend-offline', platform, platformUserId }
      }
      case 'friend-add': {
        const friend = friendIn(raw, stateOfNewFriend(raw))
        if (!friend) return null
        this.removedAt.delete(friend.platformUserId)
        return { type: 'friend-added', platform, friend }
      }
      case 'friend-delete': {
        const platformUserId = text(raw?.userId)
        if (platformUserId === null) return null
        this.noteRemoved(platformUserId)
        return { type: 'friend-removed', platform, platformUserId }
      }
      case 'friend-update': {
        // Only the profile changed. The event says nothing about where they
        // are, and whoever hears it keeps what it knows.
        const friend = friendIn(raw, 'offline')
        return friend && { type: 'friend-updated', platform, friend }
      }
      case 'notification': {
        const entry = parseVrcNotification(content)
        return entry && { type: 'inbox', platform, change: { op: 'add', entries: [entry] } }
      }
      case 'hide-notification':
      case 'response-notification': {
        // Answered or hidden elsewhere, in the game or on the website.
        const id = notificationIdOf(content)
        if (id === null) return null
        return { type: 'inbox', platform, change: { op: 'remove', sourceIds: [id] } }
      }
      case 'clear-notification':
        return { type: 'inbox', platform, change: { op: 'clear' } }
      case 'user-update': {
        const status = vrcStatus(record(raw?.user)?.status)
        if (status !== null) this.wiring.onOwnStatus(status)
        return null
      }
      default:
        return null
    }
  }

  private noteRemoved(userId: string): void {
    for (const id of this.removedAt.keys()) {
      if (!this.wasJustRemoved(id)) this.removedAt.delete(id)
    }
    this.removedAt.set(userId, this.now())
  }

  private wasJustRemoved(userId: string): boolean {
    const at = this.removedAt.get(userId)
    return at !== undefined && this.now() - at < VRC_REMOVED_FRIEND_GRACE_MS
  }
}
