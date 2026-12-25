import type { FriendActionFailure } from '@shared/friendActions'

/** What each refusal says; `{{platform}}` is the platform's name. Quoted
 *  literals keep the locale parity scan aware of these keys. */
export const FRIEND_ACTION_ERROR_KEYS: Record<FriendActionFailure, string> = {
  'not-authenticated': 'friendActions.error.not-authenticated',
  'rate-limited': 'common.slowDown',
  unavailable: 'friendActions.error.unavailable',
  busy: 'friendActions.error.busy',
  refused: 'friendActions.error.refused',
  'unknown-request': 'friendActions.error.unknown-request',
  'unknown-person': 'friendActions.error.unknown-person',
  'already-friends': 'friendActions.error.already-friends'
}
