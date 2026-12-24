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
import {
  DASHBOARD_SECTIONS,
  dashboardSectionOrderOf,
  type DashboardSection,
  type DashboardSectionOrder,
  normalizeDashboardSections
} from './types'

/** Columns. Sixths, so a third, a half and two thirds all land on a column. */
export const DASHBOARD_COLUMNS = 6 as const

/** Gap between dashboard columns, matching `.dashboard-grid`. */
export const DASHBOARD_COLUMN_GAP_PX = 14

/** The number row. It is part of the layout, not a Settings section. */
export const DASHBOARD_STATS = 'stats' as const

export const DASHBOARD_SPANS = [2, 3, 4, 6] as const
export type DashboardSpan = (typeof DASHBOARD_SPANS)[number]

export const DASHBOARD_ALONE = ['fill', 'keep'] as const
export type DashboardAlone = (typeof DASHBOARD_ALONE)[number]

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

export interface DashboardRow {
  cells: PackedCell[]
}

export function isDashboardSpan(value: unknown): value is DashboardSpan {
  return value === 2 || value === 3 || value === 4 || value === 6
}

export function isDashboardAlone(value: unknown): value is DashboardAlone {
  return value === 'fill' || value === 'keep'
}

export function isDashboardBlock(value: unknown): value is DashboardBlock {
  return (
    value === DASHBOARD_STATS || (DASHBOARD_SECTIONS as readonly string[]).includes(String(value))
  )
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
 * A v35 span (1, 2 or 3 of three columns) as sixths. 1 becomes a third,
 * 2 becomes two thirds, 3 becomes full. Anything else stays for the
 * normalizer, which treats an unknown span as full.
 */
export function migrateV35Layout(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  const items: readonly unknown[] = value
  const cells = items.map((item): unknown => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item
    const raw = item as { section?: unknown; span?: unknown; alone?: unknown }
    const span = raw.span === 1 ? 2 : raw.span === 2 ? 4 : raw.span === 3 ? 6 : raw.span
    const alone = raw.alone === 'keep' ? 'keep' : 'fill'
    return { section: raw.section, span, alone }
  })
  const hasStats = cells.some(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      (item as { section?: unknown }).section === DASHBOARD_STATS
  )
  return hasStats ? cells : [{ section: DASHBOARD_STATS, span: 6, alone: 'fill' }, ...cells]
}

/** Every section full width, expanding when it has the row to itself. */
export function layoutFromSections(sections: readonly DashboardSection[]): DashboardCell[] {
  return sections.map((section) => ({ section, span: 6, alone: 'fill' }))
}

/** The layout a new install shows, and the one Reset order restores. */
export function defaultDashboardLayout(): DashboardCell[] {
  return [
    { section: DASHBOARD_STATS, span: 6, alone: 'fill' },
    ...layoutFromSections(DASHBOARD_SECTIONS)
  ]
}

function cellFromRaw(raw: {
  section?: unknown
  span?: unknown
  alone?: unknown
}): DashboardCell | null {
  if (!isDashboardBlock(raw.section)) return null
  return {
    section: raw.section,
    span: isDashboardSpan(raw.span) ? raw.span : 6,
    alone: isDashboardAlone(raw.alone) ? raw.alone : 'fill'
  }
}

/** Known blocks once, in the given order. A bad span becomes full width. The number row is inserted first when it is missing. */
export function normalizeDashboardLayout(value: readonly unknown[]): DashboardCell[] {
  const cells: DashboardCell[] = []
  const seen = new Set<DashboardBlock>()
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const cell = cellFromRaw(item)
    if (cell === null || seen.has(cell.section)) continue
    seen.add(cell.section)
    cells.push(cell)
  }
  if (!seen.has(DASHBOARD_STATS)) {
    cells.unshift({ section: DASHBOARD_STATS, span: 6, alone: 'fill' })
    seen.add(DASHBOARD_STATS)
  }
  for (const section of DASHBOARD_SECTIONS) {
    if (!seen.has(section)) cells.push({ section, span: 6, alone: 'fill' })
  }
  return cells
}

/** The section order a layout stores, for older builds that only know the list. The number row is not one of them. */
export function dashboardSectionsFromLayout(layout: readonly DashboardCell[]): DashboardSection[] {
  return layout
    .map((cell) => cell.section)
    .filter((section): section is DashboardSection => section !== DASHBOARD_STATS)
}

