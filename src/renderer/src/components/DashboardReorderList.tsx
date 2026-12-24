/**
 * Reorder draws the dashboard grid at the width each block asked for
 * (`packEditRows`). The hatched area beside a block is what Expand to fill
 * adds on the real dashboard. Dragging lifts a block and keeps the point
 * you grabbed under the pointer. Dragging the right edge follows the pointer,
 * with a translucent box of the snapped width. Up and down move a focused
 * block. Left and right change its width. Escape cancels a drag.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DASHBOARD_COLUMNS,
  cellGridColumn,
  cycleDashboardSpan,
  dashboardLayoutPatch,
  dashboardSectionWidth,
  packEditRows,
  placeBeside,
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
  /** A vertical bar at the side of the block under the pointer, above the ghost. */
  marker: { left: number; top: number; height: number } | null
}

function dropFromPointer(
  order: readonly DashboardCell[],
  dragged: DashboardBlock,
  x: number,
  y: number,
  rectOf: (section: DashboardBlock) => DOMRect | null,
  grid: { left: number; top: number }
): DropTarget {
  const rest = order.filter((cell) => cell.section !== dragged)
  const placed = rest
    .map((cell) => ({ cell, rect: rectOf(cell.section) }))
    .filter((item): item is { cell: DashboardCell; rect: DOMRect } => item.rect !== null)
  if (placed.length === 0) {
    return { index: 0, kind: 'row', anchor: null, side: 'left', y: 0, marker: null }
  }
  // A point inside a block is a side drop. The outer quarter is the easy
  // zone; the middle still joins, so a full-width block is not only a gap.
  const hit = placed.find(
    (item) =>
      x >= item.rect.left && x <= item.rect.right && y >= item.rect.top && y <= item.rect.bottom
  )
  if (hit) {
    const zone = Math.max(48, hit.rect.width * 0.25)
    const side: 'left' | 'right' =
      x >= hit.rect.right - zone
        ? 'right'
        : x <= hit.rect.left + zone
          ? 'left'
          : x < hit.rect.left + hit.rect.width / 2
            ? 'left'
            : 'right'
    const index = rest.findIndex((cell) => cell.section === hit.cell.section)
    return {
      index: side === 'left' ? index : index + 1,
      kind: 'beside',
      anchor: hit.cell.section,
      side,
      y: 0,
      marker: {
        left: (side === 'right' ? hit.rect.right : hit.rect.left) - grid.left - 4,
        top: hit.rect.top - grid.top,
        height: hit.rect.height
      }
    }
  }
  const bands: { top: number; bottom: number; items: typeof placed }[] = []
  for (const item of placed) {
    const band = bands.find((row) => Math.abs(row.top - item.rect.top) < 8)
    if (band) {
      band.items.push(item)
      band.bottom = Math.max(band.bottom, item.rect.bottom)
    } else bands.push({ top: item.rect.top, bottom: item.rect.bottom, items: [item] })
  }
  bands.sort((a, b) => a.top - b.top)
  for (let i = 0; i < bands.length; i++) {
    const above = bands[i]
    const below = bands[i + 1]
    if (above && below && y >= above.bottom && y <= below.top) {
      const anchor = below.items[0]?.cell.section ?? null
      const index =
        anchor === null ? rest.length : rest.findIndex((cell) => cell.section === anchor)
      return {
        index,
        kind: 'row',
        anchor,
        side: 'left',
        y: above.bottom - grid.top + 4,
        marker: null
      }
    }
  }
  const last = bands[bands.length - 1]
  if (last && y > last.bottom) {
    return {
      index: rest.length,
      kind: 'row',
      anchor: last.items[last.items.length - 1]?.cell.section ?? null,
      side: 'right',
      y: last.bottom - grid.top + 8,
      marker: null
    }
  }
  return { index: 0, kind: 'row', anchor: null, side: 'left', y: 0, marker: null }
}

