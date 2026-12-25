import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOverlay } from '../hooks/useOverlay'
import {
  useSheetExpansion,
  type SheetExpansion,
  type SheetHeights
} from '../hooks/useSheetExpansion'
import CloseButton from './CloseButton'

interface BottomSheetProps<T> {
  /** What it shows; null slides it out. */
  item: T | null
  itemKey: (item: T) => string
  /** Its name for screen readers. */
  label: (item: T) => string
  collapsed?: SheetHeights
  onClose: () => void
  /** What is in it. Every item starts afresh, at the top. */
  children: (item: T, expanded: boolean) => React.ReactNode
}

/**
 * The one frame of the sheets that rise from the bottom of the content area
 * (DESIGN.md §9.3): the soft shade over the page, which takes no presses, the
 * glass panel, ✕ and the grab bar. The page behind stays usable, so it is a
 * dialog that is not modal: `useOverlay` says how it closes. A press on a card
 * that opens one (`data-sheet-opener`) shows that card's item in it.
 */
export default function BottomSheet<T>({
  item,
  ...sheet
}: BottomSheetProps<T>): React.JSX.Element | null {
  const open = item !== null
  // Each opening is a new sheet. The last one stays while it slides out.
  const [last, setLast] = useState({ item, open, opening: 0 })
  if (open !== last.open || (open && item !== last.item))
    setLast({ item: item ?? last.item, open, opening: last.opening + (last.open ? 0 : 1) })
  return last.item === null ? null : (
    <Sheet key={last.opening} {...sheet} item={last.item} open={open} />
  )
}

function Sheet<T>({
  item,
  open,
  itemKey,
  label,
  collapsed = { minHeight: '360px', maxHeight: '34vh' },
  onClose,
  children
}: BottomSheetProps<T> & { item: T; open: boolean }): React.JSX.Element {
  const key = itemKey(item)
  const panel = useRef<HTMLDivElement>(null)
  useOverlay({ open, panel, onClose, item: key, switches: '[data-sheet-opener]' })
  const expansion = useSheetExpansion({ onClose, panelRef: panel, collapsed })
  return (
    <div inert={!open} aria-hidden={!open}>
      <div
        data-testid="sheet-scrim"
        aria-hidden="true"
        className={`pointer-events-none fixed inset-y-0 left-[var(--content-inset-left)] right-[var(--content-inset-right)] z-40 bg-[var(--scrim-soft)] motion-safe:transition-opacity motion-safe:duration-[220ms] ${
          open ? 'opacity-100 starting:opacity-0' : 'opacity-0'
        }`}
      />
      <div
        ref={panel}
        role="dialog"
        aria-label={label(item)}
        data-sheet-expanded={expansion.expanded ? '' : undefined}
        className={`glass-sheet [--glass-clip-radius:var(--radius-panel)_var(--radius-panel)_0_0] fixed bottom-0 left-[var(--content-inset-left)] right-[var(--content-inset-right)] z-50 flex flex-col motion-safe:transition-[translate,min-height,max-height] motion-safe:duration-[220ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0.29,1)] ${
          open ? 'translate-y-0 starting:translate-y-full' : 'translate-y-full'
        }`}
        style={{
          backgroundImage: 'var(--glass-bg)',
          borderTopLeftRadius: 'var(--radius-panel)',
          borderTopRightRadius: 'var(--radius-panel)',
          borderTop: '1px solid var(--glass-border)',
          boxShadow: 'var(--hot-sheet-shadow)',
          ...expansion.panelStyle
        }}
      >
        {/* First, so Tab goes on to what is in the sheet, and beside the box
            that clips, so the rounded corner cannot cut it. */}
        <CloseButton
          onClose={onClose}
          className="absolute top-[var(--space-3)] right-[var(--space-3)] z-10"
        />
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-[var(--radius-panel)]">
          <GrabBar {...expansion} />
          <div
            key={key}
            className="flex min-h-0 flex-1 flex-col gap-[var(--space-4)] overflow-y-auto px-[var(--space-2)] py-[var(--space-4)]"
          >
            {children(item, expansion.expanded)}
          </div>
        </div>
      </div>
    </div>
  )
}

/** The whole top row, so the small pill never has to be hit exactly. */
function GrabBar({ expanded, dragging, handleProps }: SheetExpansion): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={t(expanded ? 'sheet.showLess' : 'sheet.showMore')}
      title={t(expanded ? 'sheet.collapseHint' : 'sheet.expandHint')}
      {...handleProps}
      className={`group flex w-full shrink-0 touch-none select-none justify-center pt-[var(--space-3)] pb-[var(--space-2)] focus:outline-none ${
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      <span
        aria-hidden="true"
        className={`block h-[4px] rounded-full group-hover:bg-[var(--text-faint)] group-focus-visible:bg-[var(--text-dim)] group-focus-visible:ring-1 group-focus-visible:ring-[var(--text-dim)] group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-[var(--glass-information)] motion-safe:transition-[width,background-color] motion-safe:duration-[180ms] ${
          dragging
            ? 'w-[56px] bg-[var(--text-dim)]'
            : 'w-[44px] bg-[var(--border)] group-hover:w-[52px]'
        }`}
      />
    </button>
  )
}
