import { z } from 'zod'
import {
  MAX_PASSWORD_LENGTH,
  MAX_TWO_FACTOR_CODE_LENGTH,
  MAX_USERNAME_LENGTH
} from '@shared/constants'
import type { LoginResult, Platform } from '@shared/types'
import type { IPlatformAdapter } from '../services/adapters/IPlatformAdapter'
import log from '../logger'
import { handle } from './handle'
import { platform, platformRequest } from './schemas'

const code = z.string().max(MAX_TWO_FACTOR_CODE_LENGTH)
const loginRequest = z.strictObject({
  platform,
  credentials: z.strictObject({
    username: z.string().max(MAX_USERNAME_LENGTH),
    password: z.string().max(MAX_PASSWORD_LENGTH),
    twoFactorCode: code.optional()
  })
})
const codeRequest = z.strictObject({ platform, code })

export interface AuthHandlerOptions {
  /**
   * "Use my sign-in from this PC". The click is the consent: main reads VRCX
   * (VRChat) or ChilloutVR/CVRX (ChilloutVR) read-only and hands the material
   * to the adapter, which validates its owner before anything is persisted.
   */
  importSession: (platform: Platform) => Promise<LoginResult>
  /** After an explicit sign-out succeeded; a throwing callback is logged, not surfaced. */
  onLogout: (platform: Platform) => void
}

export function registerAuthHandlers(
  adapters: Record<Platform, IPlatformAdapter>,
  { importSession, onLogout }: AuthHandlerOptions
): void {
  handle('get-auth-status', platformRequest, ({ platform }) => adapters[platform].getAuthStatus())
  handle('login', loginRequest, ({ platform, credentials }) =>
    adapters[platform].login(credentials)
  )
  handle('verify-2fa', codeRequest, ({ platform, code }) => adapters[platform].verify2fa(code))
  handle('import-session', platformRequest, ({ platform }) => importSession(platform))
  handle('logout', platformRequest, ({ platform }) => {
    adapters[platform].clearSession()
    try {
      onLogout(platform)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn(`onLogout callback failed for ${platform}: ${message}`)
    }
  })
}
