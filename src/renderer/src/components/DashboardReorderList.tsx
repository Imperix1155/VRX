/**
 * Reorder draws the dashboard grid at the width each block asked for
 * (`packEditRows`). The hatched area beside a block is what Expand to fill
 * adds on the real dashboard. Dragging lifts a block and keeps the point
 * you grabbed under the pointer. Dragging the right edge follows the pointer,
 * with a translucent box of the snapped width. Up and down move a focused
 * block. Left and right change its width. Escape cancels a drag.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_COLUMNS,
  cellGridColumn,
  cycleDashboardSpan,
  dashboardLayoutPatch,
  dashboardSectionWidth,
  packEditRows,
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

function insertSection(
  layout: readonly DashboardCell[],
  section: DashboardBlock,
  index: number
): DashboardCell[] {
  const cell = layout.find((item) => item.section === section)
  if (cell === undefined) return layout.map((item) => ({ ...item }))
  const rest = layout.filter((item) => item.section !== section)
  const at = Math.max(0, Math.min(index, rest.length))
  return [...rest.slice(0, at), { ...cell }, ...rest.slice(at)]
}

interface DropTarget {
  index: number
  kind: 'beside' | 'row'
  anchor: DashboardBlock | null
  side: 'left' | 'right'
  /** Distance from the top of the grid, for a between-rows bar. */
  y: number
}

function dropFromPointer(
  order: readonly DashboardCell[],
  dragged: DashboardBlock,
  x: number,
  y: number,
  rectOf: (section: DashboardBlock) => DOMRect | null,
  gridTop: number
): DropTarget {
  const rest = order.filter((cell) => cell.section !== dragged)
  const placed = rest
    .map((cell) => ({ cell, rect: rectOf(cell.section) }))
    .filter((item): item is { cell: DashboardCell; rect: DOMRect } => item.rect !== null)
  if (placed.length === 0) return { index: 0, kind: 'row', anchor: null, side: 'left', y: 0 }
  const bands: { top: number; bottom: number; items: typeof placed }[] = []
  for (const item of placed) {
    const band = bands.find((row) => Math.abs(row.top - item.rect.top) < 8)
    if (band) {
      band.items.push(item)
      band.bottom = Math.max(band.bottom, item.rect.bottom)
    } else bands.push({ top: item.rect.top, bottom: item.rect.bottom, items: [item] })
  }
  bands.sort((a, b) => a.top - b.top)
  for (const band of bands) band.items.sort((a, b) => a.rect.left - b.rect.left)

  for (let i = 0; i < bands.length; i++) {
    const above = bands[i]
    const below = bands[i + 1]
    if (above && below && y > above.bottom - 8 && y < below.top + 8) {
      const anchor = below.items[0]?.cell.section ?? null
      const index =
        anchor === null ? rest.length : rest.findIndex((cell) => cell.section === anchor)
      return { index, kind: 'row', anchor, side: 'left', y: above.bottom - gridTop + 4 }
    }
  }
  const last = bands[bands.length - 1]
  if (last && y > last.bottom + 10) {
    return {
      index: rest.length,
      kind: 'row',
      anchor: last.items[last.items.length - 1]?.cell.section ?? null,
      side: 'right',
      y: last.bottom - gridTop + 8
    }
  }
  const band = bands.find((row) => y >= row.top - 6 && y <= row.bottom + 6) ?? bands[0]
  if (!band) return { index: 0, kind: 'row', anchor: null, side: 'left', y: 0 }
  let target = band.items[0]
  for (const item of band.items) if (x >= item.rect.left) target = item
  if (!target) return { index: 0, kind: 'row', anchor: null, side: 'left', y: 0 }
  const before = x < target.rect.left + target.rect.width / 2
  const index = rest.findIndex((cell) => cell.section === target.cell.section)
  return {
    index: before ? index : index + 1,
    kind: 'beside',
    anchor: target.cell.section,
    side: before ? 'left' : 'right',
    y: 0
  }
}

