/**
 * Dashboard column layout (the three number cards are the columns).
 *
 * A layout is an ordered list of cells. Each cell is one section and the
 * number of columns it takes (1, 2 or 3). Rows pack left to right. A short
 * row keeps those widths and leaves the rest empty: a 1-column section stays
 * one column, even when it is alone. Hidden sections are left out before
 * packing, so a missing invite does not leave a hole.
 *
 * Cards inside a section are not this grid. They have their own bounded
 * columns (`dashboardCardColumns`), so a wider section shows more cards
 * instead of stretching the ones it has.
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

/** Gap between dashboard columns, matching `.dashboard-grid`. */
export const DASHBOARD_COLUMN_GAP_PX = 14

export const DASHBOARD_SPANS = [1, 2, 3] as const
export type DashboardSpan = (typeof DASHBOARD_SPANS)[number]

/** One section and how many of the three columns it asks for. */
export interface DashboardCell {
  section: DashboardSection
  span: DashboardSpan
}

export interface DashboardRow {
  cells: DashboardCell[]
}

const GLANCE: ReadonlySet<DashboardSection> = new Set(['wearing-now', 'invites'])

export function isDashboardSpan(value: unknown): value is DashboardSpan {
  return value === 1 || value === 2 || value === 3
}

function isGlance(section: DashboardSection): boolean {
  return GLANCE.has(section)
}

/**
 * The layout a flat section list shows: every section full width, except
 * neighbouring Wearing now and Latest invites, which each take one column
 * and share a row. The third column stays empty.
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
 * the pane is too narrow for a row of columns (everything stacks). A cell
 * keeps the span it asked for. A row that does not add up to 3 leaves the
 * remaining columns empty.
 */
export function packDashboardRows(
  layout: readonly DashboardCell[],
  visible: (section: DashboardSection) => boolean = () => true,
  columns: number = DASHBOARD_COLUMNS
): DashboardRow[] {
  const visibleCells = layout.filter((cell) => visible(cell.section))
  if (columns <= 1) return visibleCells.map((cell) => ({ cells: [{ ...cell }] }))
  const groups: DashboardCell[][] = []
  let group: DashboardCell[] = []
  let used = 0
  for (const cell of visibleCells) {
    if (group.length > 0 && used + cell.span > columns) {
      groups.push(group)
      group = []
      used = 0
    }
    group.push({ ...cell })
    used += cell.span
    if (used >= columns) {
      groups.push(group)
      group = []
      used = 0
    }
  }
  if (group.length > 0) groups.push(group)
  return groups.map((row) => ({ cells: row }))
}

/**
 * How wide one section is inside a pane of `paneWidth`. A narrow pane gives
 * the section the whole pane. Otherwise the span is an exact share of the
 * three columns, gaps included.
 */
export function dashboardSectionWidth(paneWidth: number, span: number, narrow: boolean): number {
  if (paneWidth <= 0) return 0
  if (narrow) return paneWidth
  const used = Math.min(DASHBOARD_COLUMNS, Math.max(1, span))
  const column = (paneWidth - DASHBOARD_COLUMN_GAP_PX * (DASHBOARD_COLUMNS - 1)) / DASHBOARD_COLUMNS
  return column * used + DASHBOARD_COLUMN_GAP_PX * (used - 1)
}

/** Column span for a cell. A narrow pane stacks every cell. */
export function cellGridColumn(span: number, narrow: boolean): string {
  return narrow ? '1 / -1' : `span ${span}`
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
