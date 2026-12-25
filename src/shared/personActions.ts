/**
 * What the user can do about one person: answer their friend request, send them
 * one, unfriend, block and unblock. Each is one change to the user's own
 * account, sent once for one press.
 *
 * ⚠️ Pure values and types, bundled into the sandboxed renderer.
 */
export const PERSON_ACTIONS = ['accept', 'decline', 'add', 'unfriend', 'block', 'unblock'] as const
export type PersonAction = (typeof PERSON_ACTIONS)[number]

/** Why nothing changed. */
export type PersonActionFailure =
  | 'not-authenticated'
  | 'rate-limited'
  | 'unavailable'
  /** Too many presses wait their turn on this platform. */
  | 'busy'
  /** ChilloutVR's live connection is closed, so nothing was sent. */
  | 'not-connected'
  /** The platform said no. */
  | 'refused'
  /** Neither a friend nor someone VRX showed this session. */
  | 'unknown-person'
  /** Accept, Decline: no request of theirs is waiting. */
  | 'unknown-request'
  /** Add friend. */
  | 'already-friends'
  /** Unfriend. */
  | 'not-friend'

export type PersonActionResult = { ok: true } | { ok: false; reason: PersonActionFailure }