/**
 * The same cells, in `sections` order. Each block keeps its width and what a
 * short row does. The number row stays where it was. Missing sections are
 * appended, full width. This is how a saved section list is applied onto the
 * layout, which is the only order the Dashboard reads.
 */
export function layoutWithSectionOrder(
  layout: readonly DashboardCell[],
  sections: readonly DashboardSection[]
): DashboardCell[] {
  const order = normalizeDashboardSections(sections)
  const cells = new Map(layout.map((cell) => [cell.section, { ...cell }]))
  const stats = cells.get(DASHBOARD_STATS) ?? {
    section: DASHBOARD_STATS,
    span: 6 as const,
    alone: 'fill' as const
  }
  const content: DashboardCell[] = order.map(
    (section) => cells.get(section) ?? { section, span: 6, alone: 'fill' }
  )
  const next = [...content]
  const statsAt = layout.findIndex((cell) => cell.section === DASHBOARD_STATS)
  next.splice(statsAt < 0 ? 0 : Math.min(statsAt, next.length), 0, { ...stats })
  return next
}

/**
 * One order. A layout in the patch wins, and the flat list follows it. A
 * section list or the older two-section order is applied onto the current
 * layout, keeping each block's width.
 */
export function alignDashboardOrder(
  layout: readonly DashboardCell[],
  patch: {
    dashboardLayout?: readonly DashboardCell[]
    dashboardSections?: readonly DashboardSection[]
    dashboardSectionOrder?: DashboardSectionOrder
  }
): ReturnType<typeof dashboardLayoutPatch> {
  if (patch.dashboardLayout !== undefined) return dashboardLayoutPatch(patch.dashboardLayout)
  if (patch.dashboardSections !== undefined) {
    return dashboardLayoutPatch(layoutWithSectionOrder(layout, patch.dashboardSections))
  }
  if (patch.dashboardSectionOrder !== undefined) {
    return dashboardLayoutPatch(withDashboardLayoutOrder(layout, patch.dashboardSectionOrder))
  }
  return dashboardLayoutPatch(layout)
}

export function dashboardLayoutsEqual(
  left: readonly DashboardCell[],
  right: readonly DashboardCell[]
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (cell, index) =>
        cell.section === right[index]?.section &&
        cell.span === right[index]?.span &&
        cell.alone === right[index]?.alone
    )
  )
}

function placeRow(row: readonly DashboardCell[], columns: number): PackedCell[] {
  const requested = row.map((cell) => Math.min(columns, cell.span))
  let leftover = columns - requested.reduce((sum, span) => sum + span, 0)
  const growers = row
    .map((cell, index) => (cell.alone === 'fill' ? index : -1))
    .filter((index) => index >= 0)
  const extra = requested.map(() => 0)
  if (leftover > 0 && growers.length > 0) {
    let turn = 0
    while (leftover > 0) {
      const index = growers[turn % growers.length]
      if (index === undefined) break
      extra[index] = (extra[index] ?? 0) + 1
      leftover -= 1
      turn += 1
    }
  }
  return row.map((cell, index) => ({
    ...cell,
    placed: (requested[index] ?? cell.span) + (extra[index] ?? 0)
  }))
}

/** One block as Reorder draws it: the width it asked for, plus the columns Expand to fill would add beside it. */
export interface EditBlock {
  section: DashboardBlock
  span: DashboardSpan
  alone: DashboardAlone
  /** Columns the block itself is drawn at. */
  requested: number
  /** Columns beside it that Expand to fill would take on the dashboard. */
  hatch: number
}

/**
 * The edit-mode grid. Blocks keep the width they asked for, so a label and
 * the shape agree and a right-hand edge can still be dragged outward. The
 * hatch is the space Expand to fill would take; the dashboard applies that
 * hatch when Reorder closes.
 */
