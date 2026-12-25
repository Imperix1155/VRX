import type { Platform } from '@shared/types'

/** Which account a read or write belongs to. The epoch moves on every identity change. */
export interface AccountRevision {
  platformAccountId: string
  epoch: number
}

const PLATFORM_ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const PLATFORM_ACCOUNT_ID_MAX_LENGTH = 128

/**
 * Main-process registry of the identity currently authenticated per platform.
 * During `onSessionBoundary`, AccountSession never answers the outgoing account.
 */
export class AccountSession {
  private readonly sessions: Record<Platform, { identity: string | null; epoch: number }> = {
    vrchat: { identity: null, epoch: 0 },
    chilloutvr: { identity: null, epoch: 0 }
  }

  setIdentity(platform: Platform, platformAccountId: string | null): void {
    if (platformAccountId !== null) accountKey(platform, platformAccountId)
    const session = this.sessions[platform]
    if (session.identity === platformAccountId) return

    session.identity = platformAccountId
    session.epoch += 1
  }

  /** The signed-in account, or null while there is none. */
  resolve(platform: Platform): AccountRevision | null {
    const { identity, epoch } = this.sessions[platform]
    return identity === null ? null : { platformAccountId: identity, epoch }
  }
}

export function sameRevision(
  a: AccountRevision | null | undefined,
  b: AccountRevision | null | undefined
): boolean {
  return a?.platformAccountId === b?.platformAccountId && a?.epoch === b?.epoch
}

/** Stable namespace for account-scoped data; the account id is identity, not a credential key. */
export function accountKey(platform: Platform, platformAccountId: string): string {
  if (!isPlatformAccountId(platformAccountId)) throw new Error('invalid platformAccountId')
  return `${platform}:${platformAccountId}`
}

export function isPlatformAccountId(platformAccountId: string): boolean {
  return (
    platformAccountId.length <= PLATFORM_ACCOUNT_ID_MAX_LENGTH &&
    PLATFORM_ACCOUNT_ID_PATTERN.test(platformAccountId)
  )
}
