import type { Platform } from '@shared/types'
import type { LeasedAdapter, RequestLease } from '../RequestLease'

/** One platform's sign-in, for tests of the services that ask through it. */
export class FakeSession implements LeasedAdapter {
  signedIn = true
  /** Another sign-in has another number. */
  generation = 1

  constructor(readonly platform: Platform = 'vrchat') {}

  captureLease(): RequestLease | null {
    if (!this.signedIn) return null
    const { generation } = this
    return {
      generation,
      signal: new AbortController().signal,
      isCurrent: () => this.signedIn && generation === this.generation
    }
  }
}
