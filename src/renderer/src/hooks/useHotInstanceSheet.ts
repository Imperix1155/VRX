import { useCallback, useEffect } from 'react'
import type { HotInstance } from '../utils/dashboardAggregations'
import { useSheetSelection } from './useSheetSelection'

/**
 * Hot-instance sheet selection (VRX-250), shared by the Dashboard and the Hot
 * Instances page. Stores the composite key and derives the live instance from
 * the current hot list every render, so the sheet stays truthful as friends or
 * rosters change, and self-closes when the selected instance stops being hot
 * (friends left, account switched, threshold/filter changed).
 *
 * `onBeforeOpen` lets the Dashboard dismiss its other (Explore) sheet first, so
 * keyboard activation can never stack panels. Keep it stable.
 */
export function useHotInstanceSheet(
  hotInstances: readonly HotInstance[],
  onBeforeOpen?: () => void
): {
  selectedInstance: HotInstance | null
  openSheet: (instance: HotInstance, opener: HTMLElement) => void
  closeSheet: () => void
  /** Closes without moving focus: another sheet took over. */
  clearSelection: () => void
  focusFallbackRef: React.RefObject<HTMLElement | null>
} {
  const { selected, open, close, drop, focusFallbackRef } = useSheetSelection<string>()
  const openSheet = useCallback(
    (instance: HotInstance, opener: HTMLElement) => {
      onBeforeOpen?.()
      open(instance.groupKey, opener)
    },
    [onBeforeOpen, open]
  )

  const selectedInstance = hotInstances.find((h) => h.groupKey === selected) ?? null

  useEffect(() => {
    if (selected === null || selectedInstance !== null) return
    // Restore focus only if it fell to <body> with the sheet. If it is in the
    // join confirmation (mounted at shell level) or the user tabbed elsewhere,
    // leave it there instead of pulling it behind an open dialog.
    const active = document.activeElement
    if (active === null || active === document.body) close()
    else drop()
  }, [selected, selectedInstance, close, drop])

  return { selectedInstance, openSheet, closeSheet: close, clearSelection: drop, focusFallbackRef }
}
