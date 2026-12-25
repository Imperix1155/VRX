import {
  HOME_WORLD_COOLDOWN_MS,
  type SetHomeWorldFailure,
  type SetHomeWorldResult
} from '@shared/homeWorld'
import type { Platform } from '@shared/types'
import type { HomeWorldAdapter } from './adapters/HomeWorldAdapter'
import { commonFailure } from './adapters/errors'
import { assertRequestLease } from './adapters/RequestLease'
import { SessionStates, type SessionState } from './sessionStates'
import { isWorldId } from '@shared/platformIds'

type HomeWorldLog = (
  message: 'home world change denied',
  meta: { platform: Platform; reason: SetHomeWorldFailure }
) => void

export interface HomeWorldServiceOptions {
  adapters: ReadonlyMap<Platform, HomeWorldAdapter>
  /** The world ID behind an Explore reference main issued (`ExploreService.worldIdFor`). */
  resolveWorld: (platform: Platform, worldRef: string) => string | null
  clock?: () => number
  log?: HomeWorldLog
}

interface PlatformState extends SessionState {
  busy: boolean
  lastAttemptAt: number | null
}

/**
 * Main-owned "Set as home world". The renderer names a world only by the
 * Explore reference main issued, so it can never set an arbitrary ID. One
 * change per platform runs at a time, every attempt (failed or not) starts
 * `HOME_WORLD_COOLDOWN_MS`, and nothing is ever resent on its own. State
 * belongs to one session lease, so a write never crosses an account boundary.
 */
export class HomeWorldService {
  private readonly sessions: SessionStates<HomeWorldAdapter, PlatformState>
  private readonly clock: () => number
  private readonly log: HomeWorldLog

  constructor(private readonly options: HomeWorldServiceOptions) {
    this.sessions = new SessionStates(options.adapters, (lease) => ({
      lease,
      busy: false,
      lastAttemptAt: null
    }))
    this.clock = options.clock ?? (() => performance.now())
    this.log = options.log ?? (() => undefined)
  }

  async setHomeWorld(platform: Platform, worldRef: string): Promise<SetHomeWorldResult> {
    const session = this.sessions.open(platform)
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, state } = session
    const worldId = this.options.resolveWorld(platform, worldRef)
    if (worldId === null || !isWorldId(platform, worldId)) {
      return this.denied(platform, 'unknown-world')
    }
    if (
      state.busy ||
      (state.lastAttemptAt !== null && this.clock() - state.lastAttemptAt < HOME_WORLD_COOLDOWN_MS)
    ) {
      return this.denied(platform, 'cooldown')
    }
    state.busy = true
    try {
      await adapter.setHomeWorld(worldId, state.lease)
      assertRequestLease(state.lease)
      return { ok: true, platform, worldId }
    } catch (error) {
      return this.denied(platform, commonFailure(error) ?? 'failed')
    } finally {
      // A failed attempt waits out the cooldown too, so a retry never comes
      // sooner than a successful change would allow.
      state.lastAttemptAt = this.clock()
      state.busy = false
    }
  }

  /** Forget a platform's state at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private denied(platform: Platform, reason: SetHomeWorldFailure): SetHomeWorldResult {
    this.log('home world change denied', { platform, reason })
    return { ok: false, reason }
  }
}
