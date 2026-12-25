import { describe, expect, it } from 'vitest'
import {
  CREDENTIAL_PERSISTENCE_FAILED,
  SESSION_IMPORT_NOT_FOUND,
  SESSION_IMPORT_REJECTED
} from '@shared/types'
import { signInErrorKey } from './signInError'

describe('signInErrorKey', () => {
  it.each([
    [CREDENTIAL_PERSISTENCE_FAILED, 'login.error.credentialPersistence'],
    ['invalid_credentials', 'login.error.invalidCredentials'],
    ['invalid_2fa_code', 'login.error.invalidCode'],
    ['rate_limited', 'login.error.rateLimited'],
    ['http_429', 'login.error.rateLimited'],
    ['network_error', 'login.error.offline'],
    ['http_503', 'login.error.serviceDown']
  ])('says what went wrong for %s, the same on both platforms', (code, key) => {
    expect(signInErrorKey('vrchat', code)).toBe(key)
    expect(signInErrorKey('chilloutvr', code)).toBe(key)
  })

  it('names where VRX looked when a sign-in from this PC fails', () => {
    expect(signInErrorKey('vrchat', SESSION_IMPORT_NOT_FOUND)).toBe(
      'login.error.importNotFoundVrchat'
    )
    expect(signInErrorKey('chilloutvr', SESSION_IMPORT_NOT_FOUND)).toBe(
      'login.error.importNotFoundChilloutvr'
    )
    expect(signInErrorKey('vrchat', SESSION_IMPORT_REJECTED)).toBe(
      'login.error.importRejectedVrchat'
    )
    expect(signInErrorKey('chilloutvr', SESSION_IMPORT_REJECTED)).toBe(
      'login.error.importRejectedChilloutvr'
    )
  })

  it('never shows a code it does not know', () => {
    for (const code of [undefined, 'http_404', 'bad_response', 'SOMETHING_NEW_FROM_API']) {
      expect(signInErrorKey('vrchat', code)).toBe('login.error.unknown')
    }
  })
})
