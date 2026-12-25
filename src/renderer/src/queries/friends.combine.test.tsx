// @vitest-environment jsdom
/** The two platforms' lists as one, under the platform filter. */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { cvrFriend, vrcFriend } from '@shared/__testutils__/friends'
import type { PlatformFilter } from '../stores/friends'
import { useCombinedFriends, type CombinedFriends, type FriendQuery } from './friends'

const ada = vrcFriend({})
const kai = cvrFriend({})

function query(facts: Partial<FriendQuery>): FriendQuery {
  return {
    data: undefined,
    isPending: false,
    isError: false,
    isFetching: false,
    isEnabled: true,
    refetch: vi.fn(),
    ...facts
  }
}
const loading = (): FriendQuery => query({ isPending: true, isFetching: true })
const failed = (): FriendQuery => query({ isError: true })
/** Nobody is signed in, so it is never asked and stays pending for good. */
const signedOut = (): FriendQuery => query({ isPending: true, isEnabled: false })

const combined = (filter: PlatformFilter, vrc: FriendQuery, cvr: FriendQuery): CombinedFriends =>
  renderHook(() => useCombinedFriends(filter, vrc, cvr)).result.current
/** Which platforms failed, and whether anything of theirs still shows. */
const failures = (view: CombinedFriends): string[] =>
  view.failures.map(({ platform, kind }) => `${platform} ${kind}`)

describe('the friends', () => {
  it('are those of the platforms the filter shows, VRChat first', () => {
    const lists = [query({ data: [ada] }), query({ data: [kai] })] as const
    expect(combined('all', ...lists).friends).toEqual([ada, kai])
    expect(combined('vrchat', ...lists).friends).toEqual([ada])
    expect(combined('chilloutvr', ...lists).friends).toEqual([kai])
  })

  it('show as soon as one list is there', () => {
    expect(combined('all', query({ data: [ada] }), loading())).toMatchObject({
      friends: [ada],
      isLoading: true
    })
  })

  it('are unknown, not nobody, until then', () => {
    expect(combined('all', loading(), loading()).friends).toBeUndefined()
    expect(combined('all', failed(), signedOut()).friends).toBeUndefined()
    expect(combined('all', query({ data: [] }), query({ data: [] })).friends).toEqual([])
  })

  it('stay the same array while neither list changed', () => {
    const vrc = query({ data: [ada] })
    const cvr = query({ data: [kai] })
    const { result, rerender } = renderHook(
      (queries: { vrc: FriendQuery; cvr: FriendQuery }) =>
        useCombinedFriends('all', queries.vrc, queries.cvr),
      { initialProps: { vrc, cvr } }
    )
    const before = result.current.friends
    rerender({ vrc: { ...vrc, isFetching: true }, cvr: { ...cvr, isError: true } })
    expect(result.current.friends).toBe(before)
    rerender({ vrc: { ...vrc, data: [] }, cvr })
    expect(result.current.friends).toEqual([kai])
  })
})

describe('loading', () => {
  it('lasts while a shown list is on its way, also when the other one failed', () => {
    expect(combined('all', failed(), loading()).isLoading).toBe(true)
    expect(combined('vrchat', failed(), loading()).isLoading).toBe(false)
    expect(combined('all', failed(), failed()).isLoading).toBe(false)
  })

  it('does not wait for a platform nobody is signed in to', () => {
    expect(combined('all', query({ data: [] }), signedOut()).isLoading).toBe(false)
  })
})

describe('a list that failed', () => {
  it('is missing, or old when it had been read before', () => {
    expect(failures(combined('all', query({ data: [ada] }), failed()))).toEqual([
      'chilloutvr missing'
    ])
    expect(
      failures(combined('all', query({ data: [ada], isError: true }), query({ data: [kai] })))
    ).toEqual(['vrchat stale'])
  })

  it('counts only where the filter shows it and somebody is signed in', () => {
    expect(failures(combined('vrchat', query({ data: [ada] }), failed()))).toEqual([])
    const old = query({ isError: true, isEnabled: false })
    expect(failures(combined('all', query({ data: [ada] }), old))).toEqual([])
  })

  it('is tried again alone, and says itself whether that is under way', () => {
    const vrc = query({ data: [ada], isFetching: true })
    const cvr = failed()
    const [failure] = combined('all', vrc, cvr).failures
    expect(failure?.isFetching).toBe(false)
    failure?.retry()
    expect(cvr.refetch).toHaveBeenCalledOnce()
    expect(vrc.refetch).not.toHaveBeenCalled()
  })
})

describe('Refresh', () => {
  it('is busy while any shown list is being read', () => {
    const reading = query({ data: [kai], isFetching: true })
    expect(combined('all', query({ data: [ada] }), reading).isFetching).toBe(true)
    expect(combined('vrchat', query({ data: [ada] }), reading).isFetching).toBe(false)
  })

  it('reads the shown lists, but none nobody is signed in to', () => {
    const vrc = query({ data: [ada] })
    const cvr = query({ data: [kai] })
    combined('vrchat', vrc, cvr).refetch()
    expect(vrc.refetch).toHaveBeenCalledOnce()
    expect(cvr.refetch).not.toHaveBeenCalled()
    combined('all', vrc, cvr).refetch()
    expect(cvr.refetch).toHaveBeenCalledOnce()
    const other = signedOut()
    combined('all', vrc, other).refetch()
    expect(other.refetch).not.toHaveBeenCalled()
  })
})
