/**
 * The Dashboard while reorder mode is on (owner, 2026-11-15; column layout
 * 2026-12). The list is the dashboard grid: each section is a cell as wide as
 * it will be on the dashboard, so the preview is the layout itself. Drag a
 * section to move it, or its right edge to set the width. Up and down move
 * it; left and right change how many columns it uses. A section that is
 * switched off can still be moved.
 */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  cellGridColumn,
  dashboardLayoutPatch,
  isDashboardSpan,
  packDashboardRows,
  resolveDashboardLayout,
  type DashboardCell,
  type DashboardSpan
} from '@shared/dashboardLayout'
import type { DashboardSection } from '@shared/types'
import { dragPreview, moveItem } from '../utils/reorder'
import { useDashboardNarrow } from '../hooks/usePictureColumns'
import { useSettingsStore } from '../stores/settings'
import { SECTION_SETTINGS } from '../utils/dashboardSections'
import { GripIcon, ReorderActions } from './ReorderControls'

const DRAG_SLOP_PX = 4

const WIDTH_KEYS: Record<DashboardSpan, string> = {
  1: 'reorder.width.1',
  2: 'reorder.width.2',
  3: 'reorder.width.3'
}

export default function DashboardReorderList(): React.JSX.Element {
  const { t } = useTranslation()
  const headingId = useId()
  const hintId = useId()
  const dashboardLayout = useSettingsStore((s) => s.settings.dashboardLayout)
  const dashboardSections = useSettingsStore((s) => s.settings.dashboardSections)
  const layout = useMemo(
    () => resolveDashboardLayout({ dashboardLayout, dashboardSections }),
    [dashboardLayout, dashboardSections]
  )
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const narrow = useDashboardNarrow()
  const [announcement, setAnnouncement] = useState('')
  const [preview, setPreview] = useState<DashboardCell[] | null>(null)
  const [draggingSection, setDraggingSection] = useState<DashboardSection | null>(null)
  const previewRef = useRef<DashboardCell[] | null>(null)
  const origin = useRef<DashboardCell[] | null>(null)
  const press = useRef<{
    section: DashboardSection
    pointerId: number
    x: number
    y: number
    active: boolean
    mode: 'move' | 'resize'
  } | null>(null)
  const focusSection = useRef<DashboardSection | null>(null)
  const buttons = useRef(new Map<DashboardSection, HTMLButtonElement>())
  const gridRef = useRef<HTMLOListElement>(null)

  const shown = preview ?? layout
  const cells = packDashboardRows(shown, () => true, narrow ? 1 : 3).flatMap((row) => row.cells)

  const spanAt = (clientX: number, left: number): DashboardSpan => {
    const grid = gridRef.current
    const width = grid?.getBoundingClientRect().width ?? 0
    const gap = 14
    const column = width > 0 ? (width - gap * 2) / 3 : 1
    const taken = clientX - left
    const raw = Math.min(3, Math.max(1, Math.round((taken + gap) / (column + gap))))
    return isDashboardSpan(raw) ? raw : 1
  }

  useLayoutEffect(() => {
    const section = focusSection.current
    if (section === null) return
    focusSection.current = null
    buttons.current.get(section)?.focus()
  }, [shown])

  const commit = (next: readonly DashboardCell[]): void => {
    updateSettings(dashboardLayoutPatch(next))
  }

  const move = (section: DashboardSection, toIndex: number): void => {
    const from = shown.findIndex((cell) => cell.section === section)
    if (from < 0 || toIndex < 0 || toIndex >= shown.length || toIndex === from) return
    focusSection.current = section
    const next = moveItem(shown, from, toIndex)
    commit(next)
    setAnnouncement(
      t('reorder.moved', {
        name: t(SECTION_SETTINGS[section].labelKey),
        position: toIndex + 1,
        count: next.length
      })
    )
  }

  const resize = (section: DashboardSection, span: DashboardSpan): void => {
    const current = shown.find((cell) => cell.section === section)
    if (current === undefined || current.span === span) return
    focusSection.current = section
    commit(shown.map((cell) => (cell.section === section ? { ...cell, span } : cell)))
    setAnnouncement(
      t('reorder.widthChanged', {
        name: t(SECTION_SETTINGS[section].labelKey),
        width: t(WIDTH_KEYS[span])
      })
    )
  }

  const endDrag = (commitPreview: boolean): void => {
    const next = previewRef.current
    const started = origin.current
    press.current = null
    origin.current = null
    previewRef.current = null
    setPreview(null)
    setDraggingSection(null)
    if (commitPreview && next !== null && started !== null) {
      const moved = next.find((cell, index) => cell.section !== started[index]?.section)
      const resized = next.find((cell, index) => cell.span !== started[index]?.span)
      if (moved !== undefined) {
        const index = next.findIndex((cell) => cell.section === moved.section)
        commit(next)
        setAnnouncement(
          t('reorder.moved', {
            name: t(SECTION_SETTINGS[moved.section].labelKey),
            position: index + 1,
            count: next.length
          })
        )
      } else if (resized !== undefined) {
        commit(next)
        setAnnouncement(
          t('reorder.widthChanged', {
            name: t(SECTION_SETTINGS[resized.section].labelKey),
            width: t(WIDTH_KEYS[resized.span])
          })
        )
      }
    }
  }

  return (
    <section aria-labelledby={headingId} data-dashboard-reorder="">
      <div className="mx-[2px] mb-[var(--space-3)] flex flex-wrap items-center justify-between gap-[var(--space-3)]">
        <div className="min-w-0">
          <h2
            id={headingId}
            className="canvas-text font-[family-name:var(--font-mono)] text-[18px] font-normal tracking-[2px] uppercase text-[var(--text-dim)]"
          >
            {t('reorder.dashboardHeading')}
          </h2>
          <p id={hintId} className="canvas-text text-xs text-[var(--text-dim)]">
            {t('reorder.dashboardHint')}
          </p>
        </div>
        <ReorderActions />
      </div>
      <ol ref={gridRef} className="dashboard-grid list-none" data-narrow={narrow ? '' : undefined}>
        {cells.map((cell) => {
          const { labelKey, setting } = SECTION_SETTINGS[cell.section]
          const name = t(labelKey)
          const dragging = draggingSection === cell.section
          return (
            <li
              key={cell.section}
              data-reorder-section={cell.section}
              data-span={cell.span}
              className="min-w-0"
              style={{ gridColumn: cellGridColumn(cell.span, narrow) }}
            >
              <button
                type="button"
                aria-label={name}
                aria-describedby={hintId}
                ref={(element) => {
                  if (element) buttons.current.set(cell.section, element)
                  else buttons.current.delete(cell.section)
                }}
                data-reorder-item=""
                data-dragging={dragging ? 'true' : undefined}
                onPointerDown={(event) => {
                  if (event.button !== 0 || press.current !== null) return
                  if ((event.target as HTMLElement).closest('[data-resize-handle]')) return
                  origin.current = shown.map((item) => ({ ...item }))
                  press.current = {
                    section: cell.section,
                    pointerId: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                    active: false,
                    mode: 'move'
                  }
                  event.currentTarget.setPointerCapture?.(event.pointerId)
                }}
                onPointerMove={(event) => {
                  const current = press.current
                  if (current === null || current.pointerId !== event.pointerId) return
                  if (current.section !== cell.section || current.mode === 'resize') return
                  const distance = Math.hypot(event.clientX - current.x, event.clientY - current.y)
                  if (!current.active && distance < DRAG_SLOP_PX) return
                  if (!current.active) setDraggingSection(current.section)
                  current.active = true
                  const hit = document.elementFromPoint(event.clientX, event.clientY)
                  const target = hit
                    ?.closest('[data-reorder-section]')
                    ?.getAttribute('data-reorder-section')
                  const base = origin.current
                  if (base === null) return
                  const next = dragPreview(
                    base,
                    current.section,
                    target ?? null,
                    previewRef.current ?? base,
                    (item) => item.section
                  )
                  const held = previewRef.current
                  const same =
                    held !== null &&
                    held.length === next.length &&
                    held.every(
                      (cell, index) =>
                        cell.section === next[index]?.section && cell.span === next[index]?.span
                    )
                  previewRef.current = next
                  if (!same) setPreview(next)
                }}
                onPointerUp={(event) => {
                  if (press.current?.pointerId !== event.pointerId) return
                  event.currentTarget.releasePointerCapture?.(event.pointerId)
                  endDrag(press.current.active)
                }}
                onPointerCancel={() => endDrag(false)}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault()
                    const index = shown.findIndex((item) => item.section === cell.section)
                    move(cell.section, index + (event.key === 'ArrowUp' ? -1 : 1))
                  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    const next = (cell.span +
                      (event.key === 'ArrowRight' ? 1 : -1)) as DashboardSpan
                    if (next < 1 || next > 3) return
                    resize(cell.section, next)
                  } else if (event.key === 'Escape' && previewRef.current !== null) {
                    event.preventDefault()
                    endDrag(false)
                  }
                }}
                className="glass glass-layer reorder-item relative flex w-full items-center gap-[var(--space-3)] px-[var(--space-4)] py-[var(--space-3)] pr-[var(--space-6)] text-left text-sm font-medium text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
              >
                <span
                  data-resize-handle=""
                  aria-hidden="true"
                  className="absolute inset-y-0 right-0 w-3 cursor-ew-resize"
                  onPointerDown={(event) => {
                    if (event.button !== 0 || press.current !== null) return
                    event.stopPropagation()
                    event.preventDefault()
                    origin.current = shown.map((item) => ({ ...item }))
                    press.current = {
                      section: cell.section,
                      pointerId: event.pointerId,
                      x: event.clientX,
                      y: event.clientY,
                      active: true,
                      mode: 'resize'
                    }
                    event.currentTarget.setPointerCapture?.(event.pointerId)
                  }}
                  onPointerMove={(event) => {
                    event.stopPropagation()
                    const current = press.current
                    if (current === null || current.pointerId !== event.pointerId) return
                    if (current.section !== cell.section || current.mode !== 'resize') return
                    const li = event.currentTarget.closest('li')
                    const base = origin.current
                    if (li === null || base === null) return
                    const span = spanAt(event.clientX, li.getBoundingClientRect().left)
                    const next = base.map((item) =>
                      item.section === current.section ? { ...item, span } : item
                    )
                    const held = previewRef.current
                    const same =
                      held !== null &&
                      held.length === next.length &&
                      held.every(
                        (item, index) =>
                          item.section === next[index]?.section && item.span === next[index]?.span
                      )
                    previewRef.current = next
                    if (!same) setPreview(next)
                  }}
                  onPointerUp={(event) => {
                    event.stopPropagation()
                    if (press.current?.pointerId !== event.pointerId) return
                    event.currentTarget.releasePointerCapture?.(event.pointerId)
                    endDrag(true)
                  }}
                  onPointerCancel={(event) => {
                    event.stopPropagation()
                    endDrag(false)
                  }}
                />
                <span className="min-w-0 truncate">{name}</span>
                <span className="shrink-0 text-xs font-normal text-[var(--text-dim)]">
                  {t(WIDTH_KEYS[cell.span])}
                </span>
                {settings[setting] ? null : (
                  <span className="glass-chip shrink-0 rounded-full border border-[var(--border)] px-[8px] text-[11px] leading-[18px] font-semibold text-[var(--text-dim)]">
                    {t('reorder.sectionOff')}
                  </span>
                )}
                <GripIcon className="ml-auto text-[var(--text-faint)]" />
              </button>
            </li>
          )
        })}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}
