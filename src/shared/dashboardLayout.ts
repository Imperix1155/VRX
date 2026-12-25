/**
 * Dashboard column layout.
 *
 * A layout is an ordered list of cells. Each cell is one block (the number
 * row, or a section) and the width it asks for, in sixths of the row:
 * 2 one third, 3 half, 4 two thirds, 6 full. Rows pack left to right.
 * A short row gives its spare columns to cells that expand (`alone: 'fill'`,
 * the default). A cell set to `keep` stays at the width it asked for.
 * Hidden blocks are left out before packing, so a missing invite does not
 * leave a hole and its partner can expand into the space.
 *
 * Cards inside a section are not this grid. They share the section's width,
 * and a wider full-width section shows more of them (`dashboardCardColumns`).
 * A section that does not take the whole row stops at two. Picture height
 * is capped in CSS, so a card that fills a wide section does not grow taller.
 */
import { isRecord } from './isRecord'
import { DASHBOARD_SECTIONS, type DashboardSection } from './types'

/** Columns. Sixths, so a third, a half and two thirds all land on a column. */
export const DASHBOARD_COLUMNS = 6 as const

/** Gap between dashboard columns, matching `.dashboard-grid`. */
const DASHBOARD_COLUMN_GAP_PX = 14

/** The number row. It is part of the layout, not a Settings section. */
const DASHBOARD_STATS = 'stats' as const

export const DASHBOARD_SPANS = [2, 3, 4, 6] as const
export type DashboardSpan = (typeof DASHBOARD_SPANS)[number]

export type DashboardAlone = 'fill' | 'keep'

/** A section, or the number row. */
export type DashboardBlock = DashboardSection | typeof DASHBOARD_STATS

/** One block, the width it asks for, and what it does with a short row. */
export interface DashboardCell {
  section: DashboardBlock
  span: DashboardSpan
  alone: DashboardAlone
}

/** A cell after packing. `placed` is the columns it actually occupies. */
export interface PackedCell extends DashboardCell {
  placed: number
}

function isDashboardSpan(value: unknown): value is DashboardSpan {
  return value === 2 || value === 3 || value === 4 || value === 6
}

export function isDashboardBlock(value: unknown): value is DashboardBlock {
  return value === DASHBOARD_STATS || DASHBOARD_SECTIONS.some((section) => section === value)
}

/** The next width in `DASHBOARD_SPANS`, or the same width at either end. */
export function cycleDashboardSpan(span: DashboardSpan, direction: -1 | 1): DashboardSpan {
  const index = DASHBOARD_SPANS.indexOf(span)
  const next = DASHBOARD_SPANS[index + direction]
  return next ?? span
}

/**
 * The width a pointer has reached, measured across the whole grid.
 * Snaps to the nearest allowed span.
 */
export function spanFromGridX(clientX: number, gridLeft: number, gridWidth: number): DashboardSpan {
  if (gridWidth <= 0) return 6
  const gap = DASHBOARD_COLUMN_GAP_PX
  const column = (gridWidth - gap * (DASHBOARD_COLUMNS - 1)) / DASHBOARD_COLUMNS
  const raw = (clientX - gridLeft + gap) / (column + gap)
  let best: DashboardSpan = 6
  let distance = Infinity
  for (const span of DASHBOARD_SPANS) {
    const next = Math.abs(span - raw)
    if (next < distance) {
      distance = next
      best = span
    }
  }
  return best
}

/**
 * Every block once, in the given order. Unknown and repeated ones go, a bad
 * width becomes full, and a missing block is added: the number row at the top,
 * a section at the bottom.
 */
export function normalizeDashboardLayout(value: readonly unknown[]): DashboardCell[] {
  const cells: DashboardCell[] = []
  const has = (block: DashboardBlock): boolean => cells.some((cell) => cell.section === block)
  for (const item of value) {
    if (!isRecord(item) || !isDashboardBlock(item.section) || has(item.section)) continue
    cells.push({
      section: item.section,
      span: isDashboardSpan(item.span) ? item.span : 6,
      alone: item.alone === 'keep' ? 'keep' : 'fill'
    })
  }
  if (!has(DASHBOARD_STATS)) cells.unshift({ section: DASHBOARD_STATS, span: 6, alone: 'fill' })
  for (const section of DASHBOARD_SECTIONS) {
    if (!has(section)) cells.push({ section, span: 6, alone: 'fill' })
  }
  return cells
}

/** The layout a new install shows, and the one Reset order restores. */
export function defaultDashboardLayout(): DashboardCell[] {
  return normalizeDashboardLayout([])
}

/** The spare columns of a row, shared evenly among the cells that expand, the
 *  first ones taking what does not divide. */
function fillRow(row: readonly DashboardCell[]): PackedCell[] {
  let spare = DASHBOARD_COLUMNS - row.reduce((sum, cell) => sum + cell.span, 0)
  let growers = row.filter((cell) => cell.alone === 'fill').length
  return row.map((cell) => {
    if (cell.alone === 'keep') return { ...cell, placed: cell.span }
    const share = Math.ceil(spare / growers)
    spare -= share
    growers -= 1
    return { ...cell, placed: cell.span + share }
  })
}

