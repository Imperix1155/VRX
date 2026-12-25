import type { AccountRef, Platform } from '@shared/types'

/** Main's record of the account signed in per platform (`AccountBoundary` sets it). */
export class AccountSession {
  private readonly ids = new Map<Platform, string>()

  setAccount(platform: Platform, accountId: string | null): void {
    if (accountId === null) {
      this.ids.delete(platform)
      return
    }
    accountKey(platform, accountId)
    this.ids.set(platform, accountId)
  }

  /** The signed-in account's id, or null while there is none. */
  accountId(platform: Platform): string | null {
    return this.ids.get(platform) ?? null
  }

  /** Whether this is the account signed in right now. */
  has({ platform, accountId }: AccountRef): boolean {
    return this.ids.get(platform) === accountId
  }
}

/** Stable namespace for account-scoped data; the account id is identity, not a credential key. */
export function accountKey(platform: Platform, accountId: string): string {
  if (!isPlatformId(accountId)) throw new Error('invalid account id')
  return `${platform}:${accountId}`
}

/** An account, friend or world id as either platform writes them, safe as a key in a saved file. */
export function isPlatformId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(?!(?:__proto__|constructor|prototype)$)[A-Za-z0-9_-]{1,128}$/.test(value)
  )
}
