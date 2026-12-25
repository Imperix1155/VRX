import { describe, expect, it, vi } from 'vitest'
import { WORLD_CACHE_TTL_MS } from '@shared/constants'
import { METADATA_NEGATIVE_TTL_MS } from '../MetadataResolver'
import { createWorldResolver } from './WorldResolver'
import { AuthError, RateLimitError } from '../errors'

const VALID_WORLD_RAW = {
  name: 'The Great Pug',
  thumbnailImageUrl: 'https://example.com/pug.jpg'
}

const VALID_WORLD_META = {
  name: 'The Great Pug',
  thumbnailUrl: 'https://example.com/pug.jpg'
}

describe('WorldResolver', () => {
  it('propagates a rate limit without caching a false metadata miss', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new RateLimitError(60_000))
      .mockResolvedValue(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher })
    await expect(resolver.resolve('wrld_limited')).rejects.toBeInstanceOf(RateLimitError)
    expect(resolver.peek('wrld_limited')).toBeUndefined()
    await expect(resolver.resolve('wrld_limited')).resolves.toEqual(VALID_WORLD_META)
  })
  // ── Valid response ───────────────────────────────────────────────────────────

  it('returns typed WorldMeta for a valid API response', async () => {
    const fetcher = vi.fn().mockResolvedValue(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher })
    expect(await resolver.resolve('wrld_abc')).toEqual(VALID_WORLD_META)
  })

  it('maps thumbnailImageUrl to thumbnailUrl', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ...VALID_WORLD_RAW,
      thumbnailImageUrl: 'https://cdn.example.com/img.png'
    })
    const resolver = createWorldResolver({ fetcher })
    const result = await resolver.resolve('wrld_abc')
    expect(result?.thumbnailUrl).toBe('https://cdn.example.com/img.png')
  })

  it('returns null thumbnailUrl when thumbnailImageUrl is absent from response', async () => {
    const fetcher = vi.fn().mockResolvedValue({ name: 'Empty World', capacity: 5 })
    const resolver = createWorldResolver({ fetcher })
    const result = await resolver.resolve('wrld_abc')
    expect(result?.thumbnailUrl).toBeNull()
  })

  // ── Cache hit within TTL ─────────────────────────────────────────────────────

  it('calls fetcher only once when the same worldId is resolved twice within TTL', async () => {
    const fetcher = vi.fn().mockResolvedValue(VALID_WORLD_RAW)
    const clock = vi.fn().mockReturnValue(1_000_000)
    const resolver = createWorldResolver({ fetcher, clock })

    const first = await resolver.resolve('wrld_abc')
    const second = await resolver.resolve('wrld_abc')

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(second).toEqual(first)
  })

  it('peek returns only fresh cached metadata without fetching', async () => {
    let now = 1_000
    const fetcher = vi.fn().mockResolvedValue(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher, clock: () => now })

    expect(resolver.peek('wrld_abc')).toBeUndefined()
    await resolver.resolve('wrld_abc')
    expect(resolver.peek('wrld_abc')).toEqual(VALID_WORLD_META)
    expect(fetcher).toHaveBeenCalledOnce()

    now += WORLD_CACHE_TTL_MS
    expect(resolver.peek('wrld_abc')).toBeUndefined()
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('clear drops an account-scoped negative cache entry', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ totally: 'wrong' })
      .mockResolvedValueOnce(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher })

    expect(await resolver.resolve('wrld_abc')).toBeNull()
    resolver.clear()

    await expect(resolver.resolve('wrld_abc')).resolves.toEqual(VALID_WORLD_META)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('does not let a pre-clear response overwrite the replacement generation cache', async () => {
    let releaseOld!: (value: unknown) => void
    const oldResponse = new Promise<unknown>((resolve) => {
      releaseOld = resolve
    })
    const replacementRaw = {
      ...VALID_WORLD_RAW,
      name: 'Replacement Account World'
    }
    const fetcher = vi.fn().mockReturnValueOnce(oldResponse).mockResolvedValueOnce(replacementRaw)
    const resolver = createWorldResolver({ fetcher })

    const oldResolve = resolver.resolve('wrld_abc')
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    resolver.clear()
    await expect(resolver.resolve('wrld_abc')).resolves.toMatchObject({
      name: 'Replacement Account World'
    })

    releaseOld({ ...VALID_WORLD_RAW, name: 'Old Account World' })
    await expect(oldResolve).resolves.toMatchObject({ name: 'Old Account World' })
    expect(resolver.peek('wrld_abc')).toMatchObject({ name: 'Replacement Account World' })
  })

  // ── Cache expiry (clock advancing past TTL) ──────────────────────────────────

  async function resolveWithAdvancedClock(advance: number): Promise<number> {
    let now = 0
    const clock = (): number => now
    const fetcher = vi.fn().mockResolvedValue(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher, clock })

    await resolver.resolve('wrld_abc')
    now += advance
    await resolver.resolve('wrld_abc')
    return fetcher.mock.calls.length
  }

  it('re-fetches after the TTL has elapsed', async () => {
    expect(await resolveWithAdvancedClock(WORLD_CACHE_TTL_MS + 1)).toBe(2)
  })

  it('re-fetches when clock advances exactly to the TTL boundary (strict < comparison)', async () => {
    // At exactly TTL ms elapsed, the entry is expired (strict <, not <=)
    expect(await resolveWithAdvancedClock(WORLD_CACHE_TTL_MS)).toBe(2)
  })

  // ── Different worldIds get separate cache entries ────────────────────────────

  it('fetches independently for different worldIds', async () => {
    const fetcher = vi.fn().mockResolvedValue(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher })

    await resolver.resolve('wrld_abc')
    await resolver.resolve('wrld_xyz')

    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenCalledWith('wrld_abc')
    expect(fetcher).toHaveBeenCalledWith('wrld_xyz')
  })

  // ── Unknown / garbage response → null, not a throw ──────────────────────────

  it('returns null for a completely garbage response shape', async () => {
    const fetcher = vi.fn().mockResolvedValue({ totally: 'wrong' })
    const resolver = createWorldResolver({ fetcher })
    expect(await resolver.resolve('wrld_abc')).toBeNull()
  })

  it('returns null when the fetcher resolves with null (deleted/unknown world)', async () => {
    const fetcher = vi.fn().mockResolvedValue(null)
    const resolver = createWorldResolver({ fetcher })
    expect(await resolver.resolve('wrld_abc')).toBeNull()
  })

  it('returns null when the fetcher resolves with a non-object primitive', async () => {
    const fetcher = vi.fn().mockResolvedValue(42)
    const resolver = createWorldResolver({ fetcher })
    expect(await resolver.resolve('wrld_abc')).toBeNull()
  })

  // ── Fetcher errors → null, not a throw ──────────────────────────────────────

  it('returns null (does not throw) when the fetcher rejects', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('404 not found'))
    const resolver = createWorldResolver({ fetcher })
    expect(await resolver.resolve('wrld_abc')).toBeNull()
  })

  it('RETHROWS an AuthError (dead session) instead of degrading to null (VRX-197, Codex)', async () => {
    // A dead cookie mid-enrichment must propagate so VrcAdapter.getFriends can
    // emit auth-invalidated — unlike every other failure, which degrades to null.
    const fetcher = vi.fn().mockRejectedValue(new AuthError('session expired'))
    const resolver = createWorldResolver({ fetcher })
    await expect(resolver.resolve('wrld_abc')).rejects.toBeInstanceOf(AuthError)
  })

  it('negative-caches a garbage response shape and retries only after the TTL', async () => {
    let now = 0
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ totally: 'wrong' })
      .mockResolvedValueOnce(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher, clock: () => now })

    expect(await resolver.resolve('wrld_abc')).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)

    now = METADATA_NEGATIVE_TTL_MS - 1
    expect(await resolver.resolve('wrld_abc')).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)

    now = METADATA_NEGATIVE_TTL_MS
    expect(await resolver.resolve('wrld_abc')).toEqual(VALID_WORLD_META)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('peek returns null for a negative-cached failure within the TTL', async () => {
    let now = 0
    const fetcher = vi.fn().mockResolvedValue({ totally: 'wrong' })
    const resolver = createWorldResolver({ fetcher, clock: () => now })

    await resolver.resolve('wrld_abc')
    expect(resolver.peek('wrld_abc')).toBeNull()

    now = METADATA_NEGATIVE_TTL_MS
    expect(resolver.peek('wrld_abc')).toBeUndefined()
  })

  it('knows the last answer until a newer one, also while it is due to be asked again', async () => {
    let now = 0
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(VALID_WORLD_RAW)
      .mockRejectedValueOnce(new Error('404 not found'))
    const resolver = createWorldResolver({ fetcher, clock: () => now })
    expect(resolver.known(null)).toBeNull()
    expect(resolver.known('wrld_abc')).toBeNull()

    await resolver.resolve('wrld_abc')
    now = WORLD_CACHE_TTL_MS
    expect(resolver.peek('wrld_abc')).toBeUndefined()
    expect(resolver.known('wrld_abc')).toEqual(VALID_WORLD_META)

    await resolver.resolve('wrld_abc')
    expect(resolver.known('wrld_abc')).toBeNull()
  })

  it('caches a null result for the negative TTL, then retries', async () => {
    let now = 0
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('404 not found')) // first: failure → null
      .mockResolvedValueOnce(VALID_WORLD_RAW) // second: valid, after TTL

    const resolver = createWorldResolver({ fetcher, clock: () => now })

    const first = await resolver.resolve('wrld_abc')
    expect(first).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)

    // Within the negative window the cached null is returned without a fetch.
    now = METADATA_NEGATIVE_TTL_MS - 1
    const second = await resolver.resolve('wrld_abc')
    expect(second).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(1)

    // After the window expires the next call retries.
    now = METADATA_NEGATIVE_TTL_MS
    const third = await resolver.resolve('wrld_abc')
    expect(third).toEqual(VALID_WORLD_META)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('degrades a garbage thumbnailImageUrl (wrong type) to null, keeping the name', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ...VALID_WORLD_RAW, thumbnailImageUrl: 42 })
    const resolver = createWorldResolver({ fetcher })
    const result = await resolver.resolve('wrld_abc')
    expect(result?.name).toBe('The Great Pug')
    expect(result?.thumbnailUrl).toBeNull()
  })

  it('still returns null when name is missing (the one critical field)', async () => {
    const fetcher = vi.fn().mockResolvedValue({ thumbnailImageUrl: 'x.jpg' })
    const resolver = createWorldResolver({ fetcher })
    expect(await resolver.resolve('wrld_abc')).toBeNull()
  })
})

