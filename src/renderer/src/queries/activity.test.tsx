// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { ActivityEntry } from '@shared/activity'
import type { Platform } from '@shared/types'
import {
  activityKey,
  historyMoved,
  historyReplaced,
  subscribeActivity,
  useActivityForFriendsOrder
} from './activity'
import { queryClient } from './queryClient'

const entry = (id: number): ActivityEntry => ({
  id,
  kind: 'online',
  platform: 'vrchat',
  platformUserId: 'usr_a',
  displayName: 'Alice',
  worldName: null,
  at: id
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  Reflect.deleteProperty(window, 'vrx')
})

it('orders the Friends list by the last read until the next one answers', async () => {
  let answer = [entry(1)]
  Object.defineProperty(window, 'vrx', {
    configurable: true,
    value: { getActivity: () => Promise.resolve(answer) }
  })
  const first = renderHook(() => useActivityForFriendsOrder(true))
  await waitFor(() => expect(first.result.current.data).toEqual([entry(1)]))
  first.unmount()
  // The list itself is not kept: the Activity page must not show it again.
  await waitFor(() => expect(queryClient.getQueryData(activityKey)).toBeUndefined())

  answer = [entry(2)]
  const seen: Array<ActivityEntry[] | undefined> = []
  renderHook(() => seen.push(useActivityForFriendsOrder(true).data))
  expect(seen[0]).toEqual([entry(1)])
  await waitFor(() => expect(seen.at(-1)).toEqual([entry(2)]))
})

it('does not remember a read that began before the history was replaced', async () => {
  const answers: Array<(entries: ActivityEntry[]) => void> = []
  Object.defineProperty(window, 'vrx', {
    configurable: true,
    value: { getActivity: () => new Promise((resolve) => answers.push(resolve)) }
  })
  const first = renderHook(() => useActivityForFriendsOrder(true))
  await waitFor(() => expect(answers).toHaveLength(1))
  historyMoved()
  answers[0]!([entry(1)])
  await waitFor(() => expect(first.result.current.data).toEqual([entry(1)]))
  first.unmount()
  await waitFor(() => expect(queryClient.getQueryData(activityKey)).toBeUndefined())

  const next = renderHook(() => useActivityForFriendsOrder(true))
  await waitFor(() => expect(answers).toHaveLength(2))
  expect(next.result.current.data).toBeUndefined()
})

it('remembers the read a restore starts itself', async () => {
  let answer = [entry(1)]
  Object.defineProperty(window, 'vrx', {
    configurable: true,
    value: { getActivity: () => Promise.resolve(answer) }
  })
  const first = renderHook(() => useActivityForFriendsOrder(true))
  await waitFor(() => expect(first.result.current.data).toEqual([entry(1)]))
  answer = [entry(2)]
  act(() => historyReplaced())
  await waitFor(() => expect(first.result.current.data).toEqual([entry(2)]))
  first.unmount()
  await waitFor(() => expect(queryClient.getQueryData(activityKey)).toBeUndefined())
  const next = renderHook(() => useActivityForFriendsOrder(true))
  expect(next.result.current.data).toEqual([entry(2)])
})

it('never orders by the list of an account that is gone', async () => {
  let answer = [entry(1)]
  const listeners: Array<(event: { platform: Platform }) => void> = []
  Object.defineProperty(window, 'vrx', {
    configurable: true,
    value: {
      getActivity: () => Promise.resolve(answer),
      onIdentityBoundary: (listener: (typeof listeners)[number]) => {
        listeners.push(listener)
        return () => undefined
      }
    }
  })
  const unsubscribe = subscribeActivity(queryClient)
  const first = renderHook(() => useActivityForFriendsOrder(true))
  await waitFor(() => expect(first.result.current.data).toEqual([entry(1)]))
  first.unmount()
  await waitFor(() => expect(queryClient.getQueryData(activityKey)).toBeUndefined())

  answer = []
  listeners.forEach((listener) => listener({ platform: 'vrchat' }))
  const seen: Array<ActivityEntry[] | undefined> = []
  renderHook(() => seen.push(useActivityForFriendsOrder(true).data))
  await waitFor(() => expect(seen.at(-1)).toEqual([]))
  expect(seen).not.toContainEqual([entry(1)])
  unsubscribe()
})
