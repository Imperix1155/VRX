/**
 * Dashboard column layout (the three number cards are the columns).
 *
 * A layout is an ordered list of cells. Each cell is one section and the
 * number of columns it wants (1, 2 or 3). Rows fill left to right. A row
 * that comes up short grows so it still fills the width: two 1-column
 * neighbours become equal halves, and a section on its own becomes full
 * width. Hidden sections are left out before packing, so a missing invite
 * does not leave a hole.
 *
 * The grid is six tracks, two per column. Halves (three tracks) and thirds
 * (two tracks) share the same lines, which is what lines the launch buttons,
 * the glance pair and the Popular now cards up with each other.
 */
import {
  DASHBOARD_SECTIONS,
  dashboardSectionOrderOf,
  type DashboardSection,
  type DashboardSectionOrder,
  normalizeDashboardSections
} from './types'

/** Columns, matching the Friends online / In game / Hot instances cards. */
export const DASHBOARD_COLUMNS = 3 as const

/** Tracks per column. Two, so a half and a third land on one grid. */
export const DASHBOARD_TRACKS_PER_COLUMN = 2 as const

/** Tracks across the dashboard. */
export const DASHBOARD_TRACKS = DASHBOARD_COLUMNS * DASHBOARD_TRACKS_PER_COLUMN

export const DASHBOARD_SPANS = [1, 2, 3] as const
export type DashboardSpan = (typeof DASHBOARD_SPANS)[number]

/** One section and how many of the three columns it asks for. */
export interface DashboardCell {
  section: DashboardSection
  span: DashboardSpan
}

/** A cell after its row has been filled out to the dashboard width. */
export interface PlacedDashboardCell extends DashboardCell {
  /** Tracks it occupies. Every row of a layout sums to {@link DASHBOARD_TRACKS}. */
  tracks: number
}

export interface DashboardRow {
  cells: PlacedDashboardCell[]
}

const GLANCE: ReadonlySet<DashboardSection> = new Set(['wearing-now', 'invites'])

export function isDashboardSpan(value: unknown): value is DashboardSpan {
  return value === 1 || value === 2 || value === 3
}

function isGlance(section: DashboardSection): boolean {
  return GLANCE.has(section)
}

/**
 * The layout a flat section list shows today: every section full width,
 * except neighbouring Wearing now and Latest invites, which share a row
 * (span 1 each; packing grows them into equal halves).
 */
export function layoutFromSections(sections: readonly DashboardSection[]): DashboardCell[] {
  return sections.map((section, index) => {
    const prev = sections[index - 1]
    const next = sections[index + 1]
    const besideGlance =
      (prev !== undefined && isGlance(prev)) || (next !== undefined && isGlance(next))
    const span: DashboardSpan = isGlance(section) && besideGlance ? 1 : 3
    return { section, span }
  })
}

/** The layout a new install shows, and the one Reset order restores. */
export function defaultDashboardLayout(): DashboardCell[] {
  return layoutFromSections(DASHBOARD_SECTIONS)
}

/** Known sections once, in the given order. A bad span becomes full width. Missing sections are appended. */
export function normalizeDashboardLayout(value: readonly unknown[]): DashboardCell[] {
  const cells: DashboardCell[] = []
  const seen = new Set<DashboardSection>()
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const raw = item as { section?: unknown; span?: unknown }
    if (typeof raw.section !== 'string') continue
    if (!(DASHBOARD_SECTIONS as readonly string[]).includes(raw.section)) continue
    const section = raw.section as DashboardSection
    if (seen.has(section)) continue
    seen.add(section)
    cells.push({ section, span: isDashboardSpan(raw.span) ? raw.span : 3 })
  }
  for (const section of DASHBOARD_SECTIONS) {
    if (!seen.has(section)) cells.push({ section, span: 3 })
  }
  return cells
}

/** The section order a layout stores, for older builds that only know the list. */
export function dashboardSectionsFromLayout(layout: readonly DashboardCell[]): DashboardSection[] {
  return layout.map((cell) => cell.section)
}

/**
 * Use the saved spans when they describe the same order as `dashboardSections`.
 * When they don't (a list written by an older caller), rebuild the spans the
 * way that list lays out today.
 */
export function resolveDashboardLayout(settings: {
  dashboardLayout: readonly DashboardCell[]
  dashboardSections: readonly DashboardSection[]
}): DashboardCell[] {
  const laidOut = settings.dashboardLayout.map((cell) => cell.section)
  const sections = settings.dashboardSections
  const sameOrder =
    laidOut.length === sections.length &&
    laidOut.every((section, index) => section === sections[index])
  if (sameOrder) return settings.dashboardLayout.map((cell) => ({ ...cell }))
  return layoutFromSections(sections)
}

export function dashboardLayoutsEqual(
  left: readonly DashboardCell[],
  right: readonly DashboardCell[]
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (cell, index) => cell.section === right[index]?.section && cell.span === right[index]?.span
    )
  )
}

/**
 * Place the visible cells. `columns` is 3 across the dashboard and 1 when
 * the pane is too narrow for a row of columns (everything stacks).
 */
