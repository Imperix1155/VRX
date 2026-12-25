/**
 * What a service remembers for the account signed in on each platform. A state
 * lasts as long as its session's lease: a new sign-in, another account or a
 * dead session starts from an empty one, so nothing a service holds crosses an
 * account boundary.
 */
import type { Platform } from '@shared/types'
import { isLiveLease, type LeasedAdapter, type RequestLease } from './adapters/RequestLease'

export interface SessionState {
  readonly lease: RequestLease
}

export class SessionStates<Adapter extends LeasedAdapter, State extends SessionState> {
  private readonly states = new Map<Platform, State>()

  constructor(
    private readonly adapters: ReadonlyMap<Platform, Adapter>,
    private readonly create: (lease: RequestLease) => State
  ) {}

  /** The adapter and the state of the session signed in now, or null without one. */
  open(platform: Platform): { adapter: Adapter; state: State } | null {
    const adapter = this.adapters.get(platform)
    const lease = adapter?.captureLease()
    if (!adapter || !lease) {
      this.states.delete(platform)
      return null
    }
    const kept = this.states.get(platform)
    if (kept && kept.lease.generation === lease.generation && isLiveLease(kept.lease)) {
      return { adapter, state: kept }
    }
    const state = this.create(lease)
    this.states.set(platform, state)
    return { adapter, state }
  }

  /** Whether `state` still belongs to the session signed in now. */
  holds(platform: Platform, state: State): boolean {
    return this.states.get(platform) === state && isLiveLease(state.lease)
  }

  /** Forget a platform at a sign-out, account change, or dead session. */
  clear(platform: Platform): void {
    this.states.delete(platform)
  }
}
