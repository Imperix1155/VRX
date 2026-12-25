import { describe, expect, it } from 'vitest'
import {
  AuthError,
  AuthSessionPendingError,
  commonFailure,
  CVRAuthError,
  CVRRateLimitError,
  HttpStatusError,
  NetworkError,
  RateLimitError,
  RequestCancelledError,
  RequestQueueFullError
} from './errors'

describe('commonFailure', () => {
  it.each([
    ['a 401', new AuthError(undefined, 401)],
    ['a ChilloutVR 401', new CVRAuthError(undefined, 401)],
    ['no session', new AuthError()],
    ['a session still being saved', new AuthSessionPendingError()]
  ])('reads %s as signed out', (_, error) => {
    expect(commonFailure(error)).toBe('not-authenticated')
  })

  it.each([
    ['a 429', new RateLimitError(1000)],
    ['a ChilloutVR 429', new CVRRateLimitError(1000)],
    ['a full queue', new RequestQueueFullError()]
  ])('reads %s as a slow-down', (_, error) => {
    expect(commonFailure(error)).toBe('rate-limited')
  })

  it.each([
    // It refuses one request; the session still works.
    ['a 403', new AuthError(undefined, 403)],
    ['a ChilloutVR 403', new CVRAuthError(undefined, 403)],
    ['another status', new HttpStatusError(500)],
    ['no answer', new NetworkError('Request failed')],
    ['a cancelled request', new RequestCancelledError()]
  ])('leaves %s to the feature', (_, error) => {
    expect(commonFailure(error)).toBeNull()
  })
})
