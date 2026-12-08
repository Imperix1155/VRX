import { describe, expect, it } from 'vitest'
import { DASHBOARD_SECTIONS, type DashboardSection } from './types'
import {
  dashboardLayoutsEqual,
  dashboardSectionWidth,
  defaultDashboardLayout,
  layoutFromSections,
  normalizeDashboardLayout,
  packDashboardRows,
  resolveDashboardLayout,
  type DashboardCell
} from './dashboardLayout'

function spansOf(rows: ReturnType<typeof packDashboardRows>): number[][] {
  return rows.map((row) => row.cells.map((cell) => cell.span))
}

function sectionsOf(rows: ReturnType<typeof packDashboardRows>): DashboardSection[][] {
  return rows.map((row) => row.cells.map((cell) => cell.section))
}

describe('dashboard layout', () => {
  it('keeps a saved order on the same rows the dashboard shows today', () => {
    const rows = packDashboardRows(defaultDashboardLayout())
    expect(sectionsOf(rows)).toEqual([
      ['quick-launch'],
      ['wearing-now', 'invites'],
      ['popular'],
      ['hot']
    ])
    expect(spansOf(rows)).toEqual([[3], [1, 1], [3], [3]])
    // A short row stays short. The two glance sections do not grow into halves.
    expect(spansOf(rows)[1]?.reduce((sum, span) => sum + span, 0)).toBe(2)
  })

  it('leaves a lone 1-column section at one column when its neighbour is hidden', () => {
    const rows = packDashboardRows(defaultDashboardLayout(), (section) => section !== 'invites')
    expect(sectionsOf(rows)).toEqual([['quick-launch'], ['wearing-now'], ['popular'], ['hot']])
    expect(spansOf(rows)).toEqual([[3], [1], [3], [3]])
  })

  it('puts three 1-column sections on one row and stacks full-width ones', () => {
    const layout: DashboardCell[] = [
      { section: 'quick-launch', span: 1 },
      { section: 'wearing-now', span: 1 },
      { section: 'invites', span: 1 },
      { section: 'popular', span: 3 },
      { section: 'hot', span: 3 }
    ]
    const rows = packDashboardRows(layout)
    expect(sectionsOf(rows)).toEqual([
      ['quick-launch', 'wearing-now', 'invites'],
      ['popular'],
      ['hot']
    ])
    expect(spansOf(rows)[0]).toEqual([1, 1, 1])
  })

  it('keeps a saved dev.7 span exact, including a short row', () => {
    const saved: DashboardCell[] = [
      { section: 'hot', span: 1 },
      { section: 'popular', span: 1 },
      { section: 'quick-launch', span: 2 },
      { section: 'invites', span: 3 },
      { section: 'wearing-now', span: 1 }
    ]
    expect(spansOf(packDashboardRows(saved))).toEqual([[1, 1], [2], [3], [1]])
  })

  it('measures a section as an exact share of the pane', () => {
    expect(dashboardSectionWidth(0, 3, false)).toBe(0)
    expect(dashboardSectionWidth(900, 3, true)).toBe(900)
    expect(dashboardSectionWidth(1600, 1, false)).toBeCloseTo((1600 - 28) / 3)
    expect(dashboardSectionWidth(1600, 3, false)).toBe(1600)
  })

  it('rebuilds spans from a section list when the saved layout is a different order', () => {
    const sections: DashboardSection[] = ['popular', 'wearing-now', 'hot', 'invites']
    const resolved = resolveDashboardLayout({
      dashboardLayout: defaultDashboardLayout(),
      dashboardSections: sections
    })
    expect(resolved.map((cell) => cell.section)).toEqual(sections)
    expect(resolved.map((cell) => cell.span)).toEqual(
      layoutFromSections(sections).map((cell) => cell.span)
    )
    expect(packDashboardRows(resolved).map((row) => row.cells.map((cell) => cell.section))).toEqual(
      [['popular'], ['wearing-now'], ['hot'], ['invites']]
    )
  })

  it('drops unknown cells and appends a missing section at full width', () => {
    expect(
      normalizeDashboardLayout([
        { section: 'hot', span: 1 },
        { section: 'nope', span: 1 },
        { section: 'hot', span: 2 },
        { section: 'invites', span: 9 },
        'popular'
      ])
    ).toEqual([
      { section: 'hot', span: 1 },
      { section: 'invites', span: 3 },
      { section: 'quick-launch', span: 3 },
      { section: 'wearing-now', span: 3 },
      { section: 'popular', span: 3 }
    ])
  })

  it('treats the default layout as equal to itself only', () => {
    const layout = defaultDashboardLayout()
    expect(dashboardLayoutsEqual(layout, defaultDashboardLayout())).toBe(true)
    expect(
      dashboardLayoutsEqual(
        layout,
        layout.map((cell, index) => (index === 0 ? { ...cell, span: 1 } : cell))
      )
    ).toBe(false)
    expect(DASHBOARD_SECTIONS).toHaveLength(layout.length)
  })
})
