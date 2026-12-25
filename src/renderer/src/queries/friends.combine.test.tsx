// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Friend } from '@shared/types'
import type { PlatformFilter } from '../stores/friends'
import { useCombineFriendQueries, type CombinedFriendsView, type FriendQuery } from './friends'

function combined(filter: PlatformFilter, vrc: FriendQuery, cvr: FriendQuery): CombinedFriendsView {
  return renderHook(() => useCombineFriendQueries(filter, vrc, cvr)).result.current
}

function query(overrides: Partial<FriendQuery> = {}): FriendQuery {
  return {
    data: undefined,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: async () => ({}) as never,
    ...overrides
  }
}

const vrcFriend: Friend = {
  platform: 'vrchat',
  platformUserId: 'usr_vrc',
  displayName: 'VRChat Friend',
  avatarUrl: null,
  presence: { state: 'offline' },
  status: null,
  statusDescription: null,
  trustRank: 'known',
  instance: null
}

const cvrFriend: Friend = {
  platform: 'chilloutvr',
  platformUserId: 'usr_cvr',
  displayName: 'CVR Friend',
  avatarUrl: null,
  presence: { state: 'offline' },
  status: null,
  statusDescription: null,
  trustRank: null,
  instance: null
}

describe('useCombineFriendQueries', () => {
  it('returns the same friends array reference on rerender when data is unchanged', () => {
    const vrc = query({ data: [vrcFriend] })
    const cvr = query({ data: [cvrFriend] })

    const { result, rerender } = renderHook(
      ({ vrc, cvr }) => useCombineFriendQueries('all', vrc, cvr),
      { initialProps: { vrc, cvr } }
    )
    const first = result.current.friends

    rerender({ vrc, cvr })
    expect(result.current.friends).toBe(first)
  })

  it('keeps the friends reference stable when only isFetching flips (background refetch)', () => {
    const vrc = query({ data: [vrcFriend] })
    const cvr = query({ data: [cvrFriend] })

    const { result, rerender } = renderHook(
      ({ vrc, cvr }) => useCombineFriendQueries('all', vrc, cvr),
      { initialProps: { vrc, cvr } }
    )
    const first = result.current.friends

    rerender({
      vrc: { ...vrc, isFetching: true },
      cvr: { ...cvr, isFetching: true }
    })
    expect(result.current.friends).toBe(first)
  })

  it('produces a new friends array when the data itself changes', () => {
    const vrc = query({ data: [vrcFriend] })
    const cvr = query({ data: [cvrFriend] })

    const { result, rerender } = renderHook(
      ({ vrc, cvr }) => useCombineFriendQueries('all', vrc, cvr),
      { initialProps: { vrc, cvr } }
    )
    const first = result.current.friends

    rerender({
      vrc: { ...vrc, data: [vrcFriend, { ...cvrFriend, platform: 'vrchat' }] },
      cvr
    })
    expect(result.current.friends).not.toBe(first)
  })
})

describe('combined query enablement', () => {
  it('ignores disabled pending/error state and does not bypass its auth gate on refresh', () => {
    const vrc = query({ isError: true, refetch: vi.fn() })
    const cvr = Object.assign(query({ isPending: true, refetch: vi.fn() }), { isEnabled: false })
    const view = combined('all', vrc, cvr)
    expect(view).toMatchObject({ isPending: false, isError: true })
    view.refetch()
    expect(vrc.refetch).toHaveBeenCalledOnce()
    expect(cvr.refetch).not.toHaveBeenCalled()

    const disabledError = Object.assign(query({ isError: true }), { isEnabled: false })
    expect(combined('all', query({ data: [] }), disabledError)).toMatchObject({
      friends: [],
      isError: false,
      isPending: false
    })
  })

  it('keeps an enabled paused first load pending instead of treating idle as signed out', () => {
    const vrc = Object.assign(query({ isPending: true, isFetching: false }), { isEnabled: true })
    const cvr = Object.assign(query({ isError: true }), { isEnabled: false })
    const { result } = renderHook(() => useCombineFriendQueries('all', vrc, cvr))
    expect(result.current).toMatchObject({ isPending: true, isError: false })
  })
})

