import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DASHBOARD_CARD_MIN_PX,
  dashboardCardColumns,
  dashboardSectionCards,
  fillRows,
  PICTURE_COLUMN_STEPS,
  pictureColumns
} from './pictureColumns'

describe('pictureColumns', () => {
  it('matches the picture grid steps', () => {
    expect(pictureColumns(300)).toBe(1)
    expect(pictureColumns(579)).toBe(2)
    expect(pictureColumns(1479)).toBe(2)
    expect(pictureColumns(1599)).toBe(3)
    expect(pictureColumns(3119)).toBe(5)
    expect(pictureColumns(4799)).toBe(7)
    expect(pictureColumns(9000)).toBe(8)
  })

  it('stays in step with the container queries in main.css', () => {
    const css = readFileSync(join(__dirname, '../assets/main.css'), 'utf8')
    const steps = [...css.matchAll(/@container \(min-width: (\d+)px\) \{\s*\.picture-grid\b/g)].map(
      (match) => Number(match[1])
    )
    expect(steps).toEqual([...PICTURE_COLUMN_STEPS])
  })
})

describe('dashboard card tracks', () => {
  it('adds a column once another card fits at the minimum width', () => {
    // Two cards and the 16 px between them.
    const two = DASHBOARD_CARD_MIN_PX * 2 + 16
    expect(dashboardCardColumns(200)).toBe(1)
    expect(dashboardCardColumns(two - 1)).toBe(1)
    expect(dashboardCardColumns(two)).toBe(2)
    expect(dashboardCardColumns(3200)).toBe(9)
    // Not measured yet.
    expect(dashboardCardColumns(0)).toBe(2)
  })

  it('matches the dashboard card grid in main.css', () => {
    const css = readFileSync(join(__dirname, '../assets/main.css'), 'utf8')
    expect(css).toContain('repeat(var(--dashboard-card-columns, 1), minmax(0, 1fr))')
    expect(css).toContain('--dashboard-card-columns')
    expect(css).toContain('height: min(16.75rem, 18dvh, calc(100cqw * 7 / 16))')
    expect(css).toContain('max-height: min(16.75rem, 18dvh)')
    expect(css).toContain('max-height: min(36rem, 70dvh)')
    expect(css).not.toContain('align-items: stretch')
    expect(css).not.toContain('minmax(0, 38rem)')
  })
})

describe('dashboardSectionCards', () => {
  it('fills a full-width picture row and stops a shared or compact row at two', () => {
    expect(dashboardSectionCards(6, 6, false)).toBe(6)
    expect(dashboardSectionCards(6, 6, true)).toBe(2)
    expect(dashboardSectionCards(4, 3, false)).toBe(2)
    expect(dashboardSectionCards(4, 3, true)).toBe(2)
    expect(dashboardSectionCards(4, 4, false)).toBe(2)
    expect(dashboardSectionCards(4, 2, false)).toBe(2)
    expect(dashboardSectionCards(1, 3, false)).toBe(1)
    expect(dashboardSectionCards(1, 6, false)).toBe(1)
  })
})

describe('fillRows', () => {
  it('rounds up to whole rows and never shows fewer than asked', () => {
    expect(fillRows(4, 2)).toBe(4)
    expect(fillRows(4, 3)).toBe(6)
    expect(fillRows(4, 5)).toBe(5)
    expect(fillRows(4, 7)).toBe(7)
    expect(fillRows(6, 5)).toBe(10)
    expect(fillRows(2, 1)).toBe(2)
  })
})
