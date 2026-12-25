import type { Platform } from '@shared/types'
import type { LeasedAdapter } from '../IPlatformAdapter'

/**
 * One platform's sign-in, for tests of the services that ask through it. A fake
 * that answers after the session could have ended must do what the adapters
 * promise: `throwIfCancelled(lease)`.
 */
export class FakeSession implements LeasedAdapter {
  private session: AbortController | null = new AbortController()

  constructor(readonly platform: Platform = 'vrchat') {}

  captureLease(): AbortSignal | null {
    return this.session?.signal ?? null
  }

  /** The same account again, or another: whatever ran for the old session is over. */
  signIn(): void {
    this.signOut()
    this.session = new AbortController()
  }

  signOut(): void {
    this.session?.abort()
    this.session = null
  }
}
