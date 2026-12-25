import { describe, expect, it } from 'vitest'
import { DASHBOARD_SECTIONS, type DashboardSection } from './types'
import {
  cycleDashboardSpan,
  dashboardLayoutsEqual,
  dashboardSectionWidth,
  dashboardSectionsFromLayout,
  defaultDashboardLayout,
  migrateV35Layout,
  layoutWithSectionOrder,
  normalizeDashboardLayout,
  packDashboardRows,
  packEditRows,
  placeBeside,
  placeOnOwnRow,
  spanFromGridX,
  type DashboardCell
} from './dashboardLayout'

function placedOf(rows: ReturnType<typeof packDashboardRows>): number[][] {
  return rows.map((row) => row.cells.map((cell) => cell.placed))
}

function sectionsOf(rows: ReturnType<typeof packDashboardRows>): string[][] {
  return rows.map((row) => row.cells.map((cell) => cell.section))
}

function cell(
  section: DashboardCell['section'],
  span: DashboardCell['span'],
  alone: DashboardCell['alone'] = 'fill'
): DashboardCell {
  return { section, span, alone }
}

describe('dashboard layout', () => {
  it('gives a new install one full-width row per block, numbers first', () => {
    const rows = packDashboardRows(defaultDashboardLayout())
    expect(sectionsOf(rows)).toEqual([
      ['stats'],
      ['quick-launch'],
      ['wearing-now'],
      ['invites'],
      ['hot'],
      ['popular']
    ])
    expect(placedOf(rows)).toEqual([[6], [6], [6], [6], [6], [6]])
    expect(dashboardSectionsFromLayout(defaultDashboardLayout())).toEqual([...DASHBOARD_SECTIONS])
  })

  it('expands into the space a hidden partner left', () => {
    const layout = [cell('invites', 3), cell('hot', 3), cell('popular', 6)]
    const rows = packDashboardRows(layout, (section) => section !== 'invites')
    expect(sectionsOf(rows)).toEqual([['hot'], ['popular']])
    expect(placedOf(rows)).toEqual([[6], [6]])
  })

  it('keeps a width when the section asked not to expand', () => {
    const rows = packDashboardRows([cell('hot', 3, 'keep'), cell('popular', 6)])
    expect(placedOf(rows)).toEqual([[3], [6]])
  })

  it('puts a third, a half and two thirds on rows that fill', () => {
    const layout = [
      cell('quick-launch', 2),
      cell('wearing-now', 2),
      cell('invites', 2),
      cell('hot', 3),
      cell('popular', 3),
      cell('stats', 4, 'keep')
    ]
    const rows = packDashboardRows(layout)
    expect(sectionsOf(rows)).toEqual([
      ['quick-launch', 'wearing-now', 'invites'],
      ['hot', 'popular'],
      ['stats']
    ])
    expect(placedOf(rows)).toEqual([[2, 2, 2], [3, 3], [4]])
  })

  it('shares leftover columns across the sections that expand', () => {
    const rows = packDashboardRows([cell('quick-launch', 2), cell('wearing-now', 2)])
    expect(placedOf(rows)).toEqual([[3, 3]])
  })

  it('gives leftover columns to the section that expands, not the one that keeps its width', () => {
    const rows = packDashboardRows([cell('invites', 2, 'keep'), cell('hot', 2)])
    expect(placedOf(rows)).toEqual([[2, 4]])
  })

  it('draws a lone half block at half width and marks the rest as fill', () => {
    const rows = packEditRows([cell('popular', 3)])
    expect(rows[0]?.cells[0]).toMatchObject({ requested: 3, hatch: 3, span: 3 })
  })

  it('puts a full block beside another by making both half', () => {
    const layout = [cell('quick-launch', 6), cell('wearing-now', 6), cell('hot', 6)]
    const next = placeBeside(layout, 'hot', 'quick-launch', 'right')
    expect(next.map((item) => item.section)).toEqual(['quick-launch', 'hot', 'wearing-now'])
    expect(next.find((item) => item.section === 'quick-launch')?.span).toBe(3)
    expect(next.find((item) => item.section === 'hot')?.span).toBe(3)
  })

  it('keeps a side drop on one row whatever comes before it', () => {
    const ahead = [
      [],
      [cell('stats', 2)],
      [cell('stats', 3)],
      [cell('stats', 4)],
      [cell('stats', 2), cell('invites', 3)]
    ]
    for (const before of ahead) {
      for (const host of [2, 3, 4, 6] as const) {
        for (const moving of [2, 3, 4, 6] as const) {
          for (const side of ['left', 'right'] as const) {
            const layout = [...before, cell('quick-launch', host), cell('hot', moving)]
            const next = placeBeside(layout, 'hot', 'quick-launch', side)
            const pair = side === 'left' ? ['hot', 'quick-launch'] : ['quick-launch', 'hot']
            expect(sectionsOf(packDashboardRows(next)).map((row) => row.join())).toContainEqual(
              expect.stringContaining(pair.join())
            )
            expect(next.slice(0, before.length)).toEqual(before)
          }
        }
      }
    }
  })

  it('gives a block dropped between rows a row of its own, wider only when it has to be', () => {
    for (const span of [2, 3, 4, 6] as const) {
      const layout = [cell('quick-launch', 3), cell('hot', span), cell('invites', 6)]
      for (const index of [0, 1, 2]) {
        const next = placeOnOwnRow(layout, 'hot', index)
        expect(next[index]?.section).toBe('hot')
        expect(sectionsOf(packDashboardRows(next))).toContainEqual(['hot'])
        // Under the last block nothing is there to share a row with.
        expect(next[index]?.span).toBe(index === 2 || span === 4 ? span : 6)
      }
    }
    // A narrow pane stacks every block, so no width has to change.
    const halves = [cell('quick-launch', 3), cell('hot', 3)]
    expect(placeOnOwnRow(halves, 'hot', 0, 1).map((item) => item.span)).toEqual([3, 3])
  })

  it('packs blocks to the left and leaves the fill after the last one', () => {
    const rows = packEditRows([cell('quick-launch', 3), cell('hot', 2)])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.cells.map((item) => [item.section, item.requested, item.hatch])).toEqual([
      ['quick-launch', 3, 0],
      ['hot', 2, 1]
    ])
  })

  it('stacks every block when the pane is narrow', () => {
    const rows = packDashboardRows([cell('quick-launch', 3), cell('wearing-now', 3)], () => true, 1)
    expect(sectionsOf(rows)).toEqual([['quick-launch'], ['wearing-now']])
    expect(placedOf(rows)).toEqual([[1], [1]])
  })

  it('measures a block as an exact share of the pane', () => {
    expect(dashboardSectionWidth(0, 6, false)).toBe(0)
    expect(dashboardSectionWidth(900, 3, true)).toBe(900)
    expect(dashboardSectionWidth(1600, 2, false)).toBeCloseTo(((1600 - 14 * 5) / 6) * 2 + 14)
    expect(dashboardSectionWidth(1600, 6, false)).toBe(1600)
  })

  it('snaps a pointer to the nearest width', () => {
    expect(spanFromGridX(300, 0, 900)).toBe(2)
    expect(spanFromGridX(450, 0, 900)).toBe(3)
    expect(spanFromGridX(600, 0, 900)).toBe(4)
    expect(spanFromGridX(900, 0, 900)).toBe(6)
    // A half-width block that starts halfway across. Its right edge is the
    // grid's right edge, and the span is half, not the whole grid.
    const column = (900 - 14 * 5) / 6
    const halfway = 3 * (column + 14)
    expect(spanFromGridX(900, halfway, 900)).toBe(3)
    expect(cycleDashboardSpan(6, 1)).toBe(6)
    expect(cycleDashboardSpan(6, -1)).toBe(4)
    expect(cycleDashboardSpan(2, -1)).toBe(2)
    expect(cycleDashboardSpan(2, 1)).toBe(3)
  })

  it('applies a section list onto the layout and keeps each width', () => {
    const layout = defaultDashboardLayout().map((cell) =>
      cell.section === 'hot' ? { ...cell, span: 2 as const, alone: 'keep' as const } : cell
    )
    const sections: DashboardSection[] = ['popular', 'wearing-now', 'hot', 'invites']
    const next = layoutWithSectionOrder(layout, sections)
    expect(dashboardSectionsFromLayout(next)).toEqual([
      'popular',
      'wearing-now',
      'hot',
      'invites',
      'quick-launch'
    ])
    expect(next.find((item) => item.section === 'hot')).toEqual({
      section: 'hot',
      span: 2,
      alone: 'keep'
    })
    expect(next.find((item) => item.section === 'stats')?.span).toBe(6)
    expect(next.filter((item) => item.section !== 'stats').map((item) => item.span)).toEqual([
      6, 6, 2, 6, 6
    ])
  })

  it('drops unknown cells, turns a bad span into full width, and keeps the number row', () => {
    expect(
      normalizeDashboardLayout([
        { section: 'hot', span: 2, alone: 'keep' },
        { section: 'nope', span: 2 },
        { section: 'hot', span: 4 },
        { section: 'invites', span: 9 },
        'popular'
      ]).map((item) => [item.section, item.span, item.alone])
    ).toEqual([
      ['stats', 6, 'fill'],
      ['hot', 2, 'keep'],
      ['invites', 6, 'fill'],
      ['quick-launch', 6, 'fill'],
      ['wearing-now', 6, 'fill'],
      ['popular', 6, 'fill']
    ])
  })

  it('turns a saved three-column layout into sixths without moving sections', () => {
    expect(
      migrateV35Layout([
        { section: 'hot', span: 1 },
        { section: 'popular', span: 2 },
        { section: 'invites', span: 3 },
        { section: 'wearing-now', span: 1 }
      ])
    ).toEqual([
      { section: 'stats', span: 6, alone: 'fill' },
      { section: 'hot', span: 2, alone: 'fill' },
      { section: 'popular', span: 4, alone: 'fill' },
      { section: 'invites', span: 6, alone: 'fill' },
      { section: 'wearing-now', span: 2, alone: 'fill' }
    ])
  })

  it('treats the default layout as equal to itself only', () => {
    const layout = defaultDashboardLayout()
    expect(dashboardLayoutsEqual(layout, defaultDashboardLayout())).toBe(true)
    expect(
      dashboardLayoutsEqual(
        layout,
        layout.map((item, index) => (index === 0 ? { ...item, span: 2 } : item))
      )
    ).toBe(false)
    expect(
      dashboardLayoutsEqual(
        layout,
        layout.map((item) => ({ ...item, alone: 'keep' }))
      )
    ).toBe(false)
    expect(DASHBOARD_SECTIONS).toHaveLength(dashboardSectionsFromLayout(layout).length)
  })
})