describe('per-platform source failures (issue 368)', () => {
  it('reports a platform that never loaded while the other shows friends', () => {
    const cvrRefetch = vi.fn(async () => ({}) as never)
    const view = combined(
      'all',
      query({ data: [vrcFriend] }),
      query({ isError: true, refetch: cvrRefetch })
    )
    expect(view.isError).toBe(false)
    expect(view.friends).toEqual([vrcFriend])
    expect(view.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([
      ['chilloutvr', 'missing']
    ])
    view.sourceFailures[0]?.retry()
    expect(cvrRefetch).toHaveBeenCalledOnce()
  })

  it('reports a stale platform that kept its last good data after a failed refetch', () => {
    const view = combined(
      'all',
      query({ data: [vrcFriend], isError: true }),
      query({ data: [cvrFriend] })
    )
    expect(view.isError).toBe(false)
    expect(view.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([['vrchat', 'stale']])
  })

  it('calls a failed first read after a sign-in missing: the placeholder kept nothing', () => {
    const view = combined(
      'all',
      query({ data: [], dataUpdatedAt: 0, isError: true }),
      query({ data: [cvrFriend], dataUpdatedAt: 5 })
    )
    expect(view.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([['vrchat', 'missing']])
  })

  it('reports a stale single-platform view', () => {
    const view = combined(
      'chilloutvr',
      query({ isError: true }),
      query({ data: [cvrFriend], isError: true })
    )
    expect(view.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([['chilloutvr', 'stale']])
  })

  it('reports every stale platform when all scoped queries failed but kept data', () => {
    const view = combined(
      'all',
      query({ data: [vrcFriend], isError: true }),
      query({ data: [cvrFriend], isError: true })
    )
    expect(view.friends).toEqual([vrcFriend, cvrFriend])
    expect(view.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([
      ['vrchat', 'stale'],
      ['chilloutvr', 'stale']
    ])
  })

  it('carries each platform own fetching state, not the combined one', () => {
    const view = combined(
      'all',
      query({ data: [vrcFriend], isFetching: true }),
      query({ isError: true })
    )
    expect(view.isFetching).toBe(true)
    expect(view.sourceFailures.map((f) => [f.platform, f.isFetching])).toEqual([
      ['chilloutvr', false]
    ])
  })

  it('still names the failed platform when the other loaded an empty roster', () => {
    const view = combined('all', query({ data: [] }), query({ isError: true }))
    expect(view.friends).toBeUndefined()
    expect(view.isError).toBe(true)
    expect(view.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([
      ['chilloutvr', 'missing']
    ])
  })

  it('stays empty when the whole view is in its error state', () => {
    const view = combined('all', query({ isError: true }), query({ isError: true }))
    expect(view.isError).toBe(true)
    expect(view.sourceFailures).toEqual([])
  })

  it('ignores disabled (signed-out) platforms and platforms outside the filter', () => {
    const disabled = combined(
      'all',
      query({ data: [vrcFriend] }),
      query({ isError: true, isEnabled: false })
    )
    expect(disabled.sourceFailures).toEqual([])
    const filtered = combined('vrchat', query({ data: [vrcFriend] }), query({ isError: true }))
    expect(filtered.sourceFailures).toEqual([])
  })

  it('matches between the hook and the pure combiner', () => {
    const vrc = query({ data: [vrcFriend] })
    const cvr = query({ isError: true })
    const { result } = renderHook(() => useCombineFriendQueries('all', vrc, cvr))
    expect(result.current.sourceFailures.map((f) => [f.platform, f.kind])).toEqual([
      ['chilloutvr', 'missing']
    ])
  })
})

describe('the platform filter', () => {
  it('vrchat filter passes only the VRChat query through', () => {
    const view = combined('vrchat', query({ data: [vrcFriend] }), query({ data: [cvrFriend] }))
    expect(view.friends).toEqual([vrcFriend])
  })

  it('chilloutvr filter passes only the ChilloutVR query through', () => {
    const view = combined('chilloutvr', query({ data: [vrcFriend] }), query({ data: [cvrFriend] }))
    expect(view.friends).toEqual([cvrFriend])
  })

  it('all filter concatenates VRChat-then-ChilloutVR in order', () => {
    const view = combined('all', query({ data: [vrcFriend] }), query({ data: [cvrFriend] }))
    expect(view.friends).toEqual([vrcFriend, cvrFriend])
  })

  it('all filter with both empty yields an empty list (not undefined → shows empty state)', () => {
    const view = combined('all', query({ data: [] }), query({ data: [] }))
    expect(view.friends).toEqual([])
  })

  it('all filter shows loaded data even while the other platform is still pending', () => {
    const view = combined(
      'all',
      query({ data: [vrcFriend] }),
      query({ data: undefined, isPending: true })
    )
    expect(view.friends).toEqual([vrcFriend])
    expect(view.isPending).toBe(false)
  })

  it('all filter keeps loading while one query is pending even if the other errored', () => {
    // No data yet + one platform still loading → stay in the loading state (not a
    // blank frame) until the first data arrives (CodeRabbit VRX-66).
    const view = combined('all', query({ isError: true }), query({ isPending: true }))
    expect(view.friends).toBeUndefined()
    expect(view.isError).toBe(false) // not EVERY scoped query errored → no error yet
    expect(view.isPending).toBe(true)
  })

  it('all filter surfaces error only when every scoped query erred with no data', () => {
    const view = combined('all', query({ isError: true }), query({ isError: true }))
    expect(view.isError).toBe(true)
    expect(view.isPending).toBe(false) // both settled (errored) → not loading
    expect(view.friends).toBeUndefined()
  })

  it('all filter surfaces error (NOT empty) when one platform succeeds empty and the other errors', () => {
    // VRX-196: a failing platform must not hide behind the other's empty-but-
    // successful list — otherwise the user sees a false "no friends".
    const view = combined('all', query({ data: [] }), query({ isError: true }))
    expect(view.friends).toBeUndefined()
    expect(view.isError).toBe(true)
  })

  it('all filter keeps the empty state when both succeed empty (genuinely no friends, no error)', () => {
    const view = combined('all', query({ data: [] }), query({ data: [] }))
    expect(view.friends).toEqual([])
    expect(view.isError).toBe(false)
  })

  it('all filter keeps showing data on a partial failure (one has friends, other errors)', () => {
    const view = combined('all', query({ data: [vrcFriend] }), query({ isError: true }))
    expect(view.friends).toEqual([vrcFriend])
    expect(view.isError).toBe(false)
  })

  it('all filter keeps stale cached data AND flags isError on a background refetch failure (SWR)', () => {
    // The stale-while-revalidate contract FriendsList depends on: when both
    // platforms have cached data but a background refetch failed, keep showing
    // the data (friends defined) and surface the error separately — the render's
    // `isError && !friends` guard then suppresses the error text (CodeRabbit).
    const view = combined(
      'all',
      query({ data: [vrcFriend], isError: true }),
      query({ data: [cvrFriend], isError: true })
    )
    expect(view.friends).toEqual([vrcFriend, cvrFriend])
    expect(view.isError).toBe(true)
    expect(view.isPending).toBe(false)
  })

  it('isFetching is true if ANY scoped query is fetching; refetch fans out to all scoped', () => {
    const vrc = query({ data: [vrcFriend], isFetching: true, refetch: vi.fn() })
    const cvr = query({ data: [cvrFriend], refetch: vi.fn() })
    const view = combined('all', vrc, cvr)
    expect(view.isFetching).toBe(true)
    view.refetch()
    expect(vrc.refetch).toHaveBeenCalledOnce()
    expect(cvr.refetch).toHaveBeenCalledOnce()
  })

  it('single-platform refetch does not touch the out-of-scope query', () => {
    const vrc = query({ data: [vrcFriend], refetch: vi.fn() })
    const cvr = query({ data: [cvrFriend], refetch: vi.fn() })
    combined('vrchat', vrc, cvr).refetch()
    expect(vrc.refetch).toHaveBeenCalledOnce()
    expect(cvr.refetch).not.toHaveBeenCalled()
  })
})
