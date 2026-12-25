import { useCallback, useRef, useState } from 'react'

/**
 * What a page's open sheet shows, and the card that opened it. Closing gives
 * keyboard focus back to that card, or to `focusFallbackRef` once the card has
 * left the page, and never scrolls there.
 */
export function useSheetSelection<Item, Fallback extends HTMLElement = HTMLElement>(): {
  selected: Item | null
  open: (item: Item, opener: HTMLElement) => void
  close: () => void
  /** Closes and leaves keyboard focus alone: something else took over. */
  drop: () => void
  focusFallbackRef: React.RefObject<Fallback | null>
} {
  const [selected, setSelected] = useState<Item | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const focusFallbackRef = useRef<Fallback | null>(null)
  const open = useCallback((item: Item, opener: HTMLElement) => {
    openerRef.current = opener
    setSelected(item)
  }, [])
  const drop = useCallback(() => {
    openerRef.current = null
    setSelected(null)
  }, [])
  const close = useCallback(() => {
    const opener = openerRef.current
    drop()
    const target = opener?.isConnected ? opener : focusFallbackRef.current
    target?.focus({ preventScroll: true })
  }, [drop])
  return { selected, open, close, drop, focusFallbackRef }
}
