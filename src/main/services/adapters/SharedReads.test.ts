import { describe, expect, it, vi } from 'vitest'
import { SharedReads } from './SharedReads'

const FRESH_MS = 30_000

describe('SharedReads', () => {
  it('times the window from when the answer arrived, not when it was asked for', async () => {
    let now = 0
    const reads = new SharedReads(FRESH_MS, () => now)
    let answer!: (value: unknown) => void
    const load = vi
      .fn<() => Promise<unknown>>()
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue({ id: 'a' })
    const first = reads.shared('a', load)
    now = FRESH_MS * 2
    expect(reads.shared('a', load)).toBe(first)
    answer({ id: 'a' })
    await first
    now += FRESH_MS - 1
    expect(reads.shared('a', load)).toBe(first)
    expect(load).toHaveBeenCalledOnce()
    now += 1
    await reads.shared('a', load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('forgets its answers, and one that is still out, when told', async () => {
    const reads = new SharedReads<string>(FRESH_MS, () => 0)
    let answer!: (value: string) => void
    const load = vi
      .fn<() => Promise<string>>()
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue('after')
    const old = reads.shared('a', load)
    reads.clear()
    // Whoever asked before still gets their answer; nobody else does.
    await expect(reads.shared('a', load)).resolves.toBe('after')
    answer('before')
    await expect(old).resolves.toBe('before')
    await expect(reads.shared('a', load)).resolves.toBe('after')
    expect(load).toHaveBeenCalledTimes(2)
    reads.clear()
    await reads.shared('a', load)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('keeps no failed read', async () => {
    const reads = new SharedReads<string>(FRESH_MS, () => 0)
    await expect(reads.shared('a', () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    await expect(reads.shared('a', () => Promise.resolve('yes'))).resolves.toBe('yes')
  })
})
