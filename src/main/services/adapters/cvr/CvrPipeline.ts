/**
 * ChilloutVR WebSocket client (VRX-147).
 *
 * CVR's WS (`wss://api.chilloutvr.net/1/users/ws`) is the real-time source for
 * friend presence/instance + invites — used instead of per-friend polling.
 * Lifecycle (reconnect, backoff, sending only while open) lives in
 * `ReconnectingPipeline`; this class owns the CVR wire specifics:
 *
 * - Auth = the SAME `Username`/`AccessKey` (+ `Platform`, `User-Agent`) headers
 *   as REST, sent on the UPGRADE HANDSHAKE (not a query token) — the injected
 *   `headersProvider` yields them per attempt, null with no session.
 * - Clean JSON — NOT double-encoded (unlike VRChat's Pipeline). Parse once.
 * - Envelope: `{ ResponseType: <int>, Message, Data }`, in either casing
 *   (`wireField.ts`).
 * - `10` ONLINE_FRIENDS is the online set as `{id, isOnline, instance}` — no
 *   profiles — mapped to the `presence-snapshot` AdapterEvent
 *   (absent-from-snapshot ⇒ offline; the consumer patches its cached roster).
 *   CVR has NO status/trust (§5) — the entries never fabricate them.
 * - `11` FRIEND_LIST_UPDATED → `roster-changed` (trigger-only; consumer
 *   refetches the roster over REST).
 * - Invites, invite requests and friend requests (15/20/25) feed the
 *   inbox (`parseInbox.ts`). Every other type is logged and ignored: popups,
 *   HUD and push notices (0/1/2), content settings (30), group invites (50).
 * - BIDIRECTIONAL: `send` takes the `{ RequestType, Data }` actions, called
 *   only by `CvrAdapter` for an action the user pressed. 🟡 The Data payload
 *   shapes follow CVRX's `{ id }` — confirm on first live use.
 *
 * NOTE: no application-level keepalive is sent. The server pings (~60s) and
 * `ws` auto-responds with pongs at the protocol level; the RequestType-0
 * "SelfOnline" keepalive CVRX reportedly sends is deliberately omitted until
 * observed necessary on a live session.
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
  /**
   * Auth headers for the NEXT connection attempt (Username/AccessKey/
   * User-Agent/Platform — same as REST, on the upgrade handshake), or null
   * when there is no session (the pipeline waits and retries).
   */
  headersProvider: () => Promise<Record<string, string> | null>
  /** Opens a socket with upgrade headers. Injected so tests never touch the network. */
  socketFactory: (url: string, headers: Record<string, string>) => PipelineSocket
}

/** Incoming ResponseTypes VRX reads (verified vs CVRX / chilloutvr_rs, 2026-06-02). */
const RESPONSE = {
  ONLINE_FRIENDS: 10,
  FRIEND_LIST_UPDATED: 11,
  INVITES: 15,
  REQUEST_INVITES: 20,
  FRIEND_REQUESTS: 25
} as const

/** Outgoing RequestTypes (CVRX `api_cvr_ws.js`), each naming one person. */
const REQUEST: Record<PersonAction, number> = {
  add: 5,
  accept: 6,
  decline: 7,
  unfriend: 8,
  block: 30,
  unblock: 31
}

/** Reconnects requested for unreadable full sets before VRX settles for no baseline. */
export const MAX_UNUSABLE_FULL_SET_RESYNCS = 2

type OnlineFriend = Extract<AdapterEvent, { type: 'presence-snapshot' }>['entries'][number]

export class CvrPipeline extends ReconnectingPipeline<Record<string, string>> {
  protected readonly platform = 'chilloutvr' as const

  private readonly headersProvider: () => Promise<Record<string, string> | null>
  private readonly socketFactory: (url: string, headers: Record<string, string>) => PipelineSocket

  /**
   * Merged current-online set. ONLINE_FRIENDS is a FULL set only on connect —
   * afterwards CVR sends 1-entry DELTAS (live capture 2026-07-07: an 11-entry
   * connect push, then `total: 1` updates). Treating a delta as a full snapshot
   * flipped everyone else offline (absent ⇒ offline). So deltas merge here
   * (IsOnline:false evicts) and every emit is the full merged set — the
   * renderer's snapshot contract stays exactly as before.
   */
  private readonly onlineSet = new Map<string, OnlineFriend>()

  /**
   * Who was online before the latest (re)connect, kept only until its full set
   * is in. A friend whose entry there is unreadable but for the id stays online
   * instead of being dropped (absent ⇒ offline).
   */
  private wasOnline: ReadonlySet<string> = new Set()
  /** True from (re)connect until the connection's first ONLINE_FRIENDS frame. */
  private awaitingFullSet = false
  /** Consecutive reconnects asked for because a full set was unusable. */
  private unusableFullSetResyncs = 0

  constructor(deps: CvrPipelineDeps) {
    super(deps)
    this.headersProvider = deps.headersProvider
    this.socketFactory = deps.socketFactory
  }

  protected prepareConnection(): Promise<Record<string, string> | null> {
    // Fresh (re)connect ⇒ CVR will push a fresh FULL set; drop the stale merge
    // so friends who went offline while we were disconnected don't linger.
    if (this.onlineSet.size > 0) this.wasOnline = new Set(this.onlineSet.keys())
    this.onlineSet.clear()
    this.awaitingFullSet = true
    return this.headersProvider()
  }

  protected openSocket(headers: Record<string, string>): PipelineSocket {
    // Credentials ride in the upgrade headers — never logged.
    return this.socketFactory(CVR_WS_URL, headers)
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
        // Roster add/remove — trigger-only; the consumer refetches over REST.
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

  /** Invite and request frames → inbox additions. Never removes anything. */
  private inboxEvent(kind: InboxKind, payload: unknown): AdapterEvent | null {
    const { entries, skipped } = parseCvrInboxFrame(kind, payload)
    if (skipped > 0) this.log('debug', 'cvr pipeline: skipped malformed inbox records', { skipped })
    if (entries.length === 0) return null
    return { type: 'inbox', platform: 'chilloutvr', change: { op: 'add', entries } }
  }

  /**
   * ONLINE_FRIENDS → presence-snapshot. The first frame of a connection is the
   * FULL set, later ones are 1-entry DELTAS; both merge into `onlineSet`, and
   * the event always carries all of it, so the renderer's absent-⇒-offline
   * semantics stay correct. An unreadable entry is skipped, the rest survive.
   *
   * A frame with nothing usable in it (an empty list is an answer: nobody is
   * online) is never passed on as if it were the set. When it was the full
   * set, VRX has no baseline, and CVR has no "send it again" request: ask for
   * a fresh one by reconnecting through the normal backoff, a bounded number
   * of times. Never re-apply pre-drop presence instead (useLiveFriendEvents).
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
      // CVR has no 'active' state and no status or trust: never fabricated (§5).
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
    // CVR identifies the INSTANCE; it doubles as the grouping key the
    // dashboard uses (worldId) — CVR has no separate world id on this wire.
    worldId: id,
    instanceId: id,
    worldName: typeof name === 'string' ? name : null,
    thumbnailUrl: null,
    ...access,
    // The WS carries no group identity; REST enrichment fills these fields
    // after the adapter resolves the instance detail (VRX-263).
    groupName: null,
    groupId: null,
    groupImageUrl: null,
    region: null,
    userCount: null
  }
}
