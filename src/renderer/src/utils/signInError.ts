import {
  CREDENTIAL_PERSISTENCE_FAILED,
  SESSION_IMPORT_NOT_FOUND,
  SESSION_IMPORT_REJECTED,
  type Platform
} from '@shared/types'

/**
 * What to say for a sign-in result code: from either platform's adapter, from
 * "Use my sign-in from …" (which names the app VRX looked in), or from VRX's
 * own request limit. The raw code is never shown; one that is not listed here
 * reads as a plain failure.
 */
export function signInErrorKey(platform: Platform, code?: string): string {
  switch (code) {
    case CREDENTIAL_PERSISTENCE_FAILED:
      return 'login.error.credentialPersistence'
    case SESSION_IMPORT_NOT_FOUND:
      return platform === 'vrchat'
        ? 'login.error.importNotFoundVrchat'
        : 'login.error.importNotFoundChilloutvr'
    case SESSION_IMPORT_REJECTED:
      return platform === 'vrchat'
        ? 'login.error.importRejectedVrchat'
        : 'login.error.importRejectedChilloutvr'
    case 'invalid_credentials':
      return 'login.error.invalidCredentials'
    case 'invalid_2fa_code':
      return 'login.error.invalidCode'
    case 'rate_limited':
    case 'http_429':
      return 'login.error.rateLimited'
    case 'network_error':
      return 'login.error.offline'
    default:
      return code !== undefined && /^http_5\d\d$/.test(code)
        ? 'login.error.serviceDown'
        : 'login.error.unknown'
  }
}
