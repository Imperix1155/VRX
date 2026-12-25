import { describe, expect, it, vi } from 'vitest'
import { AuthError, RateLimitError, RequestCancelledError, RequestsPausedError } from './errors'
import { Lookups, LOOKUPS_MAX, NO_ANSWER_MS } from './Lookups'

const FRESH_MS = 100 * NO_ANSWER_MS

interface Setup {
  lookups: Lookups<string>
  /** What was asked for so far. */
  asked: string[]
  /** Answers the oldest question about `id`, an error included. */
  answer: (id: string, value: string | null | Error) => Promise<void>
  heard: [id: string, value: string | null][]
  wait: (ms: number) => void
}

function setup(): Setup {
  let now = 1_000_000
  const asked: string[] = []
  const heard: Setup['heard'] = []
  const out = new Map<string, PromiseWithResolvers<string | null>[]>()
  const fetch = (id: string): Promise<string | null> => {
    const question = Promise.withResolvers<string | null>()
    asked.push(id)
    out.set(id, [...(out.get(id) ?? []), question])
    return question.promise
  }
  const onAnswer = (id: string, value: string | null): void => void heard.push([id, value])
  return {
    lookups: new Lookups({ fetch, freshMs: FRESH_MS, onAnswer, clock: () => now }),
    asked,
    heard,
    answer: async (id, value) => {
      const question = out.get(id)!.shift()!
      if (value instanceof Error) question.reject(value)
      else question.resolve(value)
      await new Promise((resolve) => setImmediate(resolve))
    },
    wait: (ms) => {
      now += ms
    }
  }
}

describe('Lookups', () => {
  it('ask for each id once, and again when its answer is due', async () => {
    const { lookups, asked, answer, heard, wait } = setup()
    lookups.want(['a', null, 'a'])
    lookups.want(['a'])
    expect(asked).toEqual(['a'])
    expect(lookups.peek('a')).toBeUndefined()
    await answer('a', 'Ada')
    expect(heard).toEqual([['a', 'Ada']])
    expect(lookups.known('a')).toBe('Ada')
    wait(FRESH_MS - 1)
    lookups.want(['a'])
    expect(asked).toHaveLength(1)
    wait(1)
    lookups.want(['a'])
    expect(asked).toHaveLength(2)
  })

  it('show the last answer until the next one says otherwise', async () => {
    const { lookups, answer, heard, wait } = setup()
    expect(lookups.known(null)).toBeNull()
    expect(lookups.known('a')).toBeNull()
    lookups.want(['a'])
    await answer('a', 'Ada')
    wait(FRESH_MS)
    lookups.want(['a'])
    expect(lookups.peek('a')).toBeUndefined()
    expect(lookups.known('a')).toBe('Ada')
    await answer('a', null)
    expect(lookups.known('a')).toBeNull()
    expect(heard.at(-1)).toEqual(['a', null])
  })

  it.each([
    ['says nothing', null],
    ['fails', new Error('404')],
    ['is refused for this one', new AuthError(403)]
  ])('ask again a minute after a lookup that %s', async (_, answered) => {
    const { lookups, asked, answer, heard, wait } = setup()
    lookups.want(['a'])
    await answer('a', answered)
    expect(lookups.peek('a')).toBeNull()
    expect(heard).toEqual([])
    wait(NO_ANSWER_MS - 1)
    lookups.want(['a'])
    expect(asked).toHaveLength(1)
    wait(1)
    lookups.want(['a'])
    expect(asked).toHaveLength(2)
  })

  it.each([
    new AuthError(401),
    new RateLimitError('slow down'),
    new RequestsPausedError(),
    new RequestCancelledError()
  ])('stop while VRX may not ask, and go on when something is wanted again (%#)', async (error) => {
    const { lookups, asked, answer } = setup()
    lookups.want(['a', 'b', 'c', 'd', 'e'])
    expect(asked).toEqual(['a', 'b', 'c', 'd'])
    await answer('a', error)
    expect(lookups.peek('a')).toBeUndefined()
    expect(asked).toHaveLength(4)
    lookups.want([])
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'a'])
    await answer('b', 'B')
    expect(asked.at(-1)).toBe('e')
  })

  it('are four at once, what is wanted last first', async () => {
    const { lookups, asked, answer } = setup()
    lookups.want(['1', '2', '3', '4', 'old', 'older'])
    lookups.want(['new', 'old'])
    expect(asked).toEqual(['1', '2', '3', '4'])
    for (const id of ['1', '2', '3']) await answer(id, id)
    expect(asked.slice(4)).toEqual(['new', 'old', 'older'])
  })

  it('keep nothing of the account before, nor an answer that comes late for it', async () => {
    const { lookups, asked, answer, heard } = setup()
    lookups.want(['known', 'late', '3', '4', 'waiting'])
    await answer('known', 'K')
    heard.length = 0
    lookups.reset()
    expect(lookups.known('known')).toBeNull()
    asked.length = 0
    await answer('late', 'as the account before saw it')
    expect(lookups.known('late')).toBeNull()
    expect(heard).toEqual([])
    // What the account before still wanted is not asked for with the new one.
    expect(asked).toEqual([])
    lookups.want(['late'])
    expect(asked).toEqual(['late'])
  })

  it('make room for a new answer with the oldest', async () => {
    const { lookups, answer, wait } = setup()
    const ids = Array.from({ length: LOOKUPS_MAX + 1 }, (_, index) => `${index}`)
    for (const id of ids) {
      lookups.want([id])
      await answer(id, id)
    }
    expect(lookups.known('0')).toBeNull()
    expect(lookups.known('1')).toBe('1')
    expect(lookups.snapshot()).toHaveLength(LOOKUPS_MAX)
    // Looked up again, it is a new one.
    wait(FRESH_MS)
    for (const id of ['1', 'new']) {
      lookups.want([id])
      await answer(id, id)
    }
    expect(lookups.known('1')).toBe('1')
    expect(lookups.known('2')).toBeNull()
  })

  it('go on from what the last launch knew', async () => {
    const first = setup()
    first.lookups.want(['old', 'nobody'])
    await first.answer('old', 'Old')
    await first.answer('nobody', null)
    const saved = first.lookups.snapshot()
    expect(saved).toEqual([{ id: 'old', meta: 'Old', expiresAt: 1_000_000 + FRESH_MS }])

    const { lookups, asked, wait, heard } = setup()
    lookups.reset(saved)
    expect(lookups.known('old')).toBe('Old')
    expect(heard).toEqual([])
    lookups.want(['old'])
    expect(asked).toEqual([])
    wait(FRESH_MS)
    lookups.want(['old'])
    expect(asked).toEqual(['old'])
  })

  it('look up again in time what was saved while the clock was ahead', () => {
    const { lookups, wait } = setup()
    lookups.reset([{ id: 'a', meta: 'Ada', expiresAt: Number.MAX_SAFE_INTEGER }])
    expect(lookups.peek('a')).toBe('Ada')
    wait(FRESH_MS)
    expect(lookups.peek('a')).toBeUndefined()
  })

  it('go by the clock on the wall unless told otherwise', () => {
    vi.useFakeTimers()
    const lookups = new Lookups({ fetch: vi.fn(), freshMs: FRESH_MS, onAnswer: vi.fn() })
    lookups.reset([{ id: 'a', meta: 'Ada', expiresAt: Date.now() + 1 }])
    expect(lookups.peek('a')).toBe('Ada')
    vi.setSystemTime(Date.now() + 1)
    expect(lookups.peek('a')).toBeUndefined()
    vi.useRealTimers()
  })
})
