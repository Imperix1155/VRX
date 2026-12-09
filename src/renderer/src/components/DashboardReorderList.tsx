/**
 * The Dashboard while reorder mode is on. The grid is the same one the
 * dashboard paints (`packDashboardRows`), so a block sits where it will sit
 * after Done. Dragging lifts a block: a ghost follows the pointer and the
 * other blocks move into the gap. Dragging the right edge resizes the block
 * with the pointer and snaps to a third, a half, two thirds or full width.
 * Up and down move a block. Left and right change its width.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_COLUMNS,
  cellGridColumn,
  cycleDashboardSpan,
  dashboardLayoutPatch,
  packDashboardRows,
  resolveDashboardLayout,
  spanFromGridX,
  type DashboardBlock,
  type DashboardCell,
  type DashboardSpan
} from '@shared/dashboardLayout'
import { asTranslate, type Translate } from '../i18n/translate'
import { moveItem } from '../utils/reorder'
import { useDashboardNarrow } from '../hooks/usePictureColumns'
import { useSettingsStore } from '../stores/settings'
import { SECTION_SETTINGS } from '../utils/dashboardSections'
import { GripIcon, ReorderActions } from './ReorderControls'

const DRAG_SLOP_PX = 4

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

interface Gesture {
  mode: 'move' | 'resize'
  section: DashboardBlock
  pointerId: number
  origin: DashboardCell[]
  active: boolean
}

export default function DashboardReorderList(): React.JSX.Element {
  const { t } = useTranslation()
  const translate = asTranslate(t)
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
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const [gridOrigin, setGridOrigin] = useState<{ left: number; top: number } | null>(null)
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  const gridRef = useRef<HTMLOListElement>(null)
  const buttons = useRef(new Map<DashboardBlock, HTMLButtonElement>())
  const focusSection = useRef<DashboardBlock | null>(null)
  const stopGesture = useRef<(() => void) | null>(null)
  const previewRef = useRef<DashboardCell[] | null>(null)

  const shown = preview ?? layout
  const columns = narrow ? 1 : DASHBOARD_COLUMNS
  // While the edge is dragged, that block keeps the snapped width so the
  // snap is visible. Fill applies again on release, the same way the dashboard does.
  const packing =
    gesture?.mode === 'resize'
      ? shown.map((cell) =>
          cell.section === gesture.section ? { ...cell, alone: 'keep' as const } : cell
        )
      : shown
  const cells = packDashboardRows(packing, () => true, columns).flatMap((row) => row.cells)

  useEffect(() => () => stopGesture.current?.(), [])

  useLayoutEffect(() => {
    const section = focusSection.current
    if (section === null) return
    focusSection.current = null
    buttons.current.get(section)?.focus()
  }, [shown])

  const commit = (next: readonly DashboardCell[]): void => {
    updateSettings(dashboardLayoutPatch(next))
  }

  const finish = (
    next: DashboardCell[] | null,
    origin: DashboardCell[],
    commitChange: boolean
  ): void => {
    stopGesture.current?.()
    stopGesture.current = null
    previewRef.current = null
    setGesture(null)
    setPreview(null)
    setPointer(null)
    setGridOrigin(null)
    setLiveWidth(null)
    if (!commitChange || next === null) return
    const moved = next.find((cell, index) => cell.section !== origin[index]?.section)
    const resized = next.find((cell, index) => cell.span !== origin[index]?.span)
    if (moved !== undefined) {
      const index = next.findIndex((cell) => cell.section === moved.section)
      commit(next)
      setAnnouncement(
        t('reorder.moved', {
          name: sectionName(moved.section, translate),
          position: index + 1,
          count: next.length
        })
      )
    } else if (resized !== undefined) {
      commit(next)
      setAnnouncement(
        t('reorder.widthChanged', {
          name: sectionName(resized.section, translate),
          width: t(WIDTH_KEYS[resized.span])
        })
      )
    }
  }

  const move = (section: DashboardBlock, toIndex: number): void => {
    const from = shown.findIndex((cell) => cell.section === section)
    if (from < 0 || toIndex < 0 || toIndex >= shown.length || toIndex === from) return
    focusSection.current = section
    const next = moveItem(shown, from, toIndex)
    commit(next)
    setAnnouncement(
      t('reorder.moved', {
        name: sectionName(section, translate),
        position: toIndex + 1,
        count: next.length
      })
    )
  }

  const resize = (section: DashboardBlock, span: DashboardSpan): void => {
    const current = shown.find((cell) => cell.section === section)
    if (current === undefined || current.span === span) return
    focusSection.current = section
    commit(shown.map((cell) => (cell.section === section ? { ...cell, span } : cell)))
    setAnnouncement(
      t('reorder.widthChanged', {
        name: sectionName(section, translate),
        width: t(WIDTH_KEYS[span])
      })
    )
  }

  const begin = (
    mode: 'move' | 'resize',
    section: DashboardBlock,
    event: React.PointerEvent
  ): void => {
    if (event.button !== 0 || stopGesture.current !== null) return
    event.preventDefault()
    event.stopPropagation()
    const origin = shown.map((cell) => ({ ...cell }))
    let active = mode === 'resize'
    // The right edge is measured from where the block started, not from the
    // grid. A block in the second half of a row would otherwise count the
    // columns in front of it and snap to full width on a press with no move.
    const blockLeft = (
      event.currentTarget.closest('li') ?? event.currentTarget
    ).getBoundingClientRect().left
    const session = { mode, section, pointerId: event.pointerId, origin, blockLeft }
    setGesture({ ...session, active })
    if (mode === 'resize') setPointer({ x: event.clientX, y: event.clientY })
    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== session.pointerId) return
      const grid = gridRef.current?.getBoundingClientRect()
      if (!active) {
        if (Math.hypot(ev.clientX - event.clientX, ev.clientY - event.clientY) < DRAG_SLOP_PX)
          return
        active = true
        setGesture({ ...session, active })
      }
      setPointer({ x: ev.clientX, y: ev.clientY })
      if (grid !== undefined) setGridOrigin({ left: grid.left, top: grid.top })
      if (session.mode === 'resize') {
        if (grid === undefined) return
        const span = narrow ? 6 : spanFromGridX(ev.clientX, session.blockLeft, grid.width)
        setLiveWidth(Math.max(48, ev.clientX - session.blockLeft))
        const next = session.origin.map((cell) =>
          cell.section === session.section ? { ...cell, span } : cell
        )
        previewRef.current = next
        setPreview(next)
        return
      }
      const hit = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest('[data-reorder-section]')
        ?.getAttribute('data-reorder-section')
      if (hit === null || hit === undefined || hit === session.section) return
      const from = session.origin.findIndex((cell) => cell.section === session.section)
      const to = session.origin.findIndex((cell) => cell.section === hit)
      if (from < 0 || to < 0) return
      const next = moveItem(session.origin, from, to)
      previewRef.current = next
      setPreview(next)
    }
    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== session.pointerId) return
      const grid = gridRef.current
      let next: DashboardCell[] | null = null
      if (active && session.mode === 'resize' && grid !== null) {
        const box = grid.getBoundingClientRect()
        const span = narrow ? 6 : spanFromGridX(ev.clientX, session.blockLeft, box.width)
        next = session.origin.map((cell) =>
          cell.section === session.section ? { ...cell, span } : cell
        )
      } else if (active && session.mode === 'move') {
        next = previewRef.current
      }
      finish(next, session.origin, active && next !== null)
    }
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      finish(null, session.origin, false)
    }
    const onCancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== session.pointerId) return
      finish(null, session.origin, false)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onCancel)
    document.addEventListener('keydown', onKey, true)
    stopGesture.current = () => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onCancel)
      document.removeEventListener('keydown', onKey, true)
    }
  }

  const dragging = gesture?.active === true && gesture.mode === 'move' ? gesture.section : null

  return (
    <section aria-labelledby={headingId} data-dashboard-reorder="" className="relative">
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
      <ol
        ref={gridRef}
        className="dashboard-grid relative list-none"
        data-narrow={narrow ? '' : undefined}
      >
        {cells.map((cell) => {
          const name = sectionName(cell.section, translate)
          const off = cell.section !== 'stats' && !settings[SECTION_SETTINGS[cell.section].setting]
          const resizing =
            gesture?.active === true &&
            gesture.mode === 'resize' &&
            gesture.section === cell.section
          const placeholder = dragging === cell.section
          return (
            <li
              key={cell.section}
              data-reorder-section={cell.section}
              data-span={cell.placed}
              data-asked={cell.span}
              data-drop-placeholder={placeholder ? '' : undefined}
              data-snap-preview={resizing ? '' : undefined}
              className="relative min-w-0"
              style={{ gridColumn: cellGridColumn(cell.placed, narrow) }}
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
                data-dragging={dragging === cell.section ? 'true' : undefined}
                onPointerDown={(event) => begin('move', cell.section, event)}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                    event.preventDefault()
                    const index = shown.findIndex((item) => item.section === cell.section)
                    move(cell.section, index + (event.key === 'ArrowUp' ? -1 : 1))
                  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    resize(
                      cell.section,
                      cycleDashboardSpan(cell.span, event.key === 'ArrowRight' ? 1 : -1)
                    )
                  }
                }}
                style={
                  resizing && liveWidth !== null
                    ? { width: liveWidth, maxWidth: 'none' }
                    : undefined
                }
                className={[
                  'glass glass-layer reorder-item relative flex w-full items-center gap-[var(--space-3)] px-[var(--space-4)] py-[var(--space-3)] pr-[var(--space-8)] text-left text-sm font-medium text-[var(--text)]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]',
                  placeholder ? 'opacity-40' : '',
                  resizing ? 'outline outline-2 outline-dashed outline-[var(--text-dim)]' : ''
                ].join(' ')}
              >
                <span
                  data-resize-handle=""
                  aria-hidden="true"
                  className="absolute inset-y-0 right-0 z-10 w-8 cursor-ew-resize"
                  onPointerDown={(event) => begin('resize', cell.section, event)}
                >
                  <span className="absolute inset-y-2 right-[6px] w-[3px] rounded-full bg-[var(--text-faint)]" />
                </span>
                <span className="min-w-0 truncate">{name}</span>
                <span className="shrink-0 text-xs font-normal text-[var(--text-dim)]">
                  {t(WIDTH_KEYS[cell.span])}
                </span>
                {off ? (
                  <span className="glass-chip shrink-0 rounded-full border border-[var(--border)] px-[8px] text-[11px] leading-[18px] font-semibold text-[var(--text-dim)]">
                    {t('reorder.sectionOff')}
                  </span>
                ) : null}
                <GripIcon className="ml-auto text-[var(--text-faint)]" />
              </button>
            </li>
          )
        })}
        {gesture?.mode === 'resize' && gesture.active && pointer !== null && gridOrigin !== null ? (
          <span
            data-resize-pointer=""
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-[var(--text)]"
            style={{ left: pointer.x - gridOrigin.left }}
          />
        ) : null}
        {dragging !== null && pointer !== null && gridOrigin !== null ? (
          <div
            data-reorder-ghost=""
            className="glass glass-information pointer-events-none absolute z-30 min-w-[160px] rounded-control px-[var(--space-4)] py-[var(--space-3)] text-sm font-medium text-[var(--text)] opacity-80 shadow-[var(--seg-bubble-shadow)]"
            style={{ left: pointer.x - gridOrigin.left + 12, top: pointer.y - gridOrigin.top + 12 }}
          >
            {sectionName(dragging, translate)}
          </div>
        ) : null}
      </ol>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}
