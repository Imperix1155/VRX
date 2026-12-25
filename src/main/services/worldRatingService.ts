import {
  WORLD_RATING_CACHE_MS,
  WORLD_RATING_WRITE_SPACING_MS,
  type SetWorldRatingFailure,
  type SetWorldRatingResult,
  type WorldRating,
  type WorldRatingFailure,
  type WorldRatingRead
} from '@shared/worldRating'
import type { Platform } from '@shared/types'
import type { WorldRatingAdapter } from './adapters/WorldRatingAdapter'
import { commonFailure, RequestCancelledError } from './adapters/errors'
import { WriteGate } from './writePacing'
import { isWorldId } from '@shared/platformIds'
import { Sessions, type Session } from './sessions'
import { isLiveLease } from './adapters/RequestLease'

type WorldRatingLog = (
  message: 'world rating denied',
  meta: { platform: Platform; reason: WorldRatingFailure | SetWorldRatingFailure }
) => void

export interface WorldRatingServiceOptions {
  /** VRChat's: ChilloutVR has no such request. */
  adapter: WorldRatingAdapter
  /** The world ID behind an Explore reference main issued (`ExploreService.worldIdFor`). */
  resolveWorld: (platform: Platform, worldRef: string) => string | null
  clock?: () => number
  log?: WorldRatingLog
}

interface Memory {
  readonly gate: WriteGate
  readonly cache: Map<string, { value: WorldRating; at: number }>
  readonly reads: Map<string, Promise<WorldRatingRead>>
  /** Presses per world, so a read already out never caches over one. */
  readonly presses: Map<string, number>
}

/**
 * The signed-in user's own VRChat world rating. The renderer names a world
 * only by the Explore reference main issued. A read is cached and shared
 * while it is in flight. A write runs only when this is called (a button
 * press), one at a time, sent once and never retried, and never across an
 * account change. ChilloutVR has no such request.
 */
export class WorldRatingService {
  private readonly sessions: Sessions<WorldRatingAdapter, Memory>
  private readonly clock: () => number
  private readonly log: WorldRatingLog

  constructor(private readonly options: WorldRatingServiceOptions) {
    this.sessions = new Sessions(() => ({
      gate: new WriteGate(WORLD_RATING_WRITE_SPACING_MS, this.clock),
      cache: new Map(),
      reads: new Map(),
      presses: new Map()
    }))
    this.clock = options.clock ?? (() => performance.now())
    this.log = options.log ?? (() => undefined)
  }

  async getWorldRating(platform: Platform, worldRef: string): Promise<WorldRatingRead> {
    if (platform !== 'vrchat') return this.denied(platform, 'not-vrchat')
    const session = this.sessions.open(this.options.adapter)
    if (!session) return this.denied(platform, 'not-authenticated')
    const worldId = this.worldId(platform, worldRef)
    if (worldId === null) return this.denied(platform, 'unknown-world')
    const fresh = this.fresh(session, worldId)
    if (fresh !== undefined) return { ok: true, value: fresh }
    let read = session.reads.get(worldId)
    if (read === undefined) {
      read = this.load(session, worldId).finally(() => session.reads.delete(worldId))
      session.reads.set(worldId, read)
    }
    return read
  }

  async setWorldRating(
    platform: Platform,
    worldRef: string,
    value: WorldRating
  ): Promise<SetWorldRatingResult> {
    if (platform !== 'vrchat') return this.denied(platform, 'not-vrchat')
    const session = this.sessions.open(this.options.adapter)
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, lease, gate, presses, cache } = session
    const worldId = this.worldId(platform, worldRef)
    if (worldId === null) return this.denied(platform, 'unknown-world')
    if (gate.isClosed) return this.denied(platform, 'cooldown')
    presses.set(worldId, (presses.get(worldId) ?? 0) + 1)
    try {
      const saved = await gate.run(() =>
        value === null
          ? adapter.deleteWorldRating(worldId, lease)
          : adapter.setWorldRating(worldId, value, lease)
      )
      if (!isLiveLease(lease)) return this.denied(platform, 'stale')
      cache.set(worldId, { value: saved, at: this.clock() })
      return { ok: true, value: saved }
    } catch (error) {
      return this.denied(platform, failureOf(error))
    }
  }

  /** Forget VRChat's cached rating at a sign-out, account change, or dead session. */
  clearPlatform(platform: Platform): void {
    this.sessions.clear(platform)
  }

  private async load(
    session: Session<WorldRatingAdapter, Memory>,
    worldId: string
  ): Promise<WorldRatingRead> {
    const { adapter, lease, presses, cache } = session
    const pressesBefore = presses.get(worldId)
    try {
      const value = await adapter.getWorldRating(worldId, lease)
      if (!isLiveLease(lease)) return this.denied('vrchat', 'stale')
      if (presses.get(worldId) !== pressesBefore) {
        const kept = this.fresh(session, worldId)
        return kept !== undefined ? { ok: true, value: kept } : this.denied('vrchat', 'stale')
      }
      cache.set(worldId, { value, at: this.clock() })
      return { ok: true, value }
    } catch (error) {
      return this.denied('vrchat', failureOf(error))
    }
  }

  private worldId(platform: Platform, worldRef: string): string | null {
    const worldId = this.options.resolveWorld(platform, worldRef)
    if (worldId === null || !isWorldId('vrchat', worldId)) return null
    return worldId
  }

  /** `undefined` is a miss. A cached `null` is a real "not rated" answer. */
  private fresh({ cache }: Memory, worldId: string): WorldRating | undefined {
    const hit = cache.get(worldId)
    return hit && this.clock() - hit.at < WORLD_RATING_CACHE_MS ? hit.value : undefined
  }

  private denied<R extends WorldRatingFailure | SetWorldRatingFailure>(
    platform: Platform,
    reason: R
  ): { ok: false; reason: R } {
    this.log('world rating denied', { platform, reason })
    return { ok: false, reason }
  }
}

function failureOf(error: unknown): WorldRatingFailure {
  if (error instanceof RequestCancelledError) return 'stale'
  return commonFailure(error) ?? 'failed'
}
