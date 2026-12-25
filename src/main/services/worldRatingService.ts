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
import { SessionStates, type SessionState } from './sessionStates'
import { WriteGate } from './writePacing'
import { isWorldId } from '@shared/platformIds'

type WorldRatingLog = (
  message: 'world rating denied',
  meta: { platform: Platform; reason: WorldRatingFailure | SetWorldRatingFailure }
) => void

export interface WorldRatingServiceOptions {
  adapters: ReadonlyMap<Platform, WorldRatingAdapter>
  /** The world ID behind an Explore reference main issued (`ExploreService.worldIdFor`). */
  resolveWorld: (platform: Platform, worldRef: string) => string | null
  clock?: () => number
  log?: WorldRatingLog
}

interface PlatformState extends SessionState {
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
  private readonly sessions: SessionStates<WorldRatingAdapter, PlatformState>
  private readonly clock: () => number
  private readonly log: WorldRatingLog

  constructor(private readonly options: WorldRatingServiceOptions) {
    this.sessions = new SessionStates(options.adapters, (lease) => ({
      lease,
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
    const session = this.sessions.open(platform)
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, state } = session
    const worldId = this.worldId(platform, worldRef)
    if (worldId === null) return this.denied(platform, 'unknown-world')
    const fresh = this.fresh(state, worldId)
    if (fresh !== undefined) return { ok: true, value: fresh }
    let read = state.reads.get(worldId)
    if (read === undefined) {
      read = this.load(adapter, state, worldId).finally(() => state.reads.delete(worldId))
      state.reads.set(worldId, read)
    }
    return read
  }

  async setWorldRating(
    platform: Platform,
    worldRef: string,
    value: WorldRating
  ): Promise<SetWorldRatingResult> {
    if (platform !== 'vrchat') return this.denied(platform, 'not-vrchat')
    const session = this.sessions.open(platform)
    if (!session) return this.denied(platform, 'not-authenticated')
    const { adapter, state } = session
    const worldId = this.worldId(platform, worldRef)
    if (worldId === null) return this.denied(platform, 'unknown-world')
    if (state.gate.isClosed) return this.denied(platform, 'cooldown')
    state.presses.set(worldId, (state.presses.get(worldId) ?? 0) + 1)
    try {
      const saved = await state.gate.run(() =>
        value === null
          ? adapter.deleteWorldRating(worldId, state.lease)
          : adapter.setWorldRating(worldId, value, state.lease)
      )
      if (!this.sessions.holds(platform, state)) return this.denied(platform, 'stale')
      state.cache.set(worldId, { value: saved, at: this.clock() })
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
    adapter: WorldRatingAdapter,
    state: PlatformState,
    worldId: string
  ): Promise<WorldRatingRead> {
    const pressesBefore = state.presses.get(worldId)
    try {
      const value = await adapter.getWorldRating(worldId, state.lease)
      if (!this.sessions.holds('vrchat', state)) return this.denied('vrchat', 'stale')
      if (state.presses.get(worldId) !== pressesBefore) {
        const kept = this.fresh(state, worldId)
        return kept !== undefined ? { ok: true, value: kept } : this.denied('vrchat', 'stale')
      }
      state.cache.set(worldId, { value, at: this.clock() })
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
  private fresh(state: PlatformState, worldId: string): WorldRating | undefined {
    const hit = state.cache.get(worldId)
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
