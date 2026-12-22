import { useEffect, useState } from 'react'
import { pictureColumns } from '../utils/pictureColumns'

/** Two columns until the content width is known (also in tests without layout). */
const UNKNOWN_COLUMNS = 2

function columnsFor(width: number): number {
  return width > 0 ? pictureColumns(width) : UNKNOWN_COLUMNS
}

/**
 * Picture card columns for the app's content area (`<main>`), following its
 * width as the window resizes. Pages use it to fill whole rows on wide
 * screens instead of leaving empty space beside a short row.
 */
export function usePictureColumns(): number {
  const [columns, setColumns] = useState(UNKNOWN_COLUMNS)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof ResizeObserver === 'undefined') return
    const main = document.querySelector('main')
    if (main === null) return
    const observer = new ResizeObserver((entries) => {
      const width = entries[entries.length - 1]?.contentRect.width ?? 0
      setColumns(columnsFor(width))
    })
    observer.observe(main)
    return () => observer.disconnect()
  }, [])
  return columns
}

/** The content pane's width, 0 until it has been measured. Prefer the page
 *  panel's inner width so Dashboard card columns match the padded frost. */
export function useContentWidth(): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof ResizeObserver === 'undefined') return
    const pane = document.querySelector('[data-page-panel]') ?? document.querySelector('main')
    if (pane === null) return
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[entries.length - 1]?.contentRect.width ?? 0)
    })
    observer.observe(pane)
    return () => observer.disconnect()
  }, [])
  return width
}

/** The dashboard stacks its columns once the content pane is this narrow. */
export const DASHBOARD_NARROW_PX = 520

/**
 * True when the content pane is too narrow for a row of dashboard columns.
 * Unknown width (tests, first paint) stays wide, which is the minimum window.
 */
export function useDashboardNarrow(): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof ResizeObserver === 'undefined') return
    const main = document.querySelector('main')
    if (main === null) return
    const observer = new ResizeObserver((entries) => {
      const width = entries[entries.length - 1]?.contentRect.width ?? 0
      setNarrow(width > 0 && width < DASHBOARD_NARROW_PX)
    })
    observer.observe(main)
    return () => observer.disconnect()
  }, [])
  return narrow
}
