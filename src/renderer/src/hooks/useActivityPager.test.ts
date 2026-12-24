// @vitest-environment jsdom
/** A search's paging while the saved list changes under it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor, type RenderHookResult } from '@testing-library/react'
import type { ActivityEntry, ActivityPage, ActivityPageRequest } from '@shared/activity'
import { useActivityPager, type ActivityPager } from './useActivityPager'

const match = (id: number): ActivityEntry => ({
  id,
  kind: 'world',
  platform: 'vrchat',
  platformUserId: 'usr_a',
  displayName: 'Alice',
  worldName: `Market ${id}`,
  at: id
})

/** What main holds that matches, newest first; it answers two at a time. */
let saved: number[]
const getActivityPage = vi.fn<(request: ActivityPageRequest) => Promise<ActivityPage>>()
const START = [{ platform: 'vrchat' as const, beforeId: null }]
const QUERY = { text: 'Market' }

function answer({ scope }: ActivityPageRequest): Promise<ActivityPage> {
  const before = scope[0]?.beforeId ?? null
  const left = saved.filter((id) => before === null || id < before)
  return Promise.resolve({ entries: left.slice(0, 2).map(match), hasMore: left.length > 2 })
}

type Pager = RenderHookResult<ActivityPager, { refreshKey: number }>

function open(): Pager {
  return renderHook(
    ({ refreshKey }) =>
      useActivityPager({
        restartKey: 'search',
        refreshKey,
        start: START,
        filter: 'all',
        query: QUERY,
        revealFirst: true
      }),
    { initialProps: { refreshKey: 0 } }
  )
}

const ids = (pager: Pager): number[] => pager.result.current.entries.map((entry) => entry.id)

async function showOlder(pager: Pager): Promise<void> {
  await waitFor(() => expect(pager.result.current.canShowOlder).toBe(true))
  act(() => pager.result.current.showOlder())
}

/** Press Show older for as long as it is offered. */
async function showAll(pager: Pager): Promise<void> {
  for (;;) {
    // Let every read that is under way finish.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    if (!pager.result.current.canShowOlder) return
    act(() => pager.result.current.showOlder())
  }
}

beforeEach(() => {
  getActivityPage.mockImplementation(answer)
  Object.defineProperty(window, 'vrx', { configurable: true, value: { getActivityPage } })
})

afterEach(() => {
  cleanup()
  getActivityPage.mockReset()
})

describe('useActivityPager during a search', () => {
  it.each([
    { where: 'below a list read to its end', before: [12, 10], opened: 0, after: [12, 10, 9] },
    {
      where: 'in the page read ahead',
      before: [12, 10, 8, 6, 4],
      opened: 0,
      after: [12, 10, 9, 8, 6, 4]
    },
    {
      where: 'between pages already open',
      before: [12, 10, 8, 6, 4],
      opened: 1,
      after: [12, 10, 9, 8, 7, 6, 4]
    },
    {
      where: 'above, more than a page of them',
      before: [5],
      opened: 0,
      after: [12, 11, 10, 9, 8, 7, 6, 5]
    },
    { where: 'where nothing matched before', before: [], opened: 0, after: [9, 8, 7] }
  ])('reaches a match that turns up $where', async ({ before, opened, after }) => {
    saved = before
    const pager = open()
    await waitFor(() => expect(pager.result.current.ready).toBe(true))
    for (let page = 0; page < opened; page += 1) await showOlder(pager)
    const shown = ids(pager)

    saved = after
    pager.rerender({ refreshKey: 1 })
    await showAll(pager)
    expect(ids(pager)).toEqual(after)
    expect(after).toEqual(expect.arrayContaining(shown))
  })

  it('keeps what is open, and the button, while it reads again', async () => {
    saved = [12, 10, 8, 6, 4]
    const pager = open()
    await showOlder(pager)
    await waitFor(() => expect(pager.result.current.canShowOlder).toBe(true))

    getActivityPage.mockImplementation(() => new Promise(() => undefined))
    pager.rerender({ refreshKey: 1 })
    expect(ids(pager)).toEqual([12, 10, 8, 6])
    expect(pager.result.current).toMatchObject({ canShowOlder: true, status: 'idle', ready: true })
  })

  it('goes on after Show older is pressed while it reads again', async () => {
    saved = [12, 10, 8, 6, 4, 2]
    const pager = open()
    await waitFor(() => expect(pager.result.current.canShowOlder).toBe(true))
    pager.rerender({ refreshKey: 1 })
    act(() => pager.result.current.showOlder())
    expect(ids(pager)).toEqual([12, 10, 8, 6])
    await showAll(pager)
    expect(ids(pager)).toEqual(saved)
  })

  it('reads once more for a change that comes while it reads again', async () => {
    saved = [12, 10]
    const pager = open()
    await waitFor(() => expect(ids(pager)).toEqual([12, 10]))
    let release = (): void => undefined
    getActivityPage.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          const early = answer(request)
          release = () => resolve(early)
        })
    )
    pager.rerender({ refreshKey: 1 })
    saved = [14, 12, 10]
    pager.rerender({ refreshKey: 2 })
    release()
    await waitFor(() => expect(ids(pager)).toEqual([14, 12, 10]))
  })

  it('leaves the list as it is when reading again fails, and reads at the next change', async () => {
    saved = [12, 10, 8]
    const pager = open()
    await waitFor(() => expect(pager.result.current.canShowOlder).toBe(true))
    getActivityPage.mockRejectedValueOnce(new Error('no answer'))
    pager.rerender({ refreshKey: 1 })
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(ids(pager)).toEqual([12, 10])
    expect(pager.result.current).toMatchObject({ canShowOlder: true, status: 'idle' })

    saved = [14, 12, 10, 8]
    pager.rerender({ refreshKey: 2 })
    await showAll(pager)
    expect(ids(pager)).toEqual(saved)
  })
})