function BlockSkeleton({ section }: { section: DashboardBlock }): React.JSX.Element {
  const card = 'rounded-[8px] bg-[var(--control-fill)]'
  if (section === 'stats') {
    return (
      <span aria-hidden="true" className="grid w-full grid-cols-3 gap-[8px]">
        <span className={`${card} h-[40px]`} />
        <span className={`${card} h-[40px]`} />
        <span className={`${card} h-[40px]`} />
      </span>
    )
  }
  if (section === 'hot' || section === 'popular') {
    return (
      <span aria-hidden="true" className="grid w-full grid-cols-2 gap-[8px]">
        <span className={`${card} h-[64px]`} />
        <span className={`${card} h-[64px]`} />
      </span>
    )
  }
  return (
    <span aria-hidden="true" className="grid w-full gap-[6px]">
      <span className={`${card} h-[28px]`} />
      <span className={`${card} h-[28px]`} />
    </span>
  )
}

interface Gesture {
  mode: 'move' | 'resize'
  section: DashboardBlock
  pointerId: number
  origin: DashboardCell[]
  active: boolean
}

interface Grab {
  x: number
  y: number
  width: number
  height: number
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
  const [gridBox, setGridBox] = useState<{ left: number; top: number; width: number } | null>(null)
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  const [liveSpan, setLiveSpan] = useState<DashboardSpan | null>(null)
  const [grab, setGrab] = useState<Grab | null>(null)
  const [drop, setDrop] = useState<DropTarget | null>(null)
  const gridRef = useRef<HTMLOListElement>(null)
  const buttons = useRef(new Map<DashboardBlock, HTMLButtonElement>())
  const focusSection = useRef<DashboardBlock | null>(null)
  const stopGesture = useRef<(() => void) | null>(null)
  const previewRef = useRef<DashboardCell[] | null>(null)

