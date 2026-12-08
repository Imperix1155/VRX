import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DASHBOARD_CARD_MAX_PX,
  DASHBOARD_CARD_MIN_PX,
  dashboardCardColumns,
  dashboardCardTrack,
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
  it('stays the same width for one card as for a full row, and never passes the max', () => {
    for (const width of [700, 1024, 1600, 1920, 3200]) {
      const track = dashboardCardTrack(width)
      expect(track).toBeGreaterThan(0)
      expect(track).toBeLessThanOrEqual(DASHBOARD_CARD_MAX_PX)
      expect(track).toBe(dashboardCardTrack(width))
      const columns = dashboardCardColumns(width)
      expect(columns).toBeGreaterThanOrEqual(1)
      if (width >= DASHBOARD_CARD_MIN_PX)
        expect(track).toBeGreaterThanOrEqual(Math.min(width, DASHBOARD_CARD_MIN_PX))
    }
    expect(dashboardCardColumns(3200)).toBeGreaterThan(dashboardCardColumns(700))
    expect(dashboardCardTrack(3119, 1)).toBe(DASHBOARD_CARD_MAX_PX)
    expect(dashboardCardTrack(3119, 2)).toBe(DASHBOARD_CARD_MAX_PX)
    expect(dashboardCardTrack(3119, 3)).toBeLessThanOrEqual(DASHBOARD_CARD_MAX_PX)
    expect(dashboardCardTrack(3119, 3)).toBeGreaterThanOrEqual(DASHBOARD_CARD_MIN_PX)
    expect(dashboardCardTrack(3119, 1)).toBeGreaterThanOrEqual(dashboardCardTrack(3119, 3))
    expect(dashboardCardTrack(200)).toBe(200)
  })

  it('matches the dashboard card grid in main.css', () => {
    const css = readFileSync(join(__dirname, '../assets/main.css'), 'utf8')
    expect(css).toContain(`minmax(0, ${DASHBOARD_CARD_MAX_PX / 16}rem)`)
    expect(css).toContain('--dashboard-card-columns')
    expect(css).toContain('max-height: min(16.75rem, 18dvh)')
    expect(css).toContain('max-height: min(36rem, 70dvh)')
    expect(css).not.toContain('align-items: stretch')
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