function BlockSkeleton({
  section,
  compact
}: {
  section: DashboardBlock
  compact: boolean
}): React.JSX.Element {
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
      <span
        aria-hidden="true"
        data-reorder-look={compact ? 'compact' : 'full'}
        className="grid w-full grid-cols-2 gap-[8px]"
      >
        <span className={`${card} ${compact ? 'h-[28px]' : 'h-[72px]'}`} />
        <span className={`${card} ${compact ? 'h-[28px]' : 'h-[72px]'}`} />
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
  edge: 'start' | 'end'
  blockWidth: number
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
  const layout = useSettingsStore((s) => s.settings.dashboardLayout)
  const compactSettings = useSettingsStore((s) => s.settings.dashboardCompact)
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

  const announceMove = (section: DashboardBlock, index: number, count: number): void =>
    setAnnouncement(
      t('reorder.moved', { name: sectionName(section, translate), position: index + 1, count })
    )

  const announceWidth = (section: DashboardBlock, span: DashboardSpan): void =>
    setAnnouncement(
      t('reorder.widthChanged', {
        name: sectionName(section, translate),
        width: t(WIDTH_KEYS[span])
      })
    )

  /** Ends the gesture. `next` is the layout it leaves; null changes nothing. */
  const finish = (
    section: DashboardBlock,
    origin: readonly DashboardCell[],
    next: readonly DashboardCell[] | null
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
    if (next === null) return
    const from = origin.findIndex((cell) => cell.section === section)
    const to = next.findIndex((cell) => cell.section === section)
    const cell = next[to]
    if (cell === undefined) return
    if (to !== from) announceMove(section, to, next.length)
    else if (next.some((item, index) => item.span !== origin[index]?.span))
      announceWidth(section, cell.span)
    else return
    commit(next)
  }

  const move = (section: DashboardBlock, toIndex: number): void => {
    const from = shown.findIndex((cell) => cell.section === section)
    if (from < 0 || toIndex < 0 || toIndex >= shown.length || toIndex === from) return
    focusSection.current = section
    const next = moveItem(shown, from, toIndex)
    commit(next)
    announceMove(section, toIndex, next.length)
  }

  const resize = (section: DashboardBlock, span: DashboardSpan): void => {
    const current = shown.find((cell) => cell.section === section)
    if (current === undefined || current.span === span) return
    focusSection.current = section
    commit(shown.map((cell) => (cell.section === section ? { ...cell, span } : cell)))
    announceWidth(section, span)
  }

  const begin = (
    mode: 'move' | 'resize',
    section: DashboardBlock,
    event: React.PointerEvent,
    edge: 'start' | 'end' = 'end'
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
    const session = {
      mode,
      section,
      pointerId: event.pointerId,
      origin,
      blockLeft,
      blockRight: rect.right,
      edge,
      blockWidth: rect.width
    }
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
      setLiveWidth(rect.width)
      setLiveSpan(origin.find((cell) => cell.section === section)?.span ?? 6)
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
        const width =
          session.edge === 'start'
            ? session.blockRight - ev.clientX
            : ev.clientX - session.blockLeft
        const span = narrow ? 6 : spanFromGridX(Math.max(0, width), 0, grid.width)
        setLiveSpan(span)
        setLiveWidth(Math.max(48, width))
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
        grid
      )
      setDrop(target)
      // Leave the other blocks where they are. Repacking under the pointer
      // turns a side zone into the gap between rows.
      const next =
        target.kind === 'beside' && target.anchor !== null
          ? placeBeside(session.origin, session.section, target.anchor, target.side)
          : insertSection(session.origin, session.section, target.index)
      previewRef.current = next
    }
    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== session.pointerId) return
      const grid = gridRef.current
      let next: DashboardCell[] | null = null
      if (active && session.mode === 'resize' && grid !== null) {
        const box = grid.getBoundingClientRect()
        const width =
          session.edge === 'start'
            ? session.blockRight - ev.clientX
            : ev.clientX - session.blockLeft
        const span = narrow ? 6 : spanFromGridX(Math.max(0, width), 0, box.width)
        next = session.origin.map((cell) =>
          cell.section === session.section ? { ...cell, span } : cell
        )
      } else if (active && session.mode === 'move') {
        next = previewRef.current
      }
      finish(session.section, session.origin, next)
    }
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      finish(session.section, session.origin, null)
    }
    const onCancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== session.pointerId) return
      finish(session.section, session.origin, null)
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
            className="font-[family-name:var(--font-mono)] text-[18px] font-normal tracking-[2px] uppercase text-[var(--text-dim)]"
          >
            {t('reorder.dashboardHeading')}
          </h2>
          <p id={hintId} className="text-xs text-[var(--text-dim)]">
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
            const compactSection =
              cell.section === 'hot' || cell.section === 'popular' ? cell.section : null
            const compactOn = compactSection !== null ? compactSettings[compactSection] : false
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
                <div
                  data-dragging={placeholder ? 'true' : undefined}
                  onPointerDown={(event) => begin('move', cell.section, event)}
                  style={
                    isResizing && liveWidth !== null
                      ? {
                          width: liveWidth,
                          maxWidth: 'none',
                          // From the left edge, the block's right edge stays put.
                          marginLeft:
                            gesture?.edge === 'start'
                              ? (snapWidth ?? gesture.blockWidth) - liveWidth
                              : undefined
                        }
                      : undefined
                  }
                  className={[
                    'glass glass-layer reorder-item relative flex min-h-[112px] w-full flex-col items-stretch gap-[var(--space-2)] overflow-visible px-[var(--space-4)] py-[var(--space-3)] pr-[var(--space-8)] text-left text-sm font-medium text-[var(--text)]',
                    'has-[[data-reorder-item]:focus-visible]:ring-2 has-[[data-reorder-item]:focus-visible]:ring-[var(--text-dim)]',
                    placeholder ? 'border-2 border-dashed opacity-40' : '',
                    isResizing ? 'z-[2] outline outline-2 outline-[var(--text)]' : ''
                  ].join(' ')}
                >
                  <span
                    data-resize-handle="start"
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 z-20 w-8 cursor-ew-resize"
                    onPointerDown={(event) => begin('resize', cell.section, event, 'start')}
                  >
                    <span className="absolute inset-y-2 left-[6px] w-[3px] rounded-full bg-[var(--text-faint)]" />
                  </span>
                  <span
                    data-resize-handle="end"
                    aria-hidden="true"
                    className="absolute inset-y-0 right-0 z-20 w-8 cursor-ew-resize"
                    onPointerDown={(event) => begin('resize', cell.section, event, 'end')}
                  >
                    <span className="absolute inset-y-2 right-[6px] w-[3px] rounded-full bg-[var(--text-faint)]" />
                  </span>
                  <span
                    data-reorder-header=""
                    className="flex min-w-0 items-center gap-[var(--space-1)] overflow-visible"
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
                      className="flex min-w-[2.75rem] flex-1 items-center gap-[var(--space-2)] overflow-hidden bg-transparent p-0 text-left text-sm font-medium text-[var(--text)] focus-visible:outline-none"
                    >
                      <GripIcon className="text-[var(--text-faint)]" />
                      <span data-reorder-title="" className="min-w-[1.25rem] flex-1 truncate">
                        {name}
                      </span>
                    </button>
                    {compactSection !== null && !placeholder ? (
                      <button
                        type="button"
                        data-compact-toggle={compactSection}
                        aria-pressed={compactOn}
                        aria-label={`${t('settings.dashboard.sections.compact')} · ${t(compactOn ? 'settings.boolean.on' : 'settings.boolean.off')}`}
                        className={[
                          'glass-chip relative z-30 shrink-0 cursor-pointer rounded-full border px-[8px] text-[11px] leading-[18px] font-semibold whitespace-nowrap',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]',
                          compactOn
                            ? 'border-[var(--text-dim)] text-[var(--text)]'
                            : 'border-[var(--border)] text-[var(--text-dim)]'
                        ].join(' ')}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => {
                          if (compactSection === null) return
                          updateSettings({
                            dashboardCompact: {
                              ...compactSettings,
                              [compactSection]: !compactOn
                            }
                          })
                          setAnnouncement(
                            t('settings.dashboard.sections.compactChanged', {
                              name,
                              state: t(compactOn ? 'settings.boolean.off' : 'settings.boolean.on')
                            })
                          )
                        }}
                      >
                        <span className="reorder-compact-full">
                          {t('settings.dashboard.sections.compact')}
                          {' · '}
                          {t(compactOn ? 'settings.boolean.on' : 'settings.boolean.off')}
                        </span>
                        <span className="reorder-compact-short">
                          {t(compactOn ? 'settings.boolean.on' : 'settings.boolean.off')}
                        </span>
                      </button>
                    ) : null}
                    <span
                      data-reorder-width=""
                      className="shrink-0 text-xs font-normal whitespace-nowrap text-[var(--text-dim)]"
                    >
                      {widthLabel}
                    </span>
                  </span>
                  {off ? (
                    <span
                      data-reorder-off=""
                      className="glass-chip w-fit shrink-0 rounded-full border border-[var(--border)] px-[8px] text-[11px] leading-[18px] font-semibold text-[var(--text-dim)]"
                    >
                      {t('reorder.sectionOff')}
                    </span>
                  ) : null}
                  {placeholder ? null : (
                    <BlockSkeleton section={cell.section} compact={compactOn} />
                  )}
                </div>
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
        {drop?.marker != null ? (
          <span
            data-drop-marker=""
            aria-hidden="true"
            className="pointer-events-none absolute z-40 w-[8px] rounded-full bg-[var(--text)]"
            style={{
              left: drop.marker.left,
              top: drop.marker.top + 8,
              height: Math.max(24, drop.marker.height - 16)
            }}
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
