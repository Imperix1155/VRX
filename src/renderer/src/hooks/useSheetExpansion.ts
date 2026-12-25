import { useRef, useState } from 'react'
import { tryReleasePointerCapture, trySetPointerCapture } from '../utils/pointerCapture'

/** The expanded sheet leaves this much of the page visible above it. */
const EXPANDED_GAP_PX = 64
const EXPANDED_HEIGHT = `calc(100vh - ${EXPANDED_GAP_PX}px)`

/** Below this, a press on the bar is a click, not a drag. */
const DRAG_SLOP_PX = 4
/** A drag this far (or a quick flick) changes state; less snaps back. */
const CHANGE_DISTANCE_PX = 56
const CLOSE_DISTANCE_PX = 72
const FLICK_PX_PER_MS = 0.5
/** A release this long after the last movement was a hold, not a flick. */
const FLICK_WINDOW_MS = 100

export interface SheetHeights {
  /** CSS lengths only (never `auto`), so the change can animate. */
  minHeight: string
  maxHeight: string
}

interface Press {
  pointerId: number
  y: number
  height: number
  moved: boolean
  /** The two latest movements, the newer one last, for the speed at release. */
  path: [{ y: number; at: number }, { y: number; at: number }]
}

export interface SheetExpansion {
  expanded: boolean
  dragging: boolean
  /** Inline style for the panel: its heights, plus the drag override. */
  panelStyle: React.CSSProperties
  /** Spread onto the grab-bar button. */
  handleProps: React.ComponentProps<'button'>
}

/**
 * The two sizes of a bottom sheet, and the grab bar that changes them. It
 * starts collapsed. Dragging the bar up expands it to nearly the full window
 * height, dragging down collapses it, and dragging a collapsed one down closes
 * it. A click, Enter or Space toggles; Arrow Up expands and Arrow Down
 * collapses.
 *
 * Both sizes are explicit min and max heights, so CSS can animate the change
 * without measuring what is in the sheet. During a drag the height (or, below
 * the collapsed height, how far the sheet has slid down) follows the pointer
 * with transitions off; on release the panel's own transition takes over.
 */
export function useSheetExpansion({
  onClose,
  panelRef,
  collapsed
}: {
  onClose: () => void
  panelRef: React.RefObject<HTMLElement | null>
  collapsed: SheetHeights
}): SheetExpansion {
  const [expanded, setExpanded] = useState(false)
  const [drag, setDrag] = useState<{ height: number; slide: number } | null>(null)
  const press = useRef<Press | null>(null)
  /** As the panel last measured while it was collapsed. */
  const collapsedHeight = useRef(0)
  /** The click a drag sends on release is not a press on the bar. */
  const ignoreClick = useRef(false)

  const measure = (): number => {
    const height = panelRef.current?.getBoundingClientRect().height ?? 0
    if (!expanded) collapsedHeight.current = height
    return height
  }
  const resize = (next: boolean): void => {
    measure()
    setExpanded(next)
  }

  /** The press this event belongs to, over now. */
  const release = (event: React.PointerEvent): Press | null => {
    const released = press.current
    if (released?.pointerId !== event.pointerId) return null
    press.current = null
    tryReleasePointerCapture(event.currentTarget, event.pointerId)
    setDrag(null)
    return released
  }

  const target = expanded ? EXPANDED_HEIGHT : null
  return {
    expanded,
    dragging: drag !== null,
    panelStyle:
      drag === null
        ? {
            minHeight: target ?? collapsed.minHeight,
            maxHeight: target ?? collapsed.maxHeight
          }
        : {
            minHeight: `${drag.height}px`,
            maxHeight: `${drag.height}px`,
            translate: drag.slide > 0 ? `0 ${drag.slide}px` : undefined,
            transition: 'none'
          },
    handleProps: {
      'aria-expanded': expanded,
      onPointerDown: (event) => {
        if (event.button !== 0 || press.current !== null) return
        const start = { y: event.clientY, at: performance.now() }
        press.current = {
          pointerId: event.pointerId,
          y: event.clientY,
          height: measure(),
          moved: false,
          path: [start, start]
        }
        trySetPointerCapture(event.currentTarget, event.pointerId)
      },
      onPointerMove: (event) => {
        const held = press.current
        if (held?.pointerId !== event.pointerId) return
        const dy = event.clientY - held.y
        if (!held.moved && Math.abs(dy) < DRAG_SLOP_PX) return
        held.moved = true
        held.path = [held.path[1], { y: event.clientY, at: performance.now() }]
        const least = collapsedHeight.current
        const most = Math.max(least, window.innerHeight - EXPANDED_GAP_PX)
        const wanted = held.height - dy
        setDrag({
          height: Math.min(Math.max(wanted, least), most),
          slide: Math.max(least - wanted, 0)
        })
      },
      onPointerUp: (event) => {
        const held = release(event)
        if (!held?.moved) return
        ignoreClick.current = true
        setTimeout(() => {
          ignoreClick.current = false
        }, 0)
        const dy = event.clientY - held.y
        const now = performance.now()
        const [before, last] = held.path
        const speed =
          now - last.at > FLICK_WINDOW_MS
            ? 0
            : (event.clientY - before.y) / Math.max(1, now - before.at)
        const slide = collapsedHeight.current - (held.height - dy)
        if (slide > 0 && (slide >= CLOSE_DISTANCE_PX || speed >= FLICK_PX_PER_MS * 2)) onClose()
        // The way that changes its size: down for an expanded one, else up.
        else if (
          (expanded ? dy : -dy) >= CHANGE_DISTANCE_PX ||
          (expanded ? speed : -speed) >= FLICK_PX_PER_MS
        )
          setExpanded(!expanded)
      },
      onPointerCancel: release,
      onClick: () => {
        if (!ignoreClick.current) resize(!expanded)
      },
      onKeyDown: (event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        resize(event.key === 'ArrowUp')
      }
    }
  }
}
