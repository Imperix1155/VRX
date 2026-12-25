import type { PersonAction, PersonActionFailure } from '@shared/personActions'

// Quoted literals keep the locale parity scan aware of these keys.

/** The word on each button. */
export const PERSON_ACTION_KEYS: Record<PersonAction, string> = {
  accept: 'personActions.accept',
  decline: 'personActions.decline',
  add: 'personActions.add',
  unfriend: 'personActions.unfriend',
  block: 'personActions.block',
  unblock: 'personActions.unblock'
}

/** What each says once it worked; takes `name` and `platform`. */
export const PERSON_ACTION_DONE_KEYS: Record<PersonAction, string> = {
  accept: 'personActions.done.accept',
  decline: 'personActions.done.decline',
  add: 'personActions.done.add',
  unfriend: 'personActions.done.unfriend',
  block: 'personActions.done.block',
  unblock: 'personActions.done.unblock'
}

/** What each refusal says; takes `platform`. `failed`: the call to main itself failed. */
export const PERSON_ACTION_ERROR_KEYS: Record<PersonActionFailure | 'failed', string> = {
  'not-authenticated': 'personActions.error.not-authenticated',
  'rate-limited': 'common.slowDown',
  unavailable: 'personActions.error.unavailable',
  failed: 'personActions.error.unavailable',
  busy: 'personActions.error.busy',
  'not-connected': 'personActions.error.not-connected',
  refused: 'personActions.error.refused',
  'unknown-person': 'personActions.error.unknown-person',
  'unknown-request': 'personActions.error.unknown-request',
  'already-friends': 'personActions.error.already-friends',
  'not-friend': 'personActions.error.not-friend'
}