/**
 * The shown cells in rows. A cell that expands takes the spare columns on its
 * row, a cell that keeps its width does not. A pane too narrow for a row stacks
 * every cell.
 */
export function packDashboardRows(cells: readonly DashboardCell[], narrow = false): PackedCell[][] {
  if (narrow) return cells.map((cell) => [{ ...cell, placed: 1 }])
  const rows: DashboardCell[][] = []
  let free = 0
  for (const cell of cells) {
    if (cell.span > free) {
      rows.push([])
      free = DASHBOARD_COLUMNS
    }
    rows.at(-1)!.push(cell)
    free -= cell.span
  }
  return rows.map(fillRow)
}

/** One block as Reorder draws it: the width it asked for, and the columns after
 *  it that Expand to fill takes on the dashboard. */
export interface EditBlock extends DashboardCell {
  hatch: number
}

/**
 * The edit-mode grid, block by block. Each keeps the width it asked for, so a
 * label and the shape agree, and all of a row's expansion is drawn after its
 * last block, so the edges between blocks can still be dragged. The dashboard
 * applies it when Reorder closes.
 */
export function dashboardEditBlocks(cells: readonly DashboardCell[], narrow = false): EditBlock[] {
  return packDashboardRows(cells, narrow).flatMap((row) => {
    const extra = narrow ? 0 : row.reduce((sum, cell) => sum + cell.placed - cell.span, 0)
    return row.map(({ section, span, alone }, index) => ({
      section,
      span,
      alone,
      hatch: index === row.length - 1 ? extra : 0
    }))
  })
}

/**
 * How wide one block is inside a pane of `paneWidth`. A narrow pane gives
 * the block the whole pane. Otherwise `placed` is an exact share of the
 * six columns, gaps included.
 */
export function dashboardSectionWidth(paneWidth: number, placed: number, narrow: boolean): number {
  if (paneWidth <= 0) return 0
  if (narrow) return paneWidth
  const used = Math.min(DASHBOARD_COLUMNS, Math.max(1, placed))
  const column = (paneWidth - DASHBOARD_COLUMN_GAP_PX * (DASHBOARD_COLUMNS - 1)) / DASHBOARD_COLUMNS
  return column * used + DASHBOARD_COLUMN_GAP_PX * (used - 1)
}

/** Column span for a cell. A narrow pane stacks every cell. */
export function cellGridColumn(placed: number, narrow: boolean): string {
  return narrow ? '1 / -1' : `span ${placed}`
}

/** Widths tried, first block then second, until a side drop shares a row. */
const PAIR_SPANS = [
  [3, 3],
  [4, 2],
  [2, 2]
] as const

/**
 * Put `dragged` on `anchor`'s side, on the same row. Their widths stay when
 * they fit there. Otherwise both become half, or the first pair of widths that
 * the blocks before them on the row leave room for. Other blocks keep theirs.
 */
export function placeBeside(
  layout: readonly DashboardCell[],
  dragged: DashboardBlock,
  anchor: DashboardBlock,
  side: 'left' | 'right'
): DashboardCell[] {
  const moving = layout.find((cell) => cell.section === dragged)
  if (moving === undefined || dragged === anchor) return layout.map((cell) => ({ ...cell }))
  const rest = layout.filter((cell) => cell.section !== dragged).map((cell) => ({ ...cell }))
  const anchorIndex = rest.findIndex((cell) => cell.section === anchor)
  if (anchorIndex < 0) return layout.map((cell) => ({ ...cell }))
  const at = side === 'left' ? anchorIndex : anchorIndex + 1
  const next = [...rest.slice(0, at), { ...moving }, ...rest.slice(at)]
  const first = next[anchorIndex]
  const second = next[anchorIndex + 1]
  const together = (): boolean =>
    packDashboardRows(next).some((row) => {
      const sections = row.map((cell) => cell.section)
      return sections.includes(dragged) && sections.includes(anchor)
    })
  for (const [left, right] of PAIR_SPANS) {
    if (first === undefined || second === undefined || together()) break
    first.span = left
    second.span = right
  }
  return next
}

/**
 * Put `dragged` at `index` among the other blocks, on a row of its own. It
 * keeps its width unless that would share a row, then it takes the full one.
 */
export function placeOnOwnRow(
  layout: readonly DashboardCell[],
  dragged: DashboardBlock,
  index: number,
  narrow = false
): DashboardCell[] {
  const next = layout.filter((cell) => cell.section !== dragged).map((cell) => ({ ...cell }))
  const moving = layout.find((cell) => cell.section === dragged)
  if (moving === undefined) return next
  const cell = { ...moving }
  next.splice(index, 0, cell)
  const row = packDashboardRows(next, narrow).find((cells) =>
    cells.some(({ section }) => section === dragged)
  )
  if (row !== undefined && row.length > 1) cell.span = 6
  return next
}
