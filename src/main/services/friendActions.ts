/**
 * Friend actions: accept or decline a friend request from the Inbox, or send
 * one from a profile. These are VRX's only friend writes.
 *
 * Every action follows one user press and is sent once; nothing here retries,
 * runs on a timer, or acts in bulk. Main decides what goes out: an answer names
 * an inbox row main holds, and a request names someone a search listed this
 * session who is not already a friend. Actions on one platform go out one at a
 * time, at least FRIEND_ACTION_SPACING_MS apart; a few presses may wait their
 * turn and the rest are refused as `busy`. Each platform's state belongs to one
 * session lease, so a write never lands on another account. Logs carry the
 * platform, action and reason only, never a person or record ID.
 */
import {
  FRIEND_ACTION_MAX_WAITING,
  FRIEND_ACTION_SPACING_MS,
  type FriendActionFailure,
  type FriendActionResult,
  type FriendRequestAnswer
} from '@shared/friendActions'
import type { Platform } from '@shared/types'
import {
  FriendActionRefusedError,
  type FriendActionsAdapter,
  type FriendRequestRecord
} from './adapters/FriendActionsAdapter'
import { commonFailure, RequestCancelledError } from './adapters/errors'
import { assertRequestLease } from './adapters/RequestLease'
import { SessionStates, type SessionState } from './sessionStates'
import { WriteLine, type PlannedWrite } from './writePacing'
import { isUserId } from '@shared/platformIds'

type FriendAction = FriendRequestAnswer | 'send'

type FriendActionLog = (
  message: 'friend action failed',
  meta: { platform: Platform; action: FriendAction; reason: FriendActionFailure }
) => void

/** People a request went to this session, remembered so a second press sends nothing. */
export const MAX_SENT_FRIEND_REQUESTS = 200

export interface FriendActionsServiceOptions {
  adapters: ReadonlyMap<Platform, FriendActionsAdapter>
  inbox: {
    friendRequest(platform: Platform, id: string): FriendRequestRecord | null
    /** The row leaves; the same person may send a new request later. */
    answered(platform: Platform, id: string): boolean
  }
  /** A search listed this person in the current session (`CommunityService`). */
  wasListed: (platform: Platform, userId: string) => boolean
  /** On the signed-in user's friends list now. */
  isFriend: (platform: Platform, userId: string) => boolean
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: FriendActionLog
}

interface PlatformState extends SessionState {
  /** What is waiting or on its way, by row or person: a second press joins it. */
  running: Map<string, Promise<FriendActionResult>>
  sent: Set<string>
}

export class FriendActionsService {
  private readonly sessions: SessionStates<FriendActionsAdapter, PlatformState>
  private readonly line: WriteLine
  private readonly log: FriendActionLog

  constructor(private readonly options: FriendActionsServiceOptions) {
    this.sessions = new SessionStates(options.adapters, (lease) => ({
      lease,
      running: new Map(),
      sent: new Set()
    }))
    this.line = new WriteLine(FRIEND_ACTION_SPACING_MS, options.clock, options.sleep)
    this.log = options.log ?? (() => undefined)
  }

  answer(platform: Platform, id: string, answer: FriendRequestAnswer): Promise<FriendActionResult> {
    return this.press(platform, answer, `answer:${id}`, ({ adapter, state }, no) => {
      const request = this.options.inbox.friendRequest(platform, id)
      if (request === null) return no('unknown-request')
      // Never hold a press for a connection that is down.
      if (!adapter.canSendFriendAction()) return no('unavailable')
      return {
        send: async () => {
          await adapter.answerFriendRequest(request, answer, state.lease)
          assertRequestLease(state.lease)
          // Not a Hide: answered rows are held back only briefly, so a new
          // request from the same person still shows (ChilloutVR reuses the ID).
          this.options.inbox.answered(platform, id)
          return { ok: true }
        }
      }
    })
  }

  send(platform: Platform, userId: string): Promise<FriendActionResult> {
    // ChilloutVR GUIDs compare case-insensitively; VRChat IDs are kept as sent.
    const id = platform === 'chilloutvr' ? userId.toLowerCase() : userId
    return this.press(platform, 'send', `send:${id}`, ({ adapter, state }, no) => {
      if (!isUserId(platform, id)) return no('unknown-person')
      if (this.options.isFriend(platform, id)) return no('already-friends')
      if (!this.options.wasListed(platform, id)) return no('unknown-person')
      // Asked once this session already: say so again without a second request.
      if (state.sent.has(id)) return { answer: { ok: true } }
      if (!adapter.canSendFriendAction()) return no('unavailable')
      return {
        send: async () => {
          await adapter.sendFriendRequest(id, state.lease)
          assertRequestLease(state.lease)
          state.sent.add(id)
          while (state.sent.size > MAX_SENT_FRIEND_REQUESTS) {
            state.sent.delete(state.sent.values().next().value!)
          }
          return { ok: true }
        }
      }
    })
  }

  /**
   * The person stopped being a friend (an Unfriend VRX sent went through), so
   * a new press may send them a request again. Sends nothing itself.
   */
  forgetRequest(platform: Platform, userId: string): void {
    const id = platform === 'chilloutvr' ? userId.toLowerCase() : userId
    this.sessions.open(platform)?.state.sent.delete(id)
  }

  /** Forget a platform's state at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private async press(
    platform: Platform,
    action: FriendAction,
    key: string,
    plan: (
      session: { adapter: FriendActionsAdapter; state: PlatformState },
      no: (reason: FriendActionFailure) => PlannedWrite<FriendActionResult>
    ) => PlannedWrite<FriendActionResult>
  ): Promise<FriendActionResult> {
    const fail = (reason: FriendActionFailure): FriendActionResult => {
      this.log('friend action failed', { platform, action, reason })
      return { ok: false, reason }
    }
    const session = this.sessions.open(platform)
    if (!session) return fail('not-authenticated')
    const { running, lease } = session.state
    const joined = running.get(key)
    if (joined) return joined
    if (running.size >= FRIEND_ACTION_MAX_WAITING) return fail('busy')
    const run = this.line
      .write(platform, lease, () => plan(session, (reason) => ({ answer: fail(reason) })))
      .catch((error: unknown) => fail(failureOf(error)))
      .finally(() => running.delete(key))
    running.set(key, run)
    return run
  }
}

function failureOf(error: unknown): FriendActionFailure {
  if (error instanceof RequestCancelledError) return 'not-authenticated'
  if (error instanceof FriendActionRefusedError) return 'refused'
  return commonFailure(error) ?? 'unavailable'
}
