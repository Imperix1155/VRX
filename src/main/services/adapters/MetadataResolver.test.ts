import { describe, expect, it, vi } from 'vitest'
import { AuthError, RateLimitError, RequestCancelledError, RequestQueueFullError } from './errors'
import {
  METADATA_NEGATIVE_TTL_MS,
  MetadataResolver,
  resolveAll,
  type MetadataResolverOptions
} from './MetadataResolver'

interface Name {
  name: string
}

function named(fetch: (id: string) => Promise<Name | null>): MetadataResolver<Name> {
  return new MetadataResolver({ ttlMs: 60_000, fetch })
}

function options(
  onResolved: (id: string, meta: Name) => void = () => undefined
): Parameters<typeof resolveAll<Name>>[2] {
  return { concurrency: 10, onResolved, canContinue: () => true, onFailure: () => undefined }
}

/** A resolver with its clock in hand, that asks `fetch` and keeps an answer for a second. */
function setup(options: Partial<MetadataResolverOptions<Name>> = {}): {
  fetch: ReturnType<typeof vi.fn<(id: string) => Promise<Name | null>>>
  resolver: MetadataResolver<Name>
  wait: (ms: number) => void
} {
  let now = 1_000_000
  const fetch = vi.fn(async (id: string): Promise<Name | null> => ({ name: id }))
  return {
    fetch,
    resolver: new MetadataResolver({ ttlMs: 1_000, fetch, clock: () => now, ...options }),
    wait: (ms) => {
      now += ms
    }
  }
}

