import { describe, expect, it } from 'vitest'
import { AuthError, RateLimitError } from './errors'
import { MetadataResolver, resolveAll } from './MetadataResolver'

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
