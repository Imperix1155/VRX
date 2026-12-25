/**
 * What the user does about one person: answers their friend request, sends them
 * one, unfriends, blocks or unblocks them. Nothing else in VRX changes anything
 * about other people.
 *
 * Every action follows one press and is sent once: nothing here retries, runs on
 * a timer or acts on several people. The window names only someone VRX showed it,
 * and main decides what goes out. Actions on one platform go out one at a time,
 * `PERSON_ACTION_SPACING_MS` apart: a few presses may wait their turn, more are
 * refused. Logs say the platform, the action and the reason, never who.
 */
import type { PersonAction, PersonActionFailure, PersonActionResult } from '@shared/personActions'
import type { Platform } from '@shared/types'
import { commonFailure, RequestCancelledError, SocketClosedError } from './adapters/errors'
import { ActionRefusedError, type PersonActionsAdapter } from './adapters/PersonActionsAdapter'
import { assertRequestLease, type RequestLease } from './adapters/RequestLease'
import { WriteLine, type PlannedWrite } from './writePacing'

/** The least time between two actions on one platform. */
export const PERSON_ACTION_SPACING_MS = 2_000
/** Presses that may be on their way or wait for it on one platform. */
export const PERSON_ACTION_MAX_WAITING = 5

export interface PersonActionsOptions {
  adapters: ReadonlyMap<Platform, PersonActionsAdapter>
  inbox: {
    /** The platform's record of the friend request this person sent, if one waits. */
    friendRequest(platform: Platform, userId: string): string | null
    /** The platform took an answer to it. */
    answered(platform: Platform, userId: string): void
  }
  isFriend: (platform: Platform, userId: string) => boolean
  /** A friend, or someone VRX showed this session. */
  isKnownPerson: (platform: Platform, userId: string) => boolean
  log: (
    message: 'person action failed',
    meta: { platform: Platform; action: PersonAction; reason: PersonActionFailure }
  ) => void
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
}

export class PersonActionsService {
  private readonly line: WriteLine
  /** What waits or is on its way, by session, action and person: a second press joins it. */
  private readonly running: Record<Platform, Map<string, Promise<PersonActionResult>>> = {
    vrchat: new Map(),
    chilloutvr: new Map()
  }

  constructor(private readonly options: PersonActionsOptions) {
    this.line = new WriteLine(PERSON_ACTION_SPACING_MS, options.clock, options.sleep)
  }

  async act(platform: Platform, userId: string, action: PersonAction): Promise<PersonActionResult> {
    const no = (reason: PersonActionFailure): PersonActionResult => {
      this.options.log('person action failed', { platform, action, reason })
      return { ok: false, reason }
    }
    const adapter = this.options.adapters.get(platform)
    const lease = adapter?.captureLease()
    if (!adapter || !lease) return no('not-authenticated')
    const running = this.running[platform]
    const key = `${lease.generation} ${action} ${userId}`
    const joined = running.get(key)
    if (joined !== undefined) return joined
    if (running.size >= PERSON_ACTION_MAX_WAITING) return no('busy')
    const run = this.line
      .write(platform, lease, () => this.plan(adapter, userId, action, lease, no))
      .catch((error: unknown) => no(failureOf(error, action)))
      .finally(() => running.delete(key))
    running.set(key, run)
    return run
  }

  private plan(
    adapter: PersonActionsAdapter,
    userId: string,
    action: PersonAction,
    lease: RequestLease,
    no: (reason: PersonActionFailure) => PersonActionResult
  ): PlannedWrite<PersonActionResult> {
    const { platform } = adapter
    const { inbox, isFriend, isKnownPerson } = this.options
    const isAnswer = action === 'accept' || action === 'decline'
    const requestId = isAnswer ? inbox.friendRequest(platform, userId) : null
    if (isAnswer) {
      if (requestId === null) return { answer: no('unknown-request') }
    } else if (!isKnownPerson(platform, userId)) {
      return { answer: no('unknown-person') }
    } else if (action === 'add' && isFriend(platform, userId)) {
      return { answer: no('already-friends') }
    } else if (action === 'unfriend' && !isFriend(platform, userId)) {
      return { answer: no('not-friend') }
    }
    // A press never waits for a connection that is down.
    if (!adapter.canAct()) return { answer: no('not-connected') }
    return {
      send: async () => {
        await adapter.act(action, { userId, requestId }, lease)
        assertRequestLease(lease)
        if (isAnswer) inbox.answered(platform, userId)
        return { ok: true }
      }
    }
  }
}

function failureOf(error: unknown, action: PersonAction): PersonActionFailure {
  // The session it was pressed in is over.
  if (error instanceof RequestCancelledError) return 'not-authenticated'
  if (error instanceof SocketClosedError) return 'not-connected'
  // Unfriending is refused only for someone who is no friend any more.
  if (error instanceof ActionRefusedError) return action === 'unfriend' ? 'not-friend' : 'refused'
  return commonFailure(error) ?? 'unavailable'
}
