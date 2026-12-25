/**
 * ChilloutVR's live connection (`wss://api.chilloutvr.net/1/users/ws`): which
 * friends are online and where, what arrives for the inbox, and the way out for
 * what the user does about one person. ChilloutVR says where friends are
 * nowhere else. It takes the same headers as any request, as it opens.
 *
 * A message is `{ ResponseType, Message, Data }`, in either casing
 * (`wireField.ts`). Types VRX does not use are logged and dropped: popups, HUD
 * and push notices (0, 1, 2), content settings (30), group invites (50).
 *
 * VRX sends nothing to keep the connection alive: the server pings about once a
 * minute and `ws` answers. CVRX is said to send a RequestType 0 for that; it can
 * be added once a live connection shows that it is needed.
 */
import { CVR_WS_URL } from '@shared/constants'
import type { InboxKind } from '@shared/inbox'
import { isRecord } from '@shared/isRecord'
import type { PersonAction } from '@shared/personActions'
import { cvrUserId } from '@shared/platformIds'
import type { AdapterEvent, InstanceInfo } from '@shared/types'
import {
  ReconnectingPipeline,
  type PipelineDeps,
  type PipelineSocket
} from '../ReconnectingPipeline'
import { parseCvrInboxFrame } from './parseInbox'
import { parseCvrPrivacy } from './parseCvrPrivacy'
import { wireField } from './wireField'

export interface CvrPipelineDeps extends PipelineDeps {
  /** The session's own request headers. */
  headers: Record<string, string>
  /** Opens a socket with upgrade headers. Injected so tests never touch the network. */
  socketFactory: (url: string, headers: Record<string, string>) => PipelineSocket
}

/** The messages VRX reads, as CVRX and chilloutvr_rs name them (2026-06-02). */
const RESPONSE = {
  ONLINE_FRIENDS: 10,
  FRIEND_LIST_UPDATED: 11,
  INVITES: 15,
  REQUEST_INVITES: 20,
  FRIEND_REQUESTS: 25
} as const

/** What VRX sends, each about one person (CVRX's `api_cvr_ws.js`; 🟡 not seen live yet). */
const REQUEST: Record<PersonAction, number> = {
  add: 5,
  accept: 6,
  decline: 7,
  unfriend: 8,
  block: 30,
  unblock: 31
}

/** How often in a row VRX reconnects because it could not read who is online. */
export const MAX_UNUSABLE_FULL_SET_RESYNCS = 2

type OnlineFriend = Extract<AdapterEvent, { type: 'presence-snapshot' }>['entries'][number]

export class CvrPipeline extends ReconnectingPipeline<Record<string, string>> {
  protected readonly platform = 'chilloutvr' as const

  /**
   * Everyone who is online. Only the first message of a connection names them
   * all; later ones hold the one friend who changed (live capture 2026-07-07).
   * They are put together here, so that an event always carries the whole list.
   */
  private readonly onlineSet = new Map<string, OnlineFriend>()

  /**
   * Who was online before the latest (re)connect, kept only until its full set
   * is in. A friend whose entry there is unreadable but for the id stays online
   * instead of being dropped (absent ⇒ offline).
   */
  private wasOnline: ReadonlySet<string> = new Set()
  /** True until a new connection's first message about who is online. */
  private awaitingFullSet = false
  /** Reconnects in a row because that message could not be read. */
  private unusableFullSetResyncs = 0

  constructor(private readonly wiring: CvrPipelineDeps) {
    super(wiring)
  }

  protected prepareConnection(): Promise<Record<string, string>> {
    // The new connection names everyone anew: whoever left meanwhile must go.
    if (this.onlineSet.size > 0) this.wasOnline = new Set(this.onlineSet.keys())
    this.onlineSet.clear()
    this.awaitingFullSet = true
    return Promise.resolve(this.wiring.headers)
  }

  protected openSocket(headers: Record<string, string>): PipelineSocket {
    // The headers carry the access key, so they must never reach a log line.
    return this.wiring.socketFactory(CVR_WS_URL, headers)
  }

  /**
   * Sends one action about one person. False when the socket isn't open: an
   * action is never queued or sent again; the user can press again.
   */
  send(action: PersonAction, userId: string): boolean {
    const sent = this.sendFrame({ RequestType: REQUEST[action], Data: { id: userId } })
    if (!sent) this.log('warn', 'cvr pipeline: send while disconnected dropped', { action })
    return sent
  }