export function packEditRows(
  layout: readonly DashboardCell[],
  columns: number = DASHBOARD_COLUMNS
): { cells: EditBlock[] }[] {
  const aloneOf = new Map(layout.map((cell) => [cell.section, cell.alone]))
  const rows = packDashboardRows(
    layout.map((cell) => ({ ...cell, alone: 'keep' })),
    () => true,
    columns
  )
  return rows.map((row) => {
    const requested = row.cells.map((cell) => cell.placed)
    const hatch = requested.map(() => 0)
    // One fill region after the last block. A hatch between blocks pins the
    // right-hand edge to the row boundary, so it cannot be dragged outward.
    const anyoneFills = row.cells.some((cell) => aloneOf.get(cell.section) === 'fill')
    if (columns > 1 && anyoneFills && hatch.length > 0) {
      const leftover = columns - requested.reduce((sum, span) => sum + span, 0)
      if (leftover > 0) hatch[hatch.length - 1] = leftover
    }
    return {
      cells: row.cells.map((cell, index) => ({
        section: cell.section,
        span: cell.span,
        alone: aloneOf.get(cell.section) ?? 'fill',
        requested: requested[index] ?? cell.span,
        hatch: hatch[index] ?? 0
      }))
    }
  })
}

/**
 * Place the visible cells. `columns` is 6 across the dashboard and 1 when
 * the pane is too narrow for a row (everything stacks). A cell that expands
 * takes the spare columns on its row. A cell that keeps its width does not.
 */
export function packDashboardRows(
  layout: readonly DashboardCell[],
  visible: (section: DashboardBlock) => boolean = () => true,
  columns: number = DASHBOARD_COLUMNS
): DashboardRow[] {
  const visibleCells = layout.filter((cell) => visible(cell.section))
  if (columns <= 1) {
    return visibleCells.map((cell) => ({ cells: [{ ...cell, placed: 1 }] }))
  }
  const groups: DashboardCell[][] = []
  let group: DashboardCell[] = []
  let used = 0
  for (const cell of visibleCells) {
    const span = Math.min(columns, cell.span)
    if (group.length > 0 && used + span > columns) {
      groups.push(group)
      group = []
      used = 0
    }
    group.push({ ...cell })
    used += span
    if (used >= columns) {
      groups.push(group)
      group = []
      used = 0
    }
  }
  if (group.length > 0) groups.push(group)
  return groups.map((row) => ({ cells: placeRow(row, columns) }))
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

/** A saved list that has not been turned into cells yet. The number row leads. */
export function layoutFromUnknownSections(value: unknown): DashboardCell[] {
  return withStats(
    layoutFromSections(normalizeDashboardSections(Array.isArray(value) ? value : []))
  )
}

function withStats(sections: readonly DashboardCell[]): DashboardCell[] {
  if (sections.some((cell) => cell.section === DASHBOARD_STATS)) return [...sections]
  return [{ section: DASHBOARD_STATS, span: 6, alone: 'fill' }, ...sections]
}

/** The settings fields that have to move together: the layout, and the flat list older builds read. */
export function dashboardLayoutPatch(layout: readonly DashboardCell[]): {
  dashboardLayout: DashboardCell[]
  dashboardSections: DashboardSection[]
  dashboardSectionOrder: DashboardSectionOrder
} {
  const dashboardSections = dashboardSectionsFromLayout(layout)
  return {
    dashboardLayout: layout.map((cell) => ({
      section: cell.section,
      span: cell.span,
      alone: cell.alone
    })),
    dashboardSections,
    dashboardSectionOrder: dashboardSectionOrderOf(dashboardSections)
  }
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
    packDashboardRows(next).some(({ cells }) => {
      const sections = cells.map((cell) => cell.section)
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
  columns: number = DASHBOARD_COLUMNS
): DashboardCell[] {
  const next = layout.filter((cell) => cell.section !== dragged).map((cell) => ({ ...cell }))
  const moving = layout.find((cell) => cell.section === dragged)
  if (moving === undefined) return next
  const cell = { ...moving }
  next.splice(index, 0, cell)
  const row = packDashboardRows(next, () => true, columns).find(({ cells }) =>
    cells.some(({ section }) => section === dragged)
  )
  if (row !== undefined && row.cells.length > 1) cell.span = 6
  return next
}

/** Swap Popular now and Hot Instances inside the layout, keeping each cell's span. */
export function withDashboardLayoutOrder(
  layout: readonly DashboardCell[],
  order: DashboardSectionOrder
): DashboardCell[] {
  if (dashboardSectionOrderOf(dashboardSectionsFromLayout(layout)) === order) {
    return layout.map((cell) => ({ ...cell }))
  }
  return layout.map((cell) =>
    cell.section === 'hot'
      ? { ...cell, section: 'popular' }
      : cell.section === 'popular'
        ? { ...cell, section: 'hot' }
        : { ...cell }
  )
}