  const shown = preview ?? layout
  const columns = narrow ? 1 : DASHBOARD_COLUMNS
  const rows = packEditRows(shown, columns)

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
    setGridBox(null)
    setLiveWidth(null)
    setLiveSpan(null)
    setGrab(null)
    setDrop(null)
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
    const host = event.currentTarget.closest('li') ?? event.currentTarget
    host.querySelector<HTMLButtonElement>('[data-reorder-item]')?.focus()
    event.preventDefault()
    event.stopPropagation()
    const origin = shown.map((cell) => ({ ...cell }))
    const rect = host.getBoundingClientRect()
    let active = mode === 'resize'
    const blockLeft = rect.left
    const session = { mode, section, pointerId: event.pointerId, origin, blockLeft }
    setGesture({ ...session, active })
    if (mode === 'move') {
      setGrab({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        width: rect.width,
        height: rect.height
      })
    }
    if (mode === 'resize') {
      setPointer({ x: event.clientX, y: event.clientY })
      setLiveWidth(Math.max(48, event.clientX - blockLeft))
    }
    const rectOf = (id: DashboardBlock): DOMRect | null => {
      const li = buttons.current.get(id)?.closest('li')
      return li ? li.getBoundingClientRect() : null
    }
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
      if (grid !== undefined) setGridBox({ left: grid.left, top: grid.top, width: grid.width })
      if (session.mode === 'resize') {
        if (grid === undefined) return
        const span = narrow ? 6 : spanFromGridX(ev.clientX, session.blockLeft, grid.width)
        setLiveSpan(span)
        setLiveWidth(Math.max(48, ev.clientX - session.blockLeft))
        const next = session.origin.map((cell) =>
          cell.section === session.section ? { ...cell, span } : cell
        )
        previewRef.current = next
        setPreview(next)
        return
      }
      if (grid === undefined) return
      const target = dropFromPointer(
        session.origin,
        session.section,
        ev.clientX,
        ev.clientY,
        rectOf,
        grid.top
      )
      setDrop(target)
      const next = insertSection(session.origin, session.section, target.index)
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
  const resizing = gesture?.active === true && gesture.mode === 'resize' ? gesture.section : null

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
        {rows.flatMap((row) =>
          row.cells.flatMap((cell) => {
            const name = sectionName(cell.section, translate)
            const off =
              cell.section !== 'stats' && !settings[SECTION_SETTINGS[cell.section].setting]
            const isResizing = resizing === cell.section
            const placeholder = dragging === cell.section
            const widthLabel = t(WIDTH_KEYS[isResizing && liveSpan !== null ? liveSpan : cell.span])
            const snapWidth =
              isResizing && liveSpan !== null && gridBox !== null
                ? dashboardSectionWidth(gridBox.width, liveSpan, narrow)
                : null
            const items = [
              <li
                key={cell.section}
                data-reorder-section={cell.section}
                data-span={cell.requested}
                data-asked={cell.span}
                data-drop-placeholder={placeholder ? '' : undefined}
                data-drop-side={
                  drop?.kind === 'beside' && drop.anchor === cell.section ? drop.side : undefined
                }
                className="reorder-block relative min-w-0"
                style={{ gridColumn: cellGridColumn(cell.requested, narrow) }}
              >
                {snapWidth !== null ? (
                  <div
                    data-snap-preview=""
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 left-0 z-10 rounded-[var(--radius-panel)] border-2 border-dashed border-[var(--text)] bg-[color-mix(in_srgb,var(--text)_16%,transparent)]"
                    style={{ width: snapWidth }}
                  />
                ) : null}
                <button
                  type="button"
                  aria-label={name}
                  aria-describedby={hintId}
                  ref={(element) => {
                    if (element) buttons.current.set(cell.section, element)
                    else buttons.current.delete(cell.section)
                  }}
                  data-reorder-item=""
                  data-dragging={placeholder ? 'true' : undefined}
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
                    isResizing && liveWidth !== null
                      ? { width: liveWidth, maxWidth: 'none' }
                      : undefined
                  }
                  className={[
                    'glass glass-layer reorder-item relative flex min-h-[112px] w-full flex-col items-stretch gap-[var(--space-2)] px-[var(--space-4)] py-[var(--space-3)] pr-[var(--space-8)] text-left text-sm font-medium text-[var(--text)]',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]',
                    placeholder ? 'border-2 border-dashed opacity-40' : '',
                    isResizing ? 'z-[2] outline outline-2 outline-[var(--text)]' : ''
                  ].join(' ')}
                >
                  <span
                    data-resize-handle=""
                    aria-hidden="true"
                    className="absolute inset-y-0 right-0 z-20 w-8 cursor-ew-resize"
                    onPointerDown={(event) => begin('resize', cell.section, event)}
                  >
                    <span className="absolute inset-y-2 right-[6px] w-[3px] rounded-full bg-[var(--text-faint)]" />
                  </span>
                  <span className="flex items-center gap-[var(--space-2)]">
                    <GripIcon className="text-[var(--text-faint)]" />
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="shrink-0 text-xs font-normal text-[var(--text-dim)]">
                      {widthLabel}
                    </span>
                    {off ? (
                      <span className="glass-chip shrink-0 rounded-full border border-[var(--border)] px-[8px] text-[11px] leading-[18px] font-semibold text-[var(--text-dim)]">
                        {t('reorder.sectionOff')}
                      </span>
                    ) : null}
                  </span>
                  {placeholder ? null : <BlockSkeleton section={cell.section} />}
                </button>
              </li>
            ]
            if (cell.hatch > 0) {
              items.push(
                <li
                  key={`${cell.section}-fill`}
                  data-auto-fill={cell.section}
                  aria-hidden="true"
                  className="dashboard-auto-fill flex items-end px-[var(--space-3)] py-[var(--space-2)] text-[11px] text-[var(--text-dim)]"
                  style={{ gridColumn: cellGridColumn(cell.hatch, narrow) }}
                >
                  {t('reorder.autoFills')}
                </li>
              )
            }
            return items
          })
        )}
        {drop?.kind === 'row' ? (
          <span
            data-drop-row=""
            aria-hidden="true"
            className="pointer-events-none absolute right-0 left-0 z-20 h-[4px] rounded-full bg-[var(--text)]"
            style={{ top: drop.y }}
          />
        ) : null}
        {dragging !== null && pointer !== null && gridBox !== null && grab !== null ? (
          <div
            data-reorder-ghost=""
            className="glass glass-information pointer-events-none absolute z-30 rounded-control px-[var(--space-4)] py-[var(--space-3)] text-sm font-medium text-[var(--text)] opacity-80 shadow-[var(--seg-bubble-shadow)]"
            style={{
              left: pointer.x - gridBox.left - grab.x,
              top: pointer.y - gridBox.top - grab.y,
              width: grab.width,
              height: grab.height
            }}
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
