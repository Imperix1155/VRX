import { describe, expect, it } from 'vitest'
import { DASHBOARD_SECTIONS, type DashboardSection } from './types'
import {
  DASHBOARD_TRACKS,
  dashboardLayoutsEqual,
  defaultDashboardLayout,
  itemGridStyle,
  layoutFromSections,
  normalizeDashboardLayout,
  packDashboardRows,
  packTracks,
  resolveDashboardLayout,
  type DashboardCell
} from './dashboardLayout'

function tracksOf(rows: ReturnType<typeof packDashboardRows>): number[][] {
  return rows.map((row) => row.cells.map((cell) => cell.tracks))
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
    expect(tracksOf(rows)).toEqual([
      [DASHBOARD_TRACKS],
      [3, 3],
      [DASHBOARD_TRACKS],
      [DASHBOARD_TRACKS]
    ])
    for (const row of tracksOf(rows)) {
      expect(row.reduce((sum, tracks) => sum + tracks, 0)).toBe(DASHBOARD_TRACKS)
    }
  })

  it('gives a lone glance section the whole row when its neighbour is hidden', () => {
    const rows = packDashboardRows(defaultDashboardLayout(), (section) => section !== 'invites')
    expect(sectionsOf(rows)).toEqual([['quick-launch'], ['wearing-now'], ['popular'], ['hot']])
    expect(
      tracksOf(rows).every(
        (row) => row.reduce((sum, tracks) => sum + tracks, 0) === DASHBOARD_TRACKS
      )
    ).toBe(true)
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
    expect(tracksOf(rows)[0]).toEqual([2, 2, 2])
  })

  it('lines launch buttons, a glance pair and two cards up on the same edges', () => {
    const pair = packDashboardRows([
      { section: 'wearing-now', span: 1 },
      { section: 'invites', span: 1 }
    ])
    // Two items in a full-width cell (the launch buttons, or two Popular now
    // cards) take the same tracks as the two glance sections beside each other.
    expect(packTracks(2, DASHBOARD_TRACKS)).toEqual([pair[0]?.cells.map((cell) => cell.tracks)])
    expect(itemGridStyle(2, 0, DASHBOARD_TRACKS).gridColumn).toBe('1 / span 3')
    expect(itemGridStyle(2, 1, DASHBOARD_TRACKS).gridColumn).toBe('4 / span 3')
  })

  it('stacks items inside a half-width cell and thirds inside a 1-column cell', () => {
    expect(packTracks(2, 3)).toEqual([[3], [3]])
    expect(packTracks(2, 2)).toEqual([[2], [2]])
    expect(packTracks(3, DASHBOARD_TRACKS)).toEqual([[2, 2, 2]])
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