  protected readFrame(frame: unknown): AdapterEvent | null {
    if (!isRecord(frame)) return null
    const type = wireField(frame, 'ResponseType')
    const data = wireField(frame, 'Data')
    switch (type) {
      case RESPONSE.ONLINE_FRIENDS:
        return this.onlineFriendsEvent(data)
      case RESPONSE.FRIEND_LIST_UPDATED:
        // It does not say what changed, so the list is read again.
        return { type: 'roster-changed', platform: 'chilloutvr' }
      case RESPONSE.INVITES:
        return this.inboxEvent('invite', data)
      case RESPONSE.REQUEST_INVITES:
        return this.inboxEvent('invite-request', data)
      case RESPONSE.FRIEND_REQUESTS:
        return this.inboxEvent('friend-request', data)
      default:
        this.log('debug', 'cvr pipeline: frame ignored', {
          responseType: typeof type === 'number' ? type : typeof type
        })
        return null
    }
  }

  /** Invites and requests. These messages never say that one is gone. */
  private inboxEvent(kind: InboxKind, payload: unknown): AdapterEvent | null {
    const { items: entries, complete } = parseCvrInboxFrame(kind, payload)
    if (!complete) this.log('debug', 'cvr pipeline: inbox records skipped', { kind })
    if (entries.length === 0) return null
    return { type: 'inbox', platform: 'chilloutvr', change: { op: 'add', entries } }
  }

  /**
   * Who is online, always as the whole list: whoever is not on it is offline. An
   * entry VRX cannot read is left out; an empty list is an answer, nobody is
   * online.
   *
   * A message without one usable entry says nothing. When it was the first one,
   * VRX does not know who is online, and ChilloutVR cannot be asked to say it
   * again: a new connection, a few times at most, does that.
   */
  private onlineFriendsEvent(payload: unknown): AdapterEvent | null {
    const isFullSet = this.awaitingFullSet
    this.awaitingFullSet = false
    const list: unknown[] | null = Array.isArray(payload) ? payload : null
    const skipped = list?.filter((entry) => !this.applyOnlineFriend(entry)).length ?? 0
    if (list === null || (skipped > 0 && skipped === list.length)) {
      const resync = isFullSet && this.unusableFullSetResyncs < MAX_UNUSABLE_FULL_SET_RESYNCS
      this.log('warn', 'cvr pipeline: ONLINE_FRIENDS frame had no usable entry', {
        entries: skipped,
        reconnecting: resync
      })
      if (resync) {
        this.unusableFullSetResyncs++
        this.requestReconnect()
      }
      return null
    }
    if (skipped > 0) {
      this.log('debug', 'cvr pipeline: skipped malformed ONLINE_FRIENDS entries', { skipped })
    }
    this.wasOnline = new Set()
    if (isFullSet) this.unusableFullSetResyncs = 0
    const entries = [...this.onlineSet.values()]
    return { type: 'presence-snapshot', platform: 'chilloutvr', entries }
  }

  /** Merges one entry into the online set; false when it says nothing usable. */
  private applyOnlineFriend(entry: unknown): boolean {
    if (!isRecord(entry)) return false
    // Read exactly as the friends list reads it: an id written another way
    // matches no friend, and everyone would show as offline.
    const platformUserId = cvrUserId(wireField(entry, 'Id'))
    if (platformUserId === null) return false
    const isOnline = wireField(entry, 'IsOnline')
    if (isOnline === false) {
      this.onlineSet.delete(platformUserId)
      return true
    }
    // Readable but for that: still in the list, so whoever was online stays
    // online. Their old room is not carried over. This frame did not confirm
    // it, and Join would launch one that may be gone.
    const readable = isOnline === true || isOnline === undefined
    if (!readable && !this.wasOnline.has(platformUserId)) return false
    this.onlineSet.set(platformUserId, {
      platformUserId,
      // ChilloutVR knows no "active", no status and no trust rank.
      presence: { state: 'in-game' },
      instance: readable ? instanceOf(wireField(entry, 'Instance')) : null
    })
    return true
  }
}

/**
 * The room in an ONLINE_FRIENDS entry. Anything unreadable makes it null (shown
 * as "Private") and never drops the friend, who would wrongly go offline.
 */
function instanceOf(value: unknown): InstanceInfo | null {
  if (!isRecord(value)) return null
  const id = wireField(value, 'Id')
  if (typeof id !== 'string' || id === '') return null
  const name = wireField(value, 'Name')
  const access = parseCvrPrivacy(wireField(value, 'Privacy'))
  return {
    // Only the room has an id here. It stands in for the world's until the
    // adapter has looked the room up, and with it the group and the pictures.
    worldId: id,
    instanceId: id,
    worldName: typeof name === 'string' ? name : null,
    thumbnailUrl: null,
    ...access,
    groupName: null,
    groupId: null,
    groupImageUrl: null,
    region: null,
    userCount: null
  }
}
