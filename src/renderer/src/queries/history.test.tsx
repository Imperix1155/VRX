// @vitest-environment jsdom
/** Saved history in the window: a list is one answer, and is read again whole. */
import { act, cleanup, renderHook, waitFor, type RenderHookResult } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityEntry, ActivityFilter, ActivityListRequest } from '@shared/activity'
import { HISTORY_LIST_STEP } from '@shared/constants'
import { activityListOf } from '../test-utils/historyFixture'
import {
  subscribeHistory,
  useActivityForFriendsOrder,
  useActivityList,
  useVisitPeople,
  type OpenHistoryList
} from './history'
import { queryClient } from './queryClient'
import { stubBridge } from '../test-utils/stubBridge'
import { clientWrapper } from '../test-utils/render'

const entry = (id: number, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id,
  kind: 'online',
  platform: 'vrchat',
  platformUserId: 'usr_a',
  displayName: 'Alice',
  worldName: null,
  at: id,
  ...extra
})
/** Ids `count` down to 1, newest first. */
const rows = (count: number): ActivityEntry[] =>
  Array.from({ length: count }, (_, index) => entry(count - index))
const ids = (entries: readonly ActivityEntry[] | undefined): number[] | undefined =>
  entries?.map((shown) => shown.id)

/** Main: what it has saved, its notice and an account that changed. */
let saved: ActivityEntry[]
let changed: () => void
const onAccountChanged = new Set<() => void>()
const accountChanged = (): void => onAccountChanged.forEach((listener) => listener())
const offChanged = vi.fn()
const offBoundary = vi.fn()
const getActivity = vi.fn((request: ActivityListRequest) =>
  Promise.resolve(activityListOf(saved, request))
)
let unsubscribe: () => void

beforeEach(() => {
  window.vrx = stubBridge({
    getActivity,
    onHistoryChanged: (listener: () => void) => {
      changed = listener
      return offChanged
    },
    onIdentityBoundary: (listener: () => void) => {
      onAccountChanged.add(listener)
      return () => {
        onAccountChanged.delete(listener)
        offBoundary()
      }
    }
  })
  unsubscribe = subscribeHistory(queryClient)
})

afterEach(() => {
  cleanup()
  unsubscribe()
  queryClient.clear()
  vi.clearAllMocks()
})

interface Asked {
  filter?: ActivityFilter
  enabled?: boolean
  isSigningIn?: boolean
}

/** Every render of the list is kept, so a test can see what was on screen. */
function openList(asked: Asked = {}): RenderHookResult<OpenHistoryList<ActivityEntry>, Asked> & {
  seen: OpenHistoryList<ActivityEntry>[]
} {
  const seen: OpenHistoryList<ActivityEntry>[] = []
  const view = renderHook(
    ({ filter = 'all', ...options }: Asked) => {
      const list = useActivityList({ platforms: ['vrchat'], filter }, options)
      seen.push(list)
      return list
    },
    { wrapper: clientWrapper(queryClient), initialProps: asked }
  )
  return { ...view, seen }
}

