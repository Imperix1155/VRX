// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { ActivityEntry } from '@shared/activity'
import { activityKey, useActivityForFriendsOrder } from './activity'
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
