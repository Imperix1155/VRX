import { useState } from 'react'
import type { HotInstance } from '../utils/dashboardAggregations'

/**
 * The hot instance the sheet of a page shows (VRX-250; the Dashboard and the
 * Hot Instances page): the one in the current list, so it follows the friends
 * there, and none once it stops being hot (friends left, another account, a
 * higher threshold).
 */
export function useHotInstanceSheet(hotInstances: readonly HotInstance[]): {
  instance: HotInstance | null
  open: (instance: HotInstance) => void
  close: () => void
} {
  const [key, setKey] = useState<string | null>(null)
  const instance = hotInstances.find(({ groupKey }) => groupKey === key) ?? null
  if (key !== null && instance === null) setKey(null)
  return { instance, open: ({ groupKey }) => setKey(groupKey), close: () => setKey(null) }
}