describe('a list of saved history', () => {
  it('opens at the newest rows, and Show older asks for more of the same list', async () => {
    saved = rows(2 * HISTORY_LIST_STEP + 1)
    const { result, seen } = openList()
    expect(result.current).toMatchObject({ rows: [], isReading: true, failed: false })
    await waitFor(() => expect(result.current.rows).toHaveLength(HISTORY_LIST_STEP))
    expect(result.current).toMatchObject({ isReading: false, hasMore: true })

    act(() => result.current.showOlder())
    await waitFor(() => expect(result.current.rows).toHaveLength(2 * HISTORY_LIST_STEP))
    act(() => result.current.showOlder())
    await waitFor(() => expect(result.current.rows).toHaveLength(saved.length))
    expect(result.current.hasMore).toBe(false)
    expect(getActivity.mock.calls.map(([request]) => request.count)).toEqual([
      HISTORY_LIST_STEP,
      2 * HISTORY_LIST_STEP,
      3 * HISTORY_LIST_STEP
    ])
    // The rows stay on screen while the longer list is read.
    const first = seen.findIndex((list) => list.rows.length > 0)
    expect(seen.slice(first).every((list) => list.rows.length >= HISTORY_LIST_STEP)).toBe(true)
  })

  it('opens another question at its newest rows, with the ones from before until it answers', async () => {
    saved = [...rows(HISTORY_LIST_STEP + 1), entry(0, { kind: 'offline' })]
    const { result, rerender } = openList()
    await waitFor(() => expect(result.current.hasMore).toBe(true))
    act(() => result.current.showOlder())
    await waitFor(() => expect(result.current.rows).toHaveLength(saved.length))

    rerender({ filter: 'offline' })
    expect(result.current).toMatchObject({ rows: saved, isReading: true })
    await waitFor(() => expect(ids(result.current.rows)).toEqual([0]))
    expect(result.current.isReading).toBe(false)
    expect(getActivity).toHaveBeenLastCalledWith({
      platforms: ['vrchat'],
      filter: 'offline',
      count: HISTORY_LIST_STEP
    })

    // So does one asked before, however far it was open then.
    rerender({ filter: 'all' })
    await waitFor(() => expect(result.current.rows).toHaveLength(HISTORY_LIST_STEP))
  })

  it('is read again, as long as it was open, when main says something changed', async () => {
    saved = rows(HISTORY_LIST_STEP + 5)
    const { result } = openList()
    await waitFor(() => expect(result.current.hasMore).toBe(true))
    act(() => result.current.showOlder())
    await waitFor(() => expect(result.current.rows).toHaveLength(saved.length))

    // One arrived, one was filled in, and the oldest were deleted.
    saved = [entry(9_000), ...saved.slice(0, HISTORY_LIST_STEP + 2)]
    saved[1] = { ...saved[1]!, worldName: 'Late Lounge' }
    act(() => changed())
    await waitFor(() => expect(result.current.rows).toEqual(saved))
    expect(getActivity.mock.lastCall?.[0].count).toBe(2 * HISTORY_LIST_STEP)
  })

  it('takes no answer from before the change for one that came after it', async () => {
    const cleared = rows(HISTORY_LIST_STEP + 5)
    saved = cleared
    const { result } = openList()
    await waitFor(() => expect(result.current.hasMore).toBe(true))
    let answer = (): void => undefined
    getActivity.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => (answer = () => resolve(activityListOf(cleared, request))))
    )
    act(() => result.current.showOlder())
    await waitFor(() => expect(getActivity).toHaveBeenCalledTimes(2))

    saved = []
    act(() => changed())
    act(() => answer())
    await waitFor(() => expect(result.current).toMatchObject({ rows: [], isReading: false }))
  })

  it.each([
    ['as it is', false],
    ['while another filter is read', true]
  ])("drops an account's rows before main answers for the next one, %s", async (_name, filters) => {
    saved = rows(2)
    const { result, rerender } = openList()
    await waitFor(() => expect(ids(result.current.rows)).toEqual([2, 1]))
    getActivity.mockImplementation(() => new Promise(() => undefined))
    if (filters) {
      rerender({ filter: 'online' })
      expect(ids(result.current.rows)).toEqual([2, 1])
    }
    act(() => accountChanged())
    expect(result.current).toMatchObject({ rows: [], isReading: true })

    saved = [entry(7, { platformUserId: 'usr_b' })]
    getActivity.mockImplementation((request) => Promise.resolve(activityListOf(saved, request)))
    act(() => changed())
    await waitFor(() => expect(ids(result.current.rows)).toEqual([7]))
  })

  it('keeps nothing once it is closed, so it never opens on rows deleted since', async () => {
    saved = rows(2)
    const first = openList()
    await waitFor(() => expect(first.result.current.rows).toHaveLength(2))
    first.unmount()
    await waitFor(() => expect(queryClient.getQueryCache().getAll()).toEqual([]))

    saved = []
    const { result, seen } = openList()
    await waitFor(() => expect(result.current.isReading).toBe(false))
    expect(seen.every((list) => list.rows.length === 0)).toBe(true)
  })

  it('says a read failed only when it has nothing to show, and Retry reads again', async () => {
    saved = rows(1)
    getActivity.mockRejectedValueOnce(new Error('no answer'))
    const { result } = openList()
    await waitFor(() => expect(result.current.failed).toBe(true))
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
    expect(result.current.failed).toBe(false)

    getActivity.mockRejectedValueOnce(new Error('no answer'))
    act(() => changed())
    await waitFor(() => expect(getActivity).toHaveBeenCalledTimes(3))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(result.current).toMatchObject({ rows: saved, failed: false })
  })

  it('takes no answer for "nothing saved" before main knows the account', async () => {
    saved = []
    const { result, rerender, seen } = openList({ isSigningIn: true })
    await waitFor(() => expect(getActivity).toHaveBeenCalledOnce())
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(result.current.isReading).toBe(true)

    saved = rows(1)
    rerender({ isSigningIn: false })
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
    expect(seen.every((list) => list.isReading || list.rows.length > 0)).toBe(true)
  })

  it('reads nothing while it is not on screen', async () => {
    saved = rows(1)
    const { result, rerender } = openList({ enabled: false })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(getActivity).not.toHaveBeenCalled()
    rerender({ enabled: true })
    await waitFor(() => expect(result.current.rows).toHaveLength(1))
  })
})

