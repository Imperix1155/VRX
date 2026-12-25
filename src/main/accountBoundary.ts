import type { AdapterEvent, Platform } from '@shared/types'
import type { AccountSession } from './services/accountSession'

/** Something in main that holds data about the account signed in on a platform. */
export interface AccountPart {
  clearPlatform: (platform: Platform) => void
}

export interface AccountBoundaryOptions {
  accountSession: AccountSession
  /** Hold what was read or is being done through a session. */
  sessionParts: readonly AccountPart[]
  /** Hold what stays for as long as the account is signed in. */
  accountParts: readonly AccountPart[]
  /** An account is signed in. Also said again for the same one. */
  onSignedIn: (platform: Platform) => void
  /** Nothing about the account before is held any more. */
  onGone: (platform: Platform) => void
}

/**
 * What main forgets, and when.
 *
 * - A session ends when the platform turns it away (`auth-invalidated`). The
 *   same account may come right back, for example after a second factor, so
 *   only what the session read or was doing goes.
 * - An account goes when nobody is signed in any more or another sign-in took
 *   over. Then everything held about it goes, and the windows are told.
 */
export class AccountBoundary {
  constructor(private readonly options: AccountBoundaryOptions) {}

  /** The adapters' `onIdentity`: the account signed in now, or null. */
  identity(platform: Platform, accountId: string | null): void {
    const { accountSession, sessionParts, accountParts, onSignedIn, onGone } = this.options
    // First, so nothing below still answers for the account before.
    accountSession.setIdentity(platform, accountId)
    if (accountId !== null) {
      onSignedIn(platform)
      return
    }
    for (const part of [...sessionParts, ...accountParts]) part.clearPlatform(platform)
    onGone(platform)
  }

  consume(event: AdapterEvent): void {
    if (event.type !== 'auth-invalidated') return
    for (const part of this.options.sessionParts) part.clearPlatform(event.platform)
  }
}
