/**
 * Picture card columns by content width. Mirrors the `.picture-grid` and
 * `.hot-grid--picture` container queries in `main.css` (a test keeps the two
 * in step): one column below 440 px, two up to 1,480 px, then one more each
 * time a column would pass about 730 px, up to eight.
 *
 * The Dashboard does not use these steps. Its cards are `.dashboard-cards`:
 * the cards on the row share the section, and a wider section adds a column
 * once another card fits at {@link DASHBOARD_CARD_MIN_PX}. Picture height is
 * capped in CSS, so filling the width does not make a card taller.
 * {@link dashboardSectionCards} then stops a section that shares its row at
 * two cards.
 */
import { DASHBOARD_COLUMNS } from '@shared/dashboardLayout'
import { DASHBOARD_SECTION_CARDS } from './dashboardAggregations'

export const PICTURE_COLUMN_STEPS = [440, 1480, 2200, 2920, 3640, 4360, 5080] as const

/**
 * Dashboard card track, matching `.dashboard-cards-grid`. A column is added
 * once another card fits at the minimum. The cards on the row share the
 * section's width. Height is not part of this: CSS caps the picture.
 */
export const DASHBOARD_CARD_MIN_PX = 320
export const DASHBOARD_CARD_GAP_PX = 16

/**
 * How many cards fit on one row. An unmeasured width is two. The count does
 * not depend on how many cards exist.
 */
export function dashboardCardColumns(sectionWidth: number): number {
  if (sectionWidth <= 0) return 2
  if (sectionWidth < DASHBOARD_CARD_MIN_PX) return 1
  const slot = DASHBOARD_CARD_MIN_PX + DASHBOARD_CARD_GAP_PX
  return Math.max(1, Math.floor((sectionWidth + DASHBOARD_CARD_GAP_PX) / slot))
}

/**
 * Cards one dashboard section renders on its row.
 *
 * `fitted` is how many columns the section's width can hold
 * ({@link dashboardCardColumns}). A full-width picture section uses all of
 * them. Compact cards, and any section that does not occupy the whole row
 * (`placed` under {@link DASHBOARD_COLUMNS}), stop at
 * {@link DASHBOARD_SECTION_CARDS}. The Hot Instances and Explore pages are
 * the full lists.
 */
export function dashboardSectionCards(fitted: number, placed: number, compact: boolean): number {
  const columns = Math.max(1, Math.floor(fitted) || 1)
  if (compact || placed < DASHBOARD_COLUMNS) return Math.min(DASHBOARD_SECTION_CARDS, columns)
  return columns
}

/**
 * The width of one card when `count` cards share the section. They split the
 * section. A wider section adds columns, up to how many cards there are, so
 * one card fills the section and a row of cards does too.
 */
export function dashboardCardTrack(sectionWidth: number, count = 1): number {
  if (sectionWidth <= 0 || count <= 0) return 0
  const columns = Math.min(count, dashboardCardColumns(sectionWidth))
  if (columns <= 1) return sectionWidth
  return (sectionWidth - DASHBOARD_CARD_GAP_PX * (columns - 1)) / columns
}

export function pictureColumns(width: number): number {
  let columns = 1
  for (const step of PICTURE_COLUMN_STEPS) if (width >= step) columns += 1
  return columns
}

/**
 * How many picture cards to show so the rows come out full (owner,
 * 2026-11-01: no half-empty rows on wide screens). At least `wanted`, rounded
 * up to whole rows; the caller still stops at the cards it actually has.
 */
export function fillRows(wanted: number, columns: number): number {
  const perRow = Math.max(1, Math.floor(columns))
  return Math.max(wanted, Math.ceil(wanted / perRow) * perRow)
}
