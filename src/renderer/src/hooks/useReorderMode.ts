import { useCallback } from 'react'
import { defaultDashboardLayout } from '@shared/dashboardLayout'
import { SIDEBAR_PAGES } from '@shared/types'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'

/** The original order of the sidebar and the Dashboard. */
const ORIGINAL_ORDER = {
  sidebarOrder: [...SIDEBAR_PAGES],
  dashboardLayout: defaultDashboardLayout()
}

export interface ReorderMode {
  on: boolean
  start: () => void
  stop: () => void
  /** Sidebar and Dashboard back to their original order. */
  reset: () => void
  /** Nothing has been moved, so there is nothing to reset. */
  isDefault: boolean
}

/** Quick reorder (owner, 2026-11-15): while it is on, for this session only, the
 *  sidebar's pages and the Dashboard's sections can be moved. */
export function useReorderMode(): ReorderMode {
  const on = useUiStore((s) => s.reorderMode)
  const setReorderMode = useUiStore((s) => s.setReorderMode)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const isDefault = useSettingsStore(
    ({ settings: { sidebarOrder, dashboardLayout } }) =>
      JSON.stringify({ sidebarOrder, dashboardLayout }) === JSON.stringify(ORIGINAL_ORDER)
  )
  const start = useCallback(() => setReorderMode(true), [setReorderMode])
  const stop = useCallback(() => setReorderMode(false), [setReorderMode])
  const reset = useCallback(() => updateSettings(ORIGINAL_ORDER), [updateSettings])
  return { on, start, stop, reset, isDefault }
}
