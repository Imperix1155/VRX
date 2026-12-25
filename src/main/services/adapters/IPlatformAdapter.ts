/**
 * What VRX asks of a platform. The rest of the app speaks the common model
 * (`@shared/types`) and never sees how VRChat or ChilloutVR says it.
 */
import type {
  AdapterEvent,
  AuthStatus,
  Credentials,
  Friend,
  InstanceInfo,
  JoinMode,
  LoginResult,
  Platform
} from '@shared/types'

/** Returned by `subscribe()`; call it to stop receiving events. */
export type Unsubscribe = () => void

/** `partial`: some friends may be missing, so nobody is gone for not being in it. */
export type RosterCompleteness = 'complete' | 'partial'

export interface FriendRoster {
  friends: Friend[]
  completeness: RosterCompleteness
}

/**
 * What every main-only capability of an adapter (avatars, community reads,
 * favorites and the rest) shares: whoever asks takes a lease first and hands it
 * to each request.
 */
export interface LeasedAdapter {
  readonly platform: Platform
  /**
   * The session that is open now, as a signal that fires the moment it ends, or
   * null while nobody is signed in. A request made with it stops then, so no
   * answer and no write crosses over to another account.
   */
  captureLease(): AbortSignal | null
}

export interface IPlatformAdapter extends LeasedAdapter {
  /** Asks the platform only about a sign-in it has not accepted in this run yet. */
  getAuthStatus(): Promise<AuthStatus>
  /** Direct login (username/password). A `needs2fa` result is completed via `verify2fa`. */
  login(credentials: Credentials): Promise<LoginResult>
  /** The second half of a `needs2fa` login. The password is not needed again. */
  verify2fa(code: string): Promise<LoginResult>
  /** Signs out. Throws, still signed in, when the saved sign-in cannot be deleted. */
  clearSession(): void
  /**
   * Reads the friends list once. Calls `begun` as the first request goes out:
   * whatever happened before that is in the answer.
   */
  getFriends(begun?: () => void): Promise<FriendRoster>
  /** The link that starts the game there, or null for a place without one. */
  buildJoinUrl(instance: InstanceInfo, mode: JoinMode): string | null
  /** VRChat: an invite from the user to themselves, for a game that already runs. */
  selfInvite(location: string): Promise<void>
  /**
   * Hears where friends are and what arrives for the inbox, over the platform's
   * live connection. That is the only way: VRX never asks for presence on a
   * timer (docs/api-policy.md, "No presence polling").
   */
  subscribe(handler: (event: AdapterEvent) => void): Unsubscribe
}
