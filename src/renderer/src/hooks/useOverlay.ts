import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react'
import { rememberFocus } from '../utils/rememberFocus'

interface Overlay {
  panel: RefObject<HTMLElement | null> | null
  close: () => void
}

/** Those open now, the newest last. */
const overlays: Overlay[] = []

/** Everything is inside one without a panel, a mode of the whole page. */
function isInside(inner: Overlay, outer: Overlay): boolean {
  if (outer.panel === null) return true
  return outer.panel.current?.contains(inner.panel?.current ?? null) === true
}

/**
 * What everything does that opens over the page and is not a `Modal`: menus,
 * small panels, friend details and sheets. The page stays usable, and Tab
 * moves freely between the two.
 *
 * - Escape closes the newest one and nothing else.
 * - A press outside closes it. It is the press, not the click, so a drag that
 *   starts inside never closes it on release.
 * - Another one that opens beside it, with the keyboard, closes it too, and
 *   closing it closes what is open inside it, a `Modal` too.
 * - Its `data-focus-first` control has focus first, if it has one. On closing,
 *   focus goes back to where it was, unless it has moved on by then.
 */
export function useOverlay({
  open,
  panel,
  onClose,
  item,
  switches,
  closesOnWindowBlur = false
}: {
  open: boolean
  /** Null while there is nothing to press outside of: only Escape closes it. */
  panel: RefObject<HTMLElement | null> | null
  onClose: () => void
  /** Which of several things it shows: focus goes back to what opened the last one. */
  item?: string
  /** Selector of what shows another item in it. A press there does not close
   *  it, except on a Join pill: it closes, then the click joins. */
  switches?: string
  /** As menus do. */
  closesOnWindowBlur?: boolean
}): void {
  const close = useEffectEvent(onClose)

  useLayoutEffect(() => {
    if (!open) return
    const inside = panel?.current
    const overlay = { panel, close: () => close() }
    for (const other of overlays) if (!isInside(overlay, other)) other.close()
    overlays.push(overlay)
    const listening = new AbortController()
    const { signal } = listening
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        if (overlays.at(-1) !== overlay) return
        event.preventDefault()
        close()
      },
      { signal }
    )
    if (panel !== null) {
      document.addEventListener(
        'pointerdown',
        ({ target }) => {
          if (!(target instanceof Element) || panel.current?.contains(target)) return
          const isSwitch =
            switches !== undefined &&
            target.closest(switches) !== null &&
            target.closest('[data-join-pill]') === null
          if (!isSwitch) close()
        },
        { signal }
      )
    }
    if (closesOnWindowBlur) window.addEventListener('blur', () => close(), { signal })
    return () => {
      overlays.splice(overlays.indexOf(overlay), 1)
      for (const other of overlays) if (isInside(other, overlay)) other.close()
      inside?.querySelectorAll('dialog').forEach((dialog) => dialog.close())
      listening.abort()
    }
  }, [open, panel, switches, closesOnWindowBlur])

  const giveFocusBack = useRef<() => void>(undefined)
  useEffect(() => {
    if (!open) return
    const inside = panel?.current
    giveFocusBack.current = rememberFocus()
    inside?.querySelector<HTMLElement>('[data-focus-first]')?.focus()
    return () => {
      const active = document.activeElement
      // `main` is where a press on plain text leaves it: nowhere, too.
      const isLeft = active === null || active.matches('body, main')
      if (isLeft || inside?.contains(active)) giveFocusBack.current?.()
    }
  }, [open, panel])
  useEffect(() => {
    // Another item, opened from outside.
    if (open && !panel?.current?.contains(document.activeElement))
      giveFocusBack.current = rememberFocus()
  }, [open, panel, item])
}
