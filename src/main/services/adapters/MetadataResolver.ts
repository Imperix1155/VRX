import { AuthError, RateLimitError, RequestCancelledError, RequestQueueFullError } from './errors'

/**
 * How long a failed lookup is remembered: long enough that a deleted or private
 * place isn't asked for on every live event, short enough that a blip heals.
 */
export const METADATA_NEGATIVE_TTL_MS = 60_000

/** Most lookups one resolver keeps, so a long session can't grow it forever. */
export const METADATA_CACHE_MAX = 512

export interface MetadataSnapshotEntry<T> {
  id: string
  meta: T
  expiresAt: number
}

export interface MetadataResolverOptions<T> {
  /** Ask the platform for one, or null when the answer holds nothing usable. */
  fetch: (id: string) => Promise<T | null>
  ttlMs: number
  negativeTtlMs?: number
  maxEntries?: number
  clock?: () => number
  /** Called after a successful lookup is cached. */
  onChange?: () => void
  /** Cache a 403 like any failure, but also throw it: ChilloutVR confirms its session on one. */
  rethrowForbidden?: boolean
}

/** Failures that say nothing about the thing asked for, so they are never cached. */
function isAboutTheRequest(error: unknown): boolean {
  return (
    error instanceof AuthError ||
    error instanceof RateLimitError ||
    error instanceof RequestCancelledError ||
    error instanceof RequestQueueFullError
  )
}

/**
 * Names and pictures by id (a world, a group, an instance), cached for one
 * account. Lookups of the same id share one request. A failed or unusable
 * answer is a cached `null`; a dead session, a rate limit and a cancelled
 * request are thrown instead, so the adapter can act on them. A 403 is a
 * denial of that one id on a live session, so it counts as a failed lookup.
 */
export class MetadataResolver<T> {
  private readonly clock: () => number
  private readonly negativeTtlMs: number
  private readonly maxEntries: number
  private readonly cache = new Map<string, { value: T | null; expiresAt: number }>()
  private readonly inFlight = new Map<string, Promise<T | null>>()
  private generation = 0

  constructor(private readonly options: MetadataResolverOptions<T>) {
    this.clock = options.clock ?? Date.now
    this.negativeTtlMs = options.negativeTtlMs ?? METADATA_NEGATIVE_TTL_MS
    this.maxEntries = options.maxEntries ?? METADATA_CACHE_MAX
  }

  /**
   * What the last lookup found, to show: also when it is due to be looked up
   * again, so a name never blinks. `null` when there is none, or it failed.
   */
  known(id: string | null): T | null {
    return (id === null ? undefined : this.cache.get(id))?.value ?? null
  }

  /** The cached answer: `undefined` when it is to be looked up, `null` for a failed lookup. */
  peek(id: string | null): T | null | undefined {
    const cached = id === null ? undefined : this.cache.get(id)
    return cached !== undefined && cached.expiresAt > this.clock() ? cached.value : undefined
  }

  resolve(id: string): Promise<T | null> {
    const cached = this.peek(id)
    if (cached !== undefined) return Promise.resolve(cached)
    const pending = this.inFlight.get(id)
    if (pending) return pending
    const request = this.fetchAndCache(id).finally(() => {
      if (this.inFlight.get(id) === request) this.inFlight.delete(id)
    })
    this.inFlight.set(id, request)
    return request
  }

  /**
   * Forget the account's entries. A request started before still answers its own
   * caller, but never writes into the next account's cache.
   */
  clear(): void {
    this.generation += 1
    this.cache.clear()
    this.inFlight.clear()
  }

  /** Unexpired successful entries, oldest first (for the launch-to-launch store). */
  snapshot(): MetadataSnapshotEntry<T>[] {
    const now = this.clock()
    return [...this.cache].flatMap(([id, { value, expiresAt }]) =>
      value !== null && expiresAt > now ? [{ id, meta: value, expiresAt }] : []
    )
  }

  /**
   * Adopt stored entries for the current account. Unexpired entries only, and
   * never over an entry this session already has. Does not notify `onChange`.
   */
  seed(entries: readonly MetadataSnapshotEntry<T>[]): void {
    const now = this.clock()
    for (const { id, meta, expiresAt } of entries) {
      if (expiresAt <= now || expiresAt > now + this.options.ttlMs || this.cache.has(id)) continue
      this.store(id, meta, expiresAt)
    }
  }

  private async fetchAndCache(id: string): Promise<T | null> {
    const { generation } = this
    let value: T | null = null
    let forbidden: AuthError | undefined
    try {
      value = await this.options.fetch(id)
    } catch (error) {
      const denied = error instanceof AuthError && error.status === 403
      if (isAboutTheRequest(error) && !denied) throw error
      if (denied && this.options.rethrowForbidden) forbidden = error
    }
    if (generation === this.generation) {
      const ttlMs = value === null ? this.negativeTtlMs : this.options.ttlMs
      this.store(id, value, this.clock() + ttlMs)
      if (value !== null) this.options.onChange?.()
    }
    if (forbidden !== undefined) throw forbidden
    return value
  }

  /** At the ceiling: drop the expired entries, then the oldest until one fits. */
  private store(id: string, value: T | null, expiresAt: number): void {
    if (this.cache.size >= this.maxEntries && !this.cache.has(id)) {
      const now = this.clock()
      for (const [key, existing] of this.cache) {
        if (existing.expiresAt <= now) this.cache.delete(key)
      }
      for (const oldest of this.cache.keys()) {
        if (this.cache.size < this.maxEntries) break
        this.cache.delete(oldest)
      }
    }
    this.cache.set(id, { value, expiresAt })
  }
}

/**
 * Look up a batch of ids, at most `concurrency` at a time, telling `onResolved`
 * each answer as it arrives. Repeated and missing ids are dropped, and so is a
 * failed lookup (`null`). `canContinue` is asked before every lookup. The first
 * thrown error stops the batch and is thrown once the running lookups settle;
 * `onFailure` hears about each at once.
 */
export async function resolveAll<T>(
  ids: ReadonlyArray<string | null | undefined>,
  resolver: Pick<MetadataResolver<T>, 'resolve'>,
  options: {
    concurrency: number
    onResolved: (id: string, meta: T) => void
    canContinue: () => boolean
    onFailure: (error: unknown) => void
  }
): Promise<void> {
  const waiting = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  const failures: unknown[] = []
  async function worker(): Promise<void> {
    while (failures.length === 0 && options.canContinue()) {
      const id = waiting.shift()
      if (id === undefined) return
      try {
        const meta = await resolver.resolve(id)
        if (meta !== null) options.onResolved(id, meta)
      } catch (error) {
        failures.push(error)
        options.onFailure(error)
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(options.concurrency, waiting.length) }, () => worker())
  )
  if (failures.length > 0) throw failures[0]
}
