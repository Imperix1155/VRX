import { useEffect, useState } from 'react'
import { pictureColumns } from '../utils/pictureColumns'

const mainPane = (): Element | null => document.querySelector('main')
/** The page panel, inside its padding, or the whole pane where there is none. */
const pagePanel = (): Element | null => document.querySelector('[data-page-panel]') ?? mainPane()

/**
 * What `read` makes of an element's width, following it as the window
 * resizes, and `unmeasured` until it is known (also in tests without layout).
 */
function useWidth<T extends number | boolean>(
  element: () => Element | null,
  read: (width: number) => T,
  unmeasured: T
): T {
  const [value, setValue] = useState(unmeasured)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const measured = element()
    if (measured === null) return
    const observer = new ResizeObserver((entries) => {
      const width = entries.at(-1)?.contentRect.width ?? 0
      setValue(width > 0 ? read(width) : unmeasured)
    })
    observer.observe(measured)
    return () => observer.disconnect()
  }, [element, read, unmeasured])
  return value
}

/**
 * Picture card columns for the page, two until it is measured. Pages use it to
 * fill whole rows on wide screens instead of leaving empty space beside a
 * short row.
 */
export function usePictureColumns(): number {
  return useWidth(pagePanel, pictureColumns, 2)
}

const inPx = (width: number): number => width

/** The page's width in px, 0 until it has been measured. */
export function useContentWidth(): number {
  return useWidth(pagePanel, inPx, 0)
}

/** The dashboard stacks its columns once the content pane is this narrow. */
export const DASHBOARD_NARROW_PX = 520

const isNarrow = (width: number): boolean => width < DASHBOARD_NARROW_PX

/**
 * True when the content pane is too narrow for a row of dashboard columns.
 * Unknown width (tests, first paint) stays wide, which is the minimum window.
 */
export function useDashboardNarrow(): boolean {
  return useWidth(mainPane, isNarrow, false)
}
