import type { Platform } from '@shared/types'
import { isLiveLease, type LeasedAdapter, type RequestLease } from './adapters/RequestLease'

/**
 * One sign-in on one platform, as a service sees it: whom to ask, the lease to
 * ask with, and what the service remembers of the answers.
 */
export type Session<Adapter, Memory> = Memory & {
  readonly adapter: Adapter
  readonly lease: RequestLease
}

/**
 * A service's sessions. One lasts exactly as long as its lease: a new sign-in,
 * another account or a dead session starts from an empty memory, so nothing a
 * service holds crosses an account boundary.
 */
export class Sessions<Adapter extends LeasedAdapter, Memory> {
  private readonly sessions = new Map<Platform, Session<Adapter, Memory>>()

  constructor(private readonly emptyMemory: () => Memory) {}

  /** The session signed in now, or null without one. */
  open(adapter: Adapter): Session<Adapter, Memory> | null {
    const { platform } = adapter
    const lease = adapter.captureLease()
    const kept = this.sessions.get(platform)
    if (kept && kept.lease.generation === lease?.generation && isLiveLease(kept.lease)) return kept
    if (!lease) {
      this.sessions.delete(platform)
      return null
    }
    const session = { ...this.emptyMemory(), adapter, lease }
    this.sessions.set(platform, session)
    return session
  }

  /** Forget a platform at a sign-out, account change, or dead session. */
  clear(platform: Platform): void {
    this.sessions.delete(platform)
  }
}