describe('MetadataResolver', () => {
  it('asks for each id once, and again when its time is up', async () => {
    const { resolver, fetch, wait } = setup()
    expect(resolver.peek('a')).toBeUndefined()
    await expect(resolver.resolve('a')).resolves.toEqual({ name: 'a' })
    await resolver.resolve('b')
    wait(999)
    await expect(resolver.resolve('a')).resolves.toEqual({ name: 'a' })
    expect(resolver.peek('a')).toEqual({ name: 'a' })
    expect(fetch.mock.calls).toEqual([['a'], ['b']])
    wait(1)
    expect(resolver.peek('a')).toBeUndefined()
    await resolver.resolve('a')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('asks once for everyone who wants the same id at the same time', async () => {
    const { resolver, fetch } = setup()
    const both = await Promise.all([resolver.resolve('a'), resolver.resolve('a')])
    expect(both).toEqual([{ name: 'a' }, { name: 'a' }])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('knows the last answer until the next one, also when its time is up', async () => {
    const { resolver, fetch, wait } = setup()
    expect(resolver.known(null)).toBeNull()
    expect(resolver.known('a')).toBeNull()
    await resolver.resolve('a')
    wait(1_000)
    expect(resolver.known('a')).toEqual({ name: 'a' })
    fetch.mockResolvedValueOnce(null)
    await resolver.resolve('a')
    expect(resolver.known('a')).toBeNull()
  })

  it.each([
    ['the answer holds nothing usable', async (): Promise<null> => null],
    [
      'it fails',
      async (): Promise<never> => {
        throw new Error('404')
      }
    ]
  ])('asks again a minute later when %s', async (_why, answer) => {
    const { resolver, fetch, wait } = setup()
    fetch.mockImplementationOnce(answer)
    await expect(resolver.resolve('a')).resolves.toBeNull()
    expect(resolver.peek('a')).toBeNull()
    wait(METADATA_NEGATIVE_TTL_MS - 1)
    await expect(resolver.resolve('a')).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
    wait(1)
    await expect(resolver.resolve('a')).resolves.toEqual({ name: 'a' })
  })

  it.each([
    ['a dead session', new AuthError('expired', 401)],
    ['a slow-down', new RateLimitError(60_000)],
    ['a cancelled request', new RequestCancelledError()],
    ['a full queue', new RequestQueueFullError()]
  ])('hands on %s, which says nothing about the id', async (_what, error) => {
    const { resolver, fetch } = setup()
    fetch.mockRejectedValueOnce(error)
    await expect(resolver.resolve('a')).rejects.toBe(error)
    expect(resolver.peek('a')).toBeUndefined()
    await expect(resolver.resolve('a')).resolves.toEqual({ name: 'a' })
  })

  it('takes a 403 for a failed lookup, and says so once where that is wanted', async () => {
    const denied = new AuthError('Forbidden', 403)
    const quiet = setup()
    quiet.fetch.mockRejectedValue(denied)
    await expect(quiet.resolver.resolve('a')).resolves.toBeNull()

    const { resolver, fetch } = setup({ rethrowForbidden: true })
    fetch.mockRejectedValue(denied)
    await expect(resolver.resolve('a')).rejects.toBe(denied)
    await expect(resolver.resolve('a')).resolves.toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('keeps nothing of the account before, nor an answer that comes late for it', async () => {
    const { resolver, fetch } = setup()
    const late = Promise.withResolvers<Name>()
    fetch.mockResolvedValueOnce(null).mockReturnValueOnce(late.promise)
    await resolver.resolve('failed')
    const before = resolver.resolve('a')
    resolver.clear()
    expect(resolver.peek('failed')).toBeUndefined()
    await expect(resolver.resolve('a')).resolves.toEqual({ name: 'a' })
    late.resolve({ name: 'as the account before saw it' })
    await expect(before).resolves.toEqual({ name: 'as the account before saw it' })
    expect(resolver.peek('a')).toEqual({ name: 'a' })
  })

  it('lets the oldest answer go for a new one', async () => {
    const { resolver, wait } = setup({ maxEntries: 2 })
    await resolver.resolve('a')
    await resolver.resolve('b')
    wait(1_000)
    // Asked again, `a` is the newer of the two.
    await resolver.resolve('a')
    await resolver.resolve('c')
    expect(['a', 'b', 'c'].map((id) => resolver.known(id)?.name)).toEqual(['a', undefined, 'c'])
  })

  it('hands its answers on to the next launch, where one past its time still shows', async () => {
    const onChange = vi.fn()
    const first = setup({ onChange })
    first.fetch.mockResolvedValueOnce(null)
    await first.resolver.resolve('failed')
    expect(onChange).not.toHaveBeenCalled()
    await first.resolver.resolve('old')
    first.wait(500)
    await first.resolver.resolve('young')
    expect(onChange).toHaveBeenCalledTimes(2)
    const saved = first.resolver.snapshot()
    expect(saved.map(({ id }) => id)).toEqual(['old', 'young'])

    const next = setup({ onChange })
    next.wait(1_200)
    next.fetch.mockResolvedValueOnce({ name: 'asked already' })
    await next.resolver.resolve('young')
    onChange.mockClear()
    next.resolver.seed(saved)
    expect(next.resolver.known('young')).toEqual({ name: 'asked already' })
    expect(next.resolver.peek('old')).toBeUndefined()
    expect(next.resolver.known('old')).toEqual({ name: 'old' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('looks up again in time what was saved while the clock was ahead', () => {
    const { resolver, wait } = setup()
    resolver.seed([{ id: 'a', meta: { name: 'a' }, expiresAt: Number.MAX_SAFE_INTEGER }])
    expect(resolver.peek('a')).toEqual({ name: 'a' })
    wait(1_000)
    expect(resolver.peek('a')).toBeUndefined()
  })
})

describe('resolveAll', () => {
  it('drops missing and repeated ids, and says nothing for a failed lookup', async () => {
    const calls: string[] = []
    const resolver = named(async (id) => {
      calls.push(id)
      return id === 'private' ? null : { name: id }
    })
    const resolved: string[] = []
    await resolveAll(
      [null, undefined, '', 'a', 'a', 'private', 'b'],
      resolver,
      options((id) => resolved.push(id))
    )
    expect(calls).toEqual(['a', 'private', 'b'])
    expect(resolved).toEqual(['a', 'b'])
  })

  it('keeps going after one id answers 403', async () => {
    const resolver = named(async (id) => {
      if (id === 'private') throw new AuthError('Forbidden', 403)
      return { name: id }
    })
    const resolved: string[] = []
    await resolveAll(['private', 'a', 'b'], resolver, {
      ...options((id) => resolved.push(id)),
      concurrency: 1
    })
    expect(resolved).toEqual(['a', 'b'])
  })

  it('reports each answer without waiting for the batch', async () => {
    let releaseSlow!: (value: Name) => void
    const slow = new Promise<Name>((resolve) => {
      releaseSlow = resolve
    })
    const resolver = named(async (id) => (id === 'slow' ? slow : { name: id }))
    const resolved: string[] = []
    let settled = false
    const batch = resolveAll(
      ['slow', 'fast'],
      resolver,
      options((id) => resolved.push(id))
    ).then(() => {
      settled = true
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(resolved).toEqual(['fast'])
    expect(settled).toBe(false)

    releaseSlow({ name: 'slow' })
    await batch
    expect(resolved).toEqual(['fast', 'slow'])
  })

  it('stops before the next resolve when its continuation guard expires', async () => {
    let releaseFirst!: () => void
    let markFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const calls: string[] = []
    const resolver = named(async (groupId) => {
      calls.push(groupId)
      if (groupId === 'grp_first') {
        markFirstStarted()
        await firstHeld
      }
      return { name: groupId }
    })
    let canContinue = true

    const resolved: string[] = []
    const batch = resolveAll(['grp_first', 'grp_second'], resolver, {
      ...options((id) => resolved.push(id)),
      concurrency: 1,
      canContinue: () => canContinue
    })
    await firstStarted
    canContinue = false
    releaseFirst()

    await batch
    expect(resolved).toEqual(['grp_first'])
    expect(calls).toEqual(['grp_first'])
  })

  it('reports active failures while stopping a failed batch permanently', async () => {
    let releaseSlow!: () => void
    const slow = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    let releaseRateLimit!: () => void
    const rateLimitGate = new Promise<void>((resolve) => {
      releaseRateLimit = resolve
    })
    let releaseAuth!: () => void
    const authGate = new Promise<void>((resolve) => {
      releaseAuth = resolve
    })
    const rateLimit = new RateLimitError(1)
    const auth = new AuthError('Session expired', 401)
    const calls: string[] = []
    let active = 0
    let peakActive = 0
    let canContinue = true
    const resolver = named(async (groupId) => {
      calls.push(groupId)
      active += 1
      peakActive = Math.max(peakActive, active)
      try {
        if (groupId === 'grp_slow') {
          await slow
          return { name: 'Slow Group' }
        }
        if (groupId === 'grp_rate_limited') {
          await rateLimitGate
          canContinue = false
          throw rateLimit
        }
        if (groupId === 'grp_auth') {
          await authGate
          throw auth
        }
        return { name: 'Untouched Group' }
      } finally {
        active -= 1
      }
    })
    const failures: unknown[] = []
    let settled = false
    const batch = resolveAll(
      ['grp_slow', 'grp_rate_limited', 'grp_auth', 'grp_untouched'],
      resolver,
      {
        ...options(),
        concurrency: 3,
        canContinue: () => canContinue,
        onFailure: (error) => failures.push(error)
      }
    )
    const outcome = batch.then(
      () => {
        settled = true
        return new Error('Expected rate-limit failure')
      },
      (error: unknown) => {
        settled = true
        return error
      }
    )

    await new Promise((resolve) => setTimeout(resolve, 0))

    releaseRateLimit()
    await new Promise((resolve) => setTimeout(resolve, 0))
    releaseAuth()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const settledBeforeRelease = settled
    const failuresBeforeRelease = [...failures]

    canContinue = true
    releaseSlow()

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual(['grp_slow', 'grp_rate_limited', 'grp_auth'])
    expect(settledBeforeRelease).toBe(false)
    expect(failuresBeforeRelease).toEqual([rateLimit, auth])
    expect(peakActive).toBeLessThanOrEqual(3)
    expect(await outcome).toBe(rateLimit)
    expect(peakActive).toBe(3)
    expect(settled).toBe(true)
  })
})