describe('the Friends list’s Recent order', () => {
  it('reads the newest activity of each platform, and nothing until it is wanted', async () => {
    saved = [entry(2, { platform: 'chilloutvr' }), entry(1)]
    const { result, rerender } = renderHook(
      ({ wanted }: { wanted: boolean }) => useActivityForFriendsOrder(wanted),
      { wrapper: clientWrapper(queryClient), initialProps: { wanted: false } }
    )
    expect(getActivity).not.toHaveBeenCalled()
    rerender({ wanted: true })
    await waitFor(() => expect(ids(result.current)).toEqual([1, 2]))
    for (const platform of ['vrchat', 'chilloutvr']) {
      expect(getActivity).toHaveBeenCalledWith({
        platforms: [platform],
        filter: 'all',
        count: HISTORY_LIST_STEP
      })
    }
  })

  it('orders by the last read until the next one answers', async () => {
    saved = [entry(1)]
    const first = renderHook(() => useActivityForFriendsOrder(true), {
      wrapper: clientWrapper(queryClient)
    })
    await waitFor(() => expect(ids(first.result.current)).toEqual([1]))
    first.unmount()

    saved = [entry(2)]
    changed()
    const seen: Array<number[] | undefined> = []
    renderHook(() => seen.push(ids(useActivityForFriendsOrder(true))), {
      wrapper: clientWrapper(queryClient)
    })
    expect(seen[0]).toEqual([1])
    await waitFor(() => expect(seen.at(-1)).toEqual([2]))
  })

  it('never orders by the list of an account that is gone', async () => {
    saved = [entry(1)]
    const first = renderHook(() => useActivityForFriendsOrder(true), {
      wrapper: clientWrapper(queryClient)
    })
    await waitFor(() => expect(ids(first.result.current)).toEqual([1]))
    first.unmount()

    saved = []
    accountChanged()
    const seen: Array<number[] | undefined> = []
    renderHook(() => seen.push(ids(useActivityForFriendsOrder(true))), {
      wrapper: clientWrapper(queryClient)
    })
    await waitFor(() => expect(seen.at(-1)).toEqual([]))
    expect(seen).not.toContainEqual([1])
  })
})

describe('who was there', () => {
  it('says when it cannot be read', async () => {
    Object.assign(window.vrx, {
      getInstanceVisitPeople: () => Promise.reject(new Error('no answer'))
    })
    const { result } = renderHook(() => useVisitPeople('vrchat', 3), {
      wrapper: clientWrapper(queryClient)
    })
    expect(result.current).toEqual({ people: undefined, failed: false })
    await waitFor(() => expect(result.current.failed).toBe(true))
  })
})

it('stops listening to main', () => {
  unsubscribe()
  expect(offChanged).toHaveBeenCalledOnce()
  expect(offBoundary).toHaveBeenCalledOnce()
})
