/** What quick reorder (owner, 2026-11-15) shows: the grip on a row that can be
 *  moved, its right-click menu, and its buttons. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useReorderMode } from '../hooks/useReorderMode'
import type { MenuPoint } from '../utils/menu'
import { ContextMenu, MenuItem } from './ContextMenu'

/** Six dots: the "you can drag this" mark. Decorative; the hint says it in words. */
export function GripIcon({ className = '' }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 10 16"
      width="10"
      height="16"
      aria-hidden="true"
      data-reorder-grip=""
      className={`shrink-0 fill-current ${className}`}
    >
      <circle cx="2.5" cy="3" r="1.3" />
      <circle cx="7.5" cy="3" r="1.3" />
      <circle cx="2.5" cy="8" r="1.3" />
      <circle cx="7.5" cy="8" r="1.3" />
      <circle cx="2.5" cy="13" r="1.3" />
      <circle cx="7.5" cy="13" r="1.3" />
    </svg>
  )
}

/** The right-click menu of the sidebar and the Dashboard: "Reorder", or "Done"
 *  while reorder mode is on, under what the menu of one section adds. */
export function ReorderMenu({
  label,
  point,
  onClose,
  children
}: {
  label?: string
  point: MenuPoint
  onClose: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const { on, start, stop } = useReorderMode()
  return (
    <ContextMenu label={label ?? t('reorder.menuAria')} point={point} onClose={onClose}>
      {children}
      <MenuItem
        onClick={() => {
          if (on) stop()
          else start()
          onClose()
        }}
      >
        <GripIcon className="text-[var(--text-dim)]" />
        {t(on ? 'common.done' : 'reorder.start')}
      </MenuItem>
    </ContextMenu>
  )
}

const ACTION_CLASS =
  'rounded-control bg-[var(--control-fill)] px-[var(--space-2)] py-[var(--space-2)] text-xs whitespace-nowrap ' +
  'hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] cursor-pointer ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)] ' +
  'motion-safe:transition-colors'

/**
 * "Reset order" and "Done", shown wherever reorder mode is on. Reset stays
 * focusable when there is nothing to reset (`aria-disabled`), so a press never
 * drops keyboard focus. `fill` makes the two share the whole row.
 */
export function ReorderActions({ fill = false }: { fill?: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const { stop, reset, isDefault } = useReorderMode()
  const [announcement, setAnnouncement] = useState('')
  const grow = fill ? 'flex-auto' : 'px-[var(--space-3)]'
  return (
    <div className="flex shrink-0 items-center gap-[var(--space-2)]" data-reorder-actions="">
      <button
        type="button"
        title={t('reorder.resetNote')}
        aria-disabled={isDefault || undefined}
        className={`${ACTION_CLASS} ${grow} ${isDefault ? 'text-[var(--text-faint)]' : 'text-[var(--text-dim)]'}`}
        onClick={() => {
          if (isDefault) return
          reset()
          setAnnouncement(t('reorder.resetDone'))
        }}
      >
        {t('reorder.reset')}
      </button>
      <button
        type="button"
        className={`${ACTION_CLASS} ${grow} font-semibold text-[var(--text)]`}
        onClick={stop}
      >
        {t('common.done')}
      </button>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
