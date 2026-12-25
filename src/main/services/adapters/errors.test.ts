import { describe, expect, it } from 'vitest'
import {
  AuthError,
  commonFailure,
  HttpStatusError,
  isAboutAsking,
  NetworkError,
  PlatformDataError,
  RateLimitError,
  RequestCancelledError,
  RequestsPausedError,
  signInFailure
} from './errors'

describe('commonFailure', () => {
  it.each([
    ['a 401', new AuthError(401)],
    ['no session', new AuthError()]
  ])('reads %s as signed out', (_, error) => {
    expect(commonFailure(error)).toBe('not-authenticated')
  })

  it('reads a “slow down” as one', () => {
    expect(commonFailure(new RateLimitError('slow down'))).toBe('rate-limited')
  })

  it.each([
    // It refuses one request; the session still works.
    ['a 403', new AuthError(403)],
    ['a pause after failures', new RequestsPausedError()],
    ['another status', new HttpStatusError(500)],
    ['no answer', new NetworkError('Request failed')],
    ['a cancelled request', new RequestCancelledError()]
  ])('leaves %s to the feature', (_, error) => {
    expect(commonFailure(error)).toBeNull()
  })
})

it.each<[Error, boolean]>([
  [new AuthError(), true],
  [new AuthError(401), true],
  [new RateLimitError('slow down'), true],
  [new RequestsPausedError(), true],
  [new RequestCancelledError(), true],
  [new AuthError(403), false],
  [new HttpStatusError(404), false],
  [new NetworkError('Request failed'), false],
  [new PlatformDataError('odd'), false]
])('tells whether VRX may not ask, or got no good answer (%#)', (error, isAsking) => {
  expect(isAboutAsking(error)).toBe(isAsking)
})

it.each<[Error, string]>([
  [new RateLimitError('slow down'), 'rate_limited'],
  [new HttpStatusError(503), 'http_503'],
  [new NetworkError('Request failed'), 'network_error'],
  [new PlatformDataError('odd'), 'unexpected_response']
])('says why a sign-in got no answer (%#)', (error, code) => {
  expect(signInFailure(error)).toBe(code)
})
