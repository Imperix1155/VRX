import { describe, expect, it, vi, type Mock } from 'vitest'
import { AuthError, HttpStatusError, NetworkError, RateLimitError } from '../errors'
import { fetchFriends } from './fetchFriends'

const user = (n: number): object => ({ id: `usr_${n}`, displayName: `User ${n}` })
/** `count` friends from number `from` on. */
const page = (from: number, count: number): object[] =>
  Array.from({ length: count }, (_, index) => user(from + index))

type Get = Mock<(path: string) => Promise<unknown>>

/** VRChat's answers by pass and page; whatever is not listed is an empty page. */
function vrchat(pages: { there?: unknown[]; away?: unknown[] }): Get {
  return vi.fn((path: string) => {
    const query = new URLSearchParams(path.split('?')[1])
    const pass = query.get('offline') === 'true' ? pages.away : pages.there
    const answer = pass?.[Number(query.get('offset')) / 100] ?? []
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
  })
}

const read = (get: Get): ReturnType<typeof fetchFriends> =>
  fetchFriends(get, (id) => (id === 'usr_1' ? 'in-game' : 'offline'))

describe('fetchFriends', () => {
  it('reads those who are there, then those who are not, a hundred at a time', async () => {
    const get = vrchat({ there: [page(1, 100), page(101, 5)], away: [page(201, 3)] })
    const { friends, completeness } = await read(get)
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      '/auth/user/friends?offset=0&n=100&offline=false',
      '/auth/user/friends?offset=100&n=100&offline=false',
      '/auth/user/friends?offset=0&n=100&offline=true'
    ])
    expect(friends).toHaveLength(108)
    expect(friends.slice(0, 2)).toMatchObject([
      { platformUserId: 'usr_1', displayName: 'User 1', presence: { state: 'in-game' } },
      { platformUserId: 'usr_2', presence: { state: 'offline' } }
    ])
    expect(completeness).toBe('complete')
  })

  it('believes VRChat that there are none', async () => {
    expect(await read(vrchat({}))).toEqual({ friends: [], completeness: 'complete' })
  })

  it('keeps one row for somebody in both passes; somebody else may be in neither', async () => {
    const later = { ...user(3), statusDescription: 'gone' }
    const { friends, completeness } = await read(vrchat({ there: [page(1, 3)], away: [[later]] }))
    expect(friends.map((friend) => friend.platformUserId)).toEqual(['usr_1', 'usr_2', 'usr_3'])
    expect(friends[2]).toMatchObject({ statusDescription: 'gone' })
    expect(completeness).toBe('partial')
  })

  it('leaves out what it cannot read, and says so', async () => {
    const there = [[user(1), null, 'x', { id: 'usr_9' }, { displayName: 'No id' }, user(2)]]
    const { friends, completeness } = await read(vrchat({ there }))
    expect(friends).toHaveLength(2)
    expect(completeness).toBe('partial')
  })

  it.each([new NetworkError('reset'), new HttpStatusError(502)])(
    'goes on after a page that did not come (%s)',
    async (failure) => {
      const get = vrchat({ there: [failure, page(101, 2)], away: [failure] })
      const { friends, completeness } = await read(get)
      expect(friends).toHaveLength(2)
      expect(completeness).toBe('partial')
      // A pass ends with a page that is not full, which one that failed might be.
      expect(get).toHaveBeenCalledTimes(4)
    }
  )

  it('keeps what it has when VRX may not ask any more', async () => {
    const get = vrchat({ there: [page(1, 100), new RateLimitError('slow down')] })
    const { friends, completeness } = await read(get)
    expect(friends).toHaveLength(100)
    expect(completeness).toBe('partial')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it.each([
    new RateLimitError('slow down'),
    new AuthError(401),
    new NetworkError('reset'),
    { friends: [] }
  ])(
    'fails when that leaves nobody: no friends would be a different answer (%#)',
    async (first) => {
      await expect(read(vrchat({ there: [first] }))).rejects.toThrow()
    }
  )

  it('never makes a list out of what a session that ended still brought', async () => {
    const get = vrchat({ there: [page(1, 100), new AuthError(401)] })
    await expect(read(get)).rejects.toThrow(AuthError)
  })

  it('stops at 5,000, which may not be everyone', async () => {
    const get = vrchat({ there: Array.from({ length: 60 }, (_, n) => page(n * 100, 100)) })
    const { friends, completeness } = await read(get)
    expect(friends).toHaveLength(5_000)
    expect(completeness).toBe('partial')
    expect(get).toHaveBeenCalledTimes(50)
  })
})
