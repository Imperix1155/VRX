/**
 * Picture card columns by content width. Mirrors the `.picture-grid` and
 * `.hot-grid--picture` container queries in `main.css` (a test keeps the two
 * in step): one column below 440 px, two up to 1,480 px, then one more each
 * time a column would pass about 730 px, up to eight.
 *
 * The Dashboard does not use these steps. Its cards are `.dashboard-cards`:
 * a track stays between {@link DASHBOARD_CARD_MIN_PX} and
 * {@link DASHBOARD_CARD_MAX_PX}, and a wider section adds tracks.
 */
export const PICTURE_COLUMN_STEPS = [440, 1480, 2200, 2920, 3640, 4360, 5080] as const

/**
 * Dashboard card track, matching `.dashboard-cards-grid`. A column is added
 * once another card fits at the minimum. Fewer cards share the free space
 * and stop at the maximum (about the pre-#677 ultrawide column).
 */
export const DASHBOARD_CARD_MIN_PX = 320
export const DASHBOARD_CARD_MAX_PX = 608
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
 * The width of one card when `count` cards share the section. Never past the
 * max. A section narrower than the minimum uses its own width.
 */
export function dashboardCardTrack(sectionWidth: number, count = 1): number {
  if (sectionWidth <= 0 || count <= 0) return 0
  if (sectionWidth <= DASHBOARD_CARD_MAX_PX) return sectionWidth
  const columns = Math.min(count, dashboardCardColumns(sectionWidth))
  const share = (sectionWidth - DASHBOARD_CARD_GAP_PX * (columns - 1)) / columns
  return Math.min(DASHBOARD_CARD_MAX_PX, Math.max(DASHBOARD_CARD_MIN_PX, share))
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
