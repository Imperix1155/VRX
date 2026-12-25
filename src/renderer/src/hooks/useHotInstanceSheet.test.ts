// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { HotInstance } from '../utils/dashboardAggregations'
import { useHotInstanceSheet } from './useHotInstanceSheet'

const hot = (members: number): HotInstance =>
  ({ groupKey: 'vrchat:wrld_a:1', members: Array(members) }) as HotInstance

afterEach(cleanup)

it('shows the instance as it is now, and nothing once it stops being hot', () => {
  const { result, rerender } = renderHook(({ list }) => useHotInstanceSheet(list), {
    initialProps: { list: [hot(2)] }
  })
  expect(result.current.instance).toBeNull()
  act(() => result.current.open(hot(2)))
  expect(result.current.instance?.members).toHaveLength(2)
  rerender({ list: [hot(3)] })
  expect(result.current.instance?.members).toHaveLength(3)
  rerender({ list: [] })
  expect(result.current.instance).toBeNull()
  // Hot again: that is news for the list, not a sheet that opens by itself.
  rerender({ list: [hot(2)] })
  expect(result.current.instance).toBeNull()
})
