import {
  HOME_WORLD_COOLDOWN_MS,
  type SetHomeWorldFailure,
  type SetHomeWorldResult
} from '@shared/homeWorld'
import type { Platform } from '@shared/types'
import type { HomeWorldAdapter } from './adapters/HomeWorldAdapter'
import { commonFailure } from './adapters/errors'
import { assertRequestLease } from './adapters/RequestLease'
import { WriteGate } from './writePacing'
import { isWorldId } from '@shared/platformIds'
import { Sessions } from './sessions'

type HomeWorldLog = (
  message: 'home world change denied',
  meta: { platform: Platform; reason: SetHomeWorldFailure }
) => void

export interface HomeWorldServiceOptions {
  adapters: Record<Platform, HomeWorldAdapter>
  /** The world ID behind an Explore reference main issued (`ExploreService.worldIdFor`). */
  resolveWorld: (platform: Platform, worldRef: string) => string | null
  clock?: () => number
  log?: HomeWorldLog
}

/**
 * Main-owned "Set as home world". The renderer names a world only by the
 * Explore reference main issued, so it can never set an arbitrary ID. One
 * change per platform runs at a time, every attempt (failed or not) starts
 * `HOME_WORLD_COOLDOWN_MS`, and nothing is ever resent on its own. State
 * belongs to one session lease, so a write never crosses an account boundary.
 */
export class HomeWorldService {
  private readonly sessions: Sessions<HomeWorldAdapter, { readonly gate: WriteGate }>
  private readonly log: HomeWorldLog

  constructor(private readonly options: HomeWorldServiceOptions) {
    const clock = options.clock ?? (() => performance.now())
    this.sessions = new Sessions(() => ({ gate: new WriteGate(HOME_WORLD_COOLDOWN_MS, clock) }))
    this.log = options.log ?? (() => undefined)
  }

  async setHomeWorld(platform: Platform, worldRef: string): Promise<SetHomeWorldResult> {
    const session = this.sessions.open(this.options.adapters[platform])
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, lease, gate } = session
    const worldId = this.options.resolveWorld(platform, worldRef)
    if (worldId === null || !isWorldId(platform, worldId)) {
      return this.denied(platform, 'unknown-world')
    }
    if (gate.isClosed) return this.denied(platform, 'cooldown')
    try {
      await gate.run(() => adapter.setHomeWorld(worldId, lease))
      assertRequestLease(lease)
      return { ok: true, platform, worldId }
    } catch (error) {
      return this.denied(platform, commonFailure(error) ?? 'failed')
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
