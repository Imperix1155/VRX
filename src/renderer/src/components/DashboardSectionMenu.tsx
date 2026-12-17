/**
 * Right-click menu for one dashboard block (the number row or a section).
 * Width, what a short row does, and moving, without opening reorder mode.
 * The menu is absolute in the page, the same way `ReorderMenu` is, so a
 * section's overflow clip cannot cut it off.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_SPANS,
  dashboardLayoutPatch,
  type DashboardAlone,
  type DashboardBlock,
  type DashboardSpan
} from '@shared/dashboardLayout'
import type { MenuPoint } from '../hooks/useReorderMode'
import { asTranslate, type Translate } from '../i18n/translate'
import { useReorderMode } from '../hooks/useReorderMode'
import { moveItem } from '../utils/reorder'
import { useSettingsStore } from '../stores/settings'
import { SECTION_SETTINGS } from '../utils/dashboardSections'
import { GripIcon } from './ReorderControls'

const MENU_EDGE_PX = 6

const ITEM =
  'flex w-full cursor-pointer items-center gap-[var(--space-2)] rounded-[8px] px-[10px] py-[7px] text-left text-[13px] font-medium whitespace-nowrap text-[var(--text)] hover:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none'

const WIDTH_KEYS: Record<DashboardSpan, string> = {
  2: 'reorder.width.2',
  3: 'reorder.width.3',
  4: 'reorder.width.4',
  6: 'reorder.width.6'
}

function sectionName(section: DashboardBlock, t: Translate): string {
  if (section === 'stats') return t('reorder.stats')
  return t(SECTION_SETTINGS[section].labelKey)
}

export function DashboardSectionMenu({
  section,
  point,
  onClose
}: {
  section: DashboardBlock
  point: MenuPoint
  onClose: (restoreFocus?: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const translate = asTranslate(t)
  const { start } = useReorderMode()
  const menuRef = useRef<HTMLDivElement>(null)
  const [nudge, setNudge] = useState({ x: 0, y: 0 })
  const layout = useSettingsStore((s) => s.settings.dashboardLayout)
  const dashboardCompact = useSettingsStore((s) => s.settings.dashboardCompact)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const cell = layout.find((item) => item.section === section)
  const index = layout.findIndex((item) => item.section === section)
  const name = sectionName(section, translate)
  const compact = section === 'hot' || section === 'popular' ? dashboardCompact[section] : null

  useLayoutEffect(() => {
    const menu = menuRef.current
    const container = menu?.parentElement
    if (!menu || !container) return
    const overX = point.x + menu.offsetWidth + MENU_EDGE_PX - container.clientWidth
    const overY = point.y + menu.offsetHeight + MENU_EDGE_PX - container.clientHeight
    setNudge({
      x: Math.min(0, Math.max(-overX, MENU_EDGE_PX - point.x)),
      y: Math.min(0, Math.max(-overY, MENU_EDGE_PX - point.y))
    })
    const checked = menu.querySelector<HTMLElement>('[aria-checked="true"]')
    ;(
      checked ?? menu.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]')
    )?.focus()
  }, [point])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && menuRef.current?.contains(target)) return
      onClose()
    }
    const onBlur = (): void => onClose()
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('blur', onBlur)
    }
  }, [onClose])

  const write = (next: typeof layout): void => {
    updateSettings(dashboardLayoutPatch(next))
    onClose(true)
  }

  const items = (): HTMLElement[] => [
    ...(menuRef.current?.querySelectorAll<HTMLElement>(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'
    ) ?? [])
  ]

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={t('reorder.sectionMenu', { name })}
      data-section-menu={section}
      className="glass glass-information absolute z-30 min-w-[196px] rounded-control p-[4px]"
      style={{ left: point.x + nudge.x, top: point.y + nudge.y }}
      onKeyDown={(event) => {
        const list = items()
        const current = list.indexOf(document.activeElement as HTMLElement)
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose(true)
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const step = event.key === 'ArrowDown' ? 1 : -1
          const next = list[(current + step + list.length) % list.length]
          next?.focus()
        } else if (event.key === 'Enter' || event.key === ' ') {
          const choice = list[current]
          if (choice === undefined) return
          event.preventDefault()
          choice.click()
        } else if (event.key === 'Tab') {
          onClose(true)
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <p className="px-[10px] pt-[4px] text-[11px] font-semibold text-[var(--text-dim)]">
        {t('reorder.widthLabel')}
      </p>
      {DASHBOARD_SPANS.map((span) => (
        <button
          key={span}
          type="button"
          role="menuitemradio"
          aria-checked={cell?.span === span}
          className={ITEM}
          onClick={() => {
            if (cell === undefined || cell.span === span) {
              onClose(true)
              return
            }
            write(layout.map((item) => (item.section === section ? { ...item, span } : item)))
          }}
        >
          <span aria-hidden="true" className="w-[1ch]">
            {cell?.span === span ? '✓' : ''}
          </span>
          {t(WIDTH_KEYS[span])}
        </button>
      ))}
      <p className="mt-[4px] px-[10px] pt-[4px] text-[11px] font-semibold text-[var(--text-dim)]">
        {t('reorder.alone.label')}
      </p>
      {(['fill', 'keep'] as const satisfies readonly DashboardAlone[]).map((alone) => (
        <button
          key={alone}
          type="button"
          role="menuitemradio"
          aria-checked={cell?.alone === alone}
          className={ITEM}
          onClick={() => {
            if (cell === undefined || cell.alone === alone) {
              onClose(true)
              return
            }
            write(layout.map((item) => (item.section === section ? { ...item, alone } : item)))
          }}
        >
          <span aria-hidden="true" className="w-[1ch]">
            {cell?.alone === alone ? '✓' : ''}
          </span>
          {t(alone === 'fill' ? 'reorder.alone.fill' : 'reorder.alone.keep')}
        </button>
      ))}
      {compact !== null ? (
        <>
          <div className="mx-[6px] my-[4px] h-px bg-[var(--border)]" />
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={compact}
            className={ITEM}
            onClick={() => {
              if (section !== 'hot' && section !== 'popular') return
              updateSettings({
                dashboardCompact: { ...dashboardCompact, [section]: !compact }
              })
              onClose(true)
            }}
          >
            <span aria-hidden="true" className="w-[1ch]">
              {compact ? '✓' : ''}
            </span>
            {t('settings.dashboard.sections.compact')}
          </button>
        </>
      ) : null}
      <div className="mx-[6px] my-[4px] h-px bg-[var(--border)]" />
      <button
        type="button"
        role="menuitem"
        aria-disabled={index <= 0 || undefined}
        className={ITEM}
        onClick={() => {
          if (index <= 0) return
          write(moveItem(layout, index, index - 1))
        }}
      >
        {t('reorder.moveUp')}
      </button>
      <button
        type="button"
        role="menuitem"
        aria-disabled={index < 0 || index >= layout.length - 1 || undefined}
        className={ITEM}
        onClick={() => {
          if (index < 0 || index >= layout.length - 1) return
          write(moveItem(layout, index, index + 1))
        }}
      >
        {t('reorder.moveDown')}
      </button>
      <button
        type="button"
        role="menuitem"
        className={ITEM}
        onClick={() => {
          start()
          onClose(true)
        }}
      >
        <GripIcon className="text-[var(--text-dim)]" />
        {t('reorder.start')}
      </button>
    </div>
  )
}
