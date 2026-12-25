import { useEffect, useId, useRef, useState } from 'react'
import { useOverlay } from '../hooks/useOverlay'
import { reveal } from '../utils/reveal'

/** Where it opens. `above` in line with the button's right edge; `below` under
 *  the whole row the button is in, which must be positioned. */
const PLACEMENTS = {
  above: {
    root: 'relative',
    box: 'right-0 bottom-[calc(100%+var(--space-2))]',
    panel: 'origin-bottom-right'
  },
  below: {
    root: 'contents',
    box: 'left-0 top-[calc(100%+var(--space-2))]',
    panel: 'origin-top-left'
  }
}

export type PanelPlacement = keyof typeof PLACEMENTS

/**
 * The small panel behind a button: the favorite star's, the alerts bell's and
 * Settings' "Order". It springs out of the button, its rows one after another,
 * and stays mounted while folded, so it can fold back into it.
 */
export default function SmallPanel({
  label,
  icon,
  button,
  placement = 'above',
  className,
  children
}: {
  label: string
  /** With it, the label is also shown, as the panel's heading. */
  icon?: React.ReactNode
  button: (toggle: {
    'aria-expanded': boolean
    'aria-controls': string
    onClick: () => void
  }) => React.ReactNode
  placement?: PanelPlacement
  /** Its width. */
  className: string
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  // It has the panel's full size at once, while the panel in it still grows.
  const box = useRef<HTMLDivElement>(null)
  useOverlay({ open, panel: root, onClose: () => setOpen(false) })
  useEffect(() => {
    if (open) reveal(box.current)
  }, [open])
  const place = PLACEMENTS[placement]
  return (
    <div ref={root} className={place.root}>
      {button({ 'aria-expanded': open, 'aria-controls': id, onClick: () => setOpen(!open) })}
      <div
        ref={box}
        id={id}
        role="group"
        aria-label={label}
        inert={!open}
        aria-hidden={!open}
        className={`absolute z-20 ${place.box} ${className}`}
      >
        <div
          data-open={open}
          className={`small-panel glass glass-information flex flex-col gap-[var(--space-3)] p-[var(--space-3)] ${place.panel}`}
        >
          {icon ? (
            <div className="flex items-center gap-[var(--space-2)]">
              {icon}
              <h3 className="text-[10.5px] font-semibold tracking-widest text-[var(--text-dim)] uppercase">
                {label}
              </h3>
            </div>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  )
}