describe('WorldResolver cache bound', () => {
  it('evicts the oldest entry once the cache is full', async () => {
    const fetcher = vi.fn().mockResolvedValue(VALID_WORLD_RAW)
    const resolver = createWorldResolver({ fetcher, maxEntries: 2 })
    await resolver.resolve('wrld_a')
    await resolver.resolve('wrld_b')
    await resolver.resolve('wrld_c')
    expect(resolver.peek('wrld_a')).toBeUndefined()
    expect(resolver.peek('wrld_b')).toEqual(VALID_WORLD_META)
    expect(resolver.peek('wrld_c')).toEqual(VALID_WORLD_META)
  })
})

describe('WorldResolver stored entries', () => {
  const meta = { name: 'The Grid', thumbnailUrl: null }

  it('seeds unexpired entries without fetching or notifying, and never overwrites', async () => {
    let now = 1000
    const fetcher = vi.fn().mockResolvedValue({ name: 'Fetched' })
    const onChange = vi.fn()
    const resolver = createWorldResolver({ fetcher, clock: () => now, onChange })
    await resolver.resolve('wrld_live')
    onChange.mockClear()
    resolver.seed([
      { id: 'wrld_seed', meta, expiresAt: now + 10 },
      { id: 'wrld_old', meta, expiresAt: now },
      { id: 'wrld_future', meta, expiresAt: now + WORLD_CACHE_TTL_MS + 1 },
      { id: 'wrld_live', meta, expiresAt: now + 10 }
    ])
    expect(resolver.peek('wrld_seed')).toEqual(meta)
    expect(resolver.peek('wrld_old')).toBeUndefined()
    expect(resolver.peek('wrld_future')).toBeUndefined()
    expect(resolver.peek('wrld_live')?.name).toBe('Fetched')
    expect(onChange).not.toHaveBeenCalled()
    now += 10
    expect(resolver.peek('wrld_seed')).toBeUndefined()
  })

  it('snapshots only unexpired successes and notifies on each new success', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ name: 'Good' })
      .mockRejectedValueOnce(new Error('gone'))
    const onChange = vi.fn()
    const resolver = createWorldResolver({ fetcher, clock: () => 0, onChange })
    await resolver.resolve('wrld_good')
    await resolver.resolve('wrld_gone')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(resolver.snapshot()).toEqual([
      {
        id: 'wrld_good',
        meta: { name: 'Good', thumbnailUrl: null },
        expiresAt: WORLD_CACHE_TTL_MS
      }
    ])
    resolver.clear()
    expect(resolver.snapshot()).toEqual([])
  })
})
