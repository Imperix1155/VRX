import { useLayoutEffect, useRef, useState } from 'react'
import { useOverlay } from '../hooks/useOverlay'
import { menuNudge, onMenuKey, type MenuPoint } from '../utils/menu'

export const MENU = 'glass glass-information absolute z-30 min-w-[160px] rounded-control p-[4px]'

/**
 * A right-click menu. It is a child of the positioned element `point` was
 * measured in, and absolute there, never fixed: a glass parent's blur would pin
 * a fixed one somewhere else.
 */
export function ContextMenu({
  label,
  point,
  onClose,
  children
}: {
  label: string
  point: MenuPoint
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const menu = useRef<HTMLDivElement>(null)
  const [nudge, setNudge] = useState<MenuPoint>({ x: 0, y: 0 })
  useLayoutEffect(() => {
    const container = menu.current?.parentElement
    if (menu.current && container) setNudge(menuNudge(menu.current, container, point))
  }, [point])
  useOverlay({ open: true, panel: menu, onClose, closesOnWindowBlur: true })
  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className={MENU}
      style={{ left: point.x + nudge.x, top: point.y + nudge.y }}
      onKeyDown={(event) => onMenuKey(event, onClose)}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {children}
    </div>
  )
}

/** Names the lines under it. */
export function MenuHeading({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <p className="px-[10px] pt-[4px] text-[11px] font-semibold text-[var(--text-dim)]">
      {children}
    </p>
  )
}

export function MenuLine(): React.JSX.Element {
  return <div className="mx-[6px] my-[4px] h-px bg-[var(--border)]" />
}

/** One line of a menu. With `checked` it is a choice, and ✓ says it is the one made. */
export function MenuItem({
  checked,
  children,
  ...button
}: { checked?: boolean } & React.ComponentProps<'button'>): React.JSX.Element {
  return (
    <button
      type="button"
      role="menuitem"
      {...button}
      aria-checked={checked}
      // Focus starts on the choice made, or else on the first line.
      data-focus-first={checked === false ? undefined : ''}
      className="flex w-full cursor-pointer items-center gap-[var(--space-2)] rounded-[8px] px-[10px] py-[7px] text-left text-[13px] font-medium whitespace-nowrap text-[var(--text)] hover:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none aria-disabled:cursor-default aria-disabled:text-[var(--text-faint)] aria-disabled:hover:bg-transparent"
    >
      {checked === undefined ? null : (
        <span aria-hidden="true" className="w-[1ch]">
          {checked ? '✓' : ''}
        </span>
      )}
      {children}
    </button>
  )
}