export function packDashboardRows(
  layout: readonly DashboardCell[],
  visible: (section: DashboardSection) => boolean = () => true,
  columns: number = DASHBOARD_COLUMNS
): DashboardRow[] {
  const visibleCells = layout.filter((cell) => visible(cell.section))
  // A narrow pane stacks every section at the full width of the same grid.
  if (columns <= 1) {
    return visibleCells.map((cell) => ({ cells: [{ ...cell, tracks: DASHBOARD_TRACKS }] }))
  }
  const width = DASHBOARD_COLUMNS
  const groups: DashboardCell[][] = []
  let group: DashboardCell[] = []
  let used = 0
  for (const cell of visibleCells) {
    if (group.length > 0 && used + cell.span > width) {
      groups.push(group)
      group = []
      used = 0
    }
    group.push(cell)
    used += cell.span
    if (used >= width) {
      groups.push(group)
      group = []
      used = 0
    }
  }
  if (group.length > 0) groups.push(group)
  return groups.map((row) => expandRow(row, width))
}

function expandRow(row: readonly DashboardCell[], columns: number): DashboardRow {
  const used = row.reduce((sum, cell) => sum + cell.span, 0)
  const extraTracks = (columns - used) * DASHBOARD_TRACKS_PER_COLUMN
  const bonus = row.map(() => 0)
  for (let i = 0; i < extraTracks; i += 1) {
    const index = row.length - 1 - (i % row.length)
    const current = bonus[index]
    if (current !== undefined) bonus[index] = current + 1
  }
  return {
    cells: row.map((cell, index) => ({
      ...cell,
      tracks: cell.span * DASHBOARD_TRACKS_PER_COLUMN + (bonus[index] ?? 0)
    }))
  }
}

/**
 * Where `count` items sit inside a cell that is `tracks` wide. Each item
 * wants one column (two tracks) and the row grows to fill the cell, same
 * rule as the sections. Items that cannot share the cell stack.
 */
export function packTracks(count: number, tracks: number): number[][] {
  if (count <= 0 || tracks <= 0) return []
  const min = DASHBOARD_TRACKS_PER_COLUMN
  const rows: number[][] = []
  let row: number[] = []
  let used = 0
  for (let i = 0; i < count; i += 1) {
    if (row.length > 0 && used + min > tracks) {
      rows.push(expandTrackRow(row, used, tracks))
      row = []
      used = 0
    }
    row.push(min)
    used += min
  }
  if (row.length > 0) rows.push(expandTrackRow(row, used, tracks))
  return rows
}

function expandTrackRow(mins: readonly number[], used: number, tracks: number): number[] {
  const out = [...mins]
  const extra = tracks - used
  for (let i = 0; i < extra; i += 1) {
    const index = out.length - 1 - (i % out.length)
    const current = out[index]
    if (current !== undefined) out[index] = current + 1
  }
  return out
}

/**
 * Grid placement for one item inside a cell. `firstRow` is the grid row the
 * first item uses (1 when the items start the cell, 2 under a heading).
 */
export function itemGridStyle(
  count: number,
  index: number,
  tracks: number,
  firstRow = 1
): { gridColumn: string; gridRow: number } {
  // One column inside the cell: stack, and let the item fill whatever the cell spans.
  if (tracks <= DASHBOARD_TRACKS_PER_COLUMN) {
    return { gridColumn: '1 / -1', gridRow: index + firstRow }
  }
  const rows = packTracks(count, tracks)
  let cursor = 0
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex] ?? []
    let start = 1
    for (const span of row) {
      if (cursor === index) {
        return {
          gridColumn: `${start} / span ${span}`,
          gridRow: rowIndex + firstRow
        }
      }
      start += span
      cursor += 1
    }
  }
  return { gridColumn: '1 / -1', gridRow: firstRow }
}

/** Column span for a placed cell. A narrow pane stacks every cell. */
export function cellGridColumn(tracks: number, narrow: boolean): string {
  return narrow ? '1 / -1' : `span ${tracks}`
}

/** Tracks the items inside a cell share. A narrow pane stacks them. */
export function innerTracks(tracks: number, narrow: boolean): number {
  return narrow ? DASHBOARD_TRACKS_PER_COLUMN : tracks
}

/** A saved list that has not been turned into cells yet. */
export function layoutFromUnknownSections(value: unknown): DashboardCell[] {
  return layoutFromSections(normalizeDashboardSections(Array.isArray(value) ? value : []))
}

/** The settings fields that have to move together: the layout, and the flat list older builds read. */
export function dashboardLayoutPatch(layout: readonly DashboardCell[]): {
  dashboardLayout: DashboardCell[]
  dashboardSections: DashboardSection[]
  dashboardSectionOrder: DashboardSectionOrder
} {
  const dashboardSections = dashboardSectionsFromLayout(layout)
  return {
    dashboardLayout: layout.map((cell) => ({ section: cell.section, span: cell.span })),
    dashboardSections,
    dashboardSectionOrder: dashboardSectionOrderOf(dashboardSections)
  }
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
