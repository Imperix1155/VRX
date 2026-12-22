/**
 * §9 Dashboard view (VRX-169).
 *
 * Renders:
 *  - Three stat cards (online / in-game / hot-instances), big VT323 numbers tinted by meaning.
 *  - Every section below in the order the user picked in Settings → Dashboard
 *    (owner, 2026-10-18 and 2026-10-27): Quick launch (one button per platform
 *    that starts the game, `DashboardQuickLaunch`; owner, 2026-11-18), the
 *    glance sections (the avatar worn
 *    and the latest invite per platform, `DashboardGlance`; neighbours share a
 *    row), Popular now and Hot Instances. Compact, saved per section, chooses
 *    the short cards; otherwise a section shows picture cards. Each section
 *    shows one row of cards (`pickOnePerPlatform`).
 *  - Hot Instances are EXACT instances by friend count (VRX-237 — same
 *    instanceId, never same-world). The hero pill doubles as the Join
 *    affordance when a member is joinable (VRX-237). "See all" opens the Hot
 *    Instances page, which shows every one.
 *  - Empty state when nothing is hot.
 *  - Quick reorder (owner, 2026-11-15): a right-click offers "Reorder"; while
 *    reorder mode is on, `DashboardReorderList` stands in for the sections,
 *    which stay mounted but hidden so nothing loads again afterwards.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFriendSummary } from '../hooks/useFriendSummary'
import { useHotInstanceSheet } from '../hooks/useHotInstanceSheet'
import { useHotGridFocus } from '../hooks/useFocusFollowsList'
import {
  DASHBOARD_COLUMNS,
  cellGridColumn,
  dashboardSectionWidth,
  isDashboardBlock,
  packDashboardRows,
  type DashboardBlock,
  type PackedCell
} from '@shared/dashboardLayout'
import type { Platform } from '@shared/types'
import {
  getDashboardStats,
  getHotInstances,
  pickOnePerPlatform
} from '../utils/dashboardAggregations'
import { useContentWidth, useDashboardNarrow } from '../hooks/usePictureColumns'
import { dashboardCardColumns, dashboardSectionCards } from '../utils/pictureColumns'
import { useGlanceVisibility } from '../hooks/useGlanceVisibility'
import { useAuthStatus } from '../queries/auth'
import { quickLaunchPlatforms } from '../utils/dashboardSections'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import FriendsSourceNotice from './FriendsSourceNotice'
import HotInstanceSheet from './HotInstanceSheet'
import HotInstanceCard from './HotInstanceCard'
import HotInstancesHeader, { HotInstancesEmpty } from './HotInstancesHeader'
import { ExploreDashboardPreviewRoute } from './ExploreRoute'
import DashboardGlance from './DashboardGlance'
import DashboardQuickLaunch from './DashboardQuickLaunch'
import NotConnectedCard from './NotConnectedCard'
import DashboardReorderList from './DashboardReorderList'
import { DashboardSectionMenu } from './DashboardSectionMenu'
import { ReorderMenu } from './ReorderControls'
import { useReorderMode, type MenuPoint } from '../hooks/useReorderMode'

// ─── StatCard ─────────────────────────────────────────────────────────────────

interface StatCardProps {
  value: number
  labelKey: string
  style?: React.CSSProperties
}

/**
 * One Dashboard statistic (owner, 2026-11-01: the three cards must read as one
 * set). Every card is the same: the number in VT323 (§7) and its label, both
 * neutral. "Friends online" counts in-game and active friends together, so
 * neither presence color would be honest, and the label says what it is.
 */
function StatCard({ value, labelKey, style }: StatCardProps): React.JSX.Element {
  const { t, i18n } = useTranslation()
  return (
    <div className="glass glass-layer min-w-0 p-[16px_18px]" style={style}>
      <div className="font-[family-name:var(--font-mono)] text-[38px] leading-none tabular-nums text-[var(--text)]">
        {new Intl.NumberFormat(i18n.language).format(value)}
      </div>
      <div className="mt-[var(--space-1)] text-[12.5px] text-[var(--text-dim)]">{t(labelKey)}</div>
    </div>
  )
}

// ─── Section heading (VT323 kicker style — DESIGN.md §9/glass.html) ──────────

function SectionHeading({ labelKey, id }: { labelKey: string; id: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    // A real heading so the section landmark can be labelled by it and
    // screen readers get a navigable outline (audit W5). The shared header
    // row owns the height and the gap under it.
    <h2 id={id} className="dashboard-section-heading text-[var(--text-dim)]">
      {t(labelKey)}
    </h2>
  )
}

// ─── DashboardView ────────────────────────────────────────────────────────────

/**
 * §9 Dashboard — stat cards + the two ordered sections.
 * Queries both platforms and merges the results.
 *
 * Load/error states mirror FriendsList's SWR pattern (audit W5): with NO cached
 * data at all, an in-flight initial load shows "loading" and an everything-failed
 * outage shows an error — never a misleading "0 / 0 / 0, no friends online".
 * Once either platform has data, partial results render (a background refetch
 * failure or one platform erroring keeps the last good numbers).
 */
function DashboardContent(): React.JSX.Element {
  const { t } = useTranslation()
  // Live from the store — changes apply immediately and persist via
  // useSettingsPersistence (VRX-184).
  const popularNow = useSettingsStore((s) => s.settings.dashboardPopularNow)
  const hotEnabled = useSettingsStore((s) => s.settings.hotInstancesEnabled)
  const quickLaunch = useSettingsStore((s) => s.settings.dashboardQuickLaunch)
  const layout = useSettingsStore((s) => s.settings.dashboardLayout)
  const compact = useSettingsStore((s) => s.settings.dashboardCompact)
  const hotThreshold = useSettingsStore((s) => s.settings.hotInstanceThreshold)
  // "See all" leads to the Hot Instances page, so it goes when that page is off.
  const showHotInstancesPage = useSettingsStore((s) => s.settings.showHotInstancesPage)
  const hideEmpty = useSettingsStore((s) => s.settings.dashboardHideEmpty)
  const [exploreDismissSignal, setExploreDismissSignal] = useState(0)
  // Popular now hides itself when it has nothing; it reports that here.
  const [popularHasContent, setPopularHasContent] = useState(true)

  // The Dashboard is a social surface, so it honors the global platform filter
  // (VRX-66): the stats + hot instances reflect only the selected platform(s).
  // A platform that failed while the other loaded gets its own line (issue 368).
  const {
    platformFilter,
    friends,
    hasData,
    isLoading,
    retry,
    sourceFailures,
    isAuthStatusPending,
    isNotConnected,
    notConnectedKey,
    openAccounts
  } = useFriendSummary()
  const scopedPlatforms = useMemo(
    (): Platform[] => (platformFilter === 'all' ? ['vrchat', 'chilloutvr'] : [platformFilter]),
    [platformFilter]
  )
  const narrow = useDashboardNarrow()
  const glance = useGlanceVisibility(scopedPlatforms)
  const vrcAuth = useAuthStatus('vrchat').data?.state
  const cvrAuth = useAuthStatus('chilloutvr').data?.state
  const launchPlatforms = quickLaunchPlatforms(scopedPlatforms, {
    vrchat: vrcAuth,
    chilloutvr: cvrAuth
  })
  // Compute hot instances BEFORE any early return so the sheet hook runs on
  // every render without breaking hook order. The sheet derives from the full
  // uncapped list (the page's list), so an open sheet stays put even if its
  // card drops out of the two shown.
  const hotInstances = hotEnabled ? getHotInstances(friends, hotThreshold, Infinity) : []
  const allHotCount = hotInstances.length
  // One row. A full-width picture section uses every column that fits.
  // Compact cards, and any section sharing the row, stop at two.
  const paneWidth = useContentWidth()
  const stats = getDashboardStats(friends, allHotCount)
  // "Hide empty sections" (owner, 2026-10-27): a section with nothing to show
  // steps aside. It does not change the other section's cards.
  const hotShown = hotEnabled && !(hideEmpty && allHotCount === 0)
  const popularShown = popularNow && popularHasContent
  const sectionVisible = (section: DashboardBlock, friendsReady: boolean): boolean => {
    if (section === 'stats') return friendsReady
    if (!friendsReady && section !== 'quick-launch' && section !== 'popular') return false
    switch (section) {
      case 'quick-launch':
        return quickLaunch && launchPlatforms.length > 0
      case 'wearing-now':
        return glance.wearing
      case 'invites':
        return glance.invites
      case 'popular':
        return popularShown
      case 'hot':
        return hotShown
    }
  }
  const placedOf = (section: DashboardBlock): number => {
    const rows = packDashboardRows(
      layout,
      (item) => sectionVisible(item, hasData),
      narrow ? 1 : DASHBOARD_COLUMNS
    )
    for (const row of rows) {
      const found = row.cells.find((cell) => cell.section === section)
      if (found) return found.placed
    }
    return DASHBOARD_COLUMNS
  }
  const hotPlaced = placedOf('hot')
  const hotColumns = dashboardCardColumns(dashboardSectionWidth(paneWidth, hotPlaced, narrow))
  const shownHot = pickOnePerPlatform(
    hotInstances,
    dashboardSectionCards(hotColumns, hotPlaced, compact.hot)
  )
  const popularLayout = compact.popular ? 'bar' : 'card'

  // The Dashboard has two contained, non-modal sheets. Opening one always
  // clears the other selection so keyboard activation cannot stack panels.
  const dismissExplore = useCallback(() => setExploreDismissSignal((signal) => signal + 1), [])
  const { selectedInstance, openSheet, closeSheet, clearSelection, fallbackFocusRef } =
    useHotInstanceSheet(hotInstances, dismissExplore)
  // As on the Hot Instances page: a card that leaves by itself hands keyboard
  // focus to the card in its place, not the page.
  const {
    attach: attachHotGrid,
    onFocus: onHotGridFocus,
    onBlur: onHotGridBlur
  } = useHotGridFocus(shownHot, fallbackFocusRef)

  // Quick reorder: no sheet left open over the reorder list once the mode
  // starts. The right-click menu belongs to the whole page (`DashboardView`).
  const reorderOn = useReorderMode().on
  const [wasReorderOn, setWasReorderOn] = useState(reorderOn)
  if (reorderOn !== wasReorderOn) {
    setWasReorderOn(reorderOn)
    if (reorderOn) {
      clearSelection()
      dismissExplore()
    }
  }

  if (isAuthStatusPending) {
    return <p className="text-sm text-[var(--text-dim)]">{t('dashboard.loading')}</p>
  }
  if (isNotConnected) {
    return (
      <NotConnectedCard
        message={notConnectedKey === null ? null : t(notConnectedKey)}
        onOpenAccounts={openAccounts}
      />
    )
  }
  // Every branch below keeps Popular now in the same slot, a keyed child of
  // the sections grid (always the second child of the root <div>), so React
  // reuses it when friends finish loading: an Explore sheet opened during the
  // load stays open. Quick launch is keyed the same way.
  const renderCell = (cell: PackedCell): React.JSX.Element | null => {
    const { section } = cell
    const span = cell.placed
    switch (section) {
      case 'stats':
        return (
          <div
            key="stats"
            data-section="stats"
            data-span={span}
            data-asked={cell.span}
            data-alone={cell.alone}
            className="min-w-0"
            style={{ gridColumn: cellGridColumn(span, narrow) }}
          >
            <div
              className="grid gap-[14px]"
              style={{
                gridTemplateColumns: narrow
                  ? 'minmax(0, 1fr)'
                  : `repeat(${hotEnabled ? 3 : 2}, minmax(0, 1fr))`
              }}
            >
              <StatCard value={stats.onlineCount} labelKey="dashboard.statOnlineLabel" />
              <StatCard value={stats.inGameCount} labelKey="dashboard.statInGameLabel" />
              {hotEnabled ? (
                <StatCard value={stats.hotCount} labelKey="dashboard.statHotLabel" />
              ) : null}
            </div>
          </div>
        )
      case 'quick-launch':
        return (
          <DashboardQuickLaunch
            key="quick-launch"
            platforms={scopedPlatforms}
            span={span}
            narrow={narrow}
          />
        )
      case 'wearing-now':
      case 'invites':
        return (
          <DashboardGlance
            key={section}
            platforms={scopedPlatforms}
            sections={[section]}
            span={span}
            narrow={narrow}
          />
        )
      case 'popular':
        return (
          <ExploreDashboardPreviewRoute
            key="popular"
            onSheetOpen={clearSelection}
            dismissSignal={exploreDismissSignal}
            cardLayout={popularLayout}
            onShownChange={setPopularHasContent}
            span={span}
            narrow={narrow}
          />
        )
      case 'hot':
        return (
          <section
            key="hot"
            aria-labelledby="dashboard-hot-heading"
            className="dashboard-section"
            data-section="hot"
            data-span={span}
            data-asked={cell.span}
            data-alone={cell.alone}
            style={{ gridColumn: cellGridColumn(span, narrow) }}
          >
            <HotInstancesHeader
              ref={fallbackFocusRef}
              heading={
                <SectionHeading
                  labelKey="dashboard.sectionHotInstances"
                  id="dashboard-hot-heading"
                />
              }
              extra={
                allHotCount > 0 && showHotInstancesPage ? (
                  <button
                    type="button"
                    aria-label={t('dashboard.seeAllAria', { count: allHotCount })}
                    onClick={() => useUiStore.getState().setActiveTab('hot')}
                    className="hot-header-see-all shrink-0 whitespace-nowrap rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-2)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
                  >
                    <span className="hot-header-see-all-full">
                      {t('dashboard.seeAll', { count: allHotCount })}
                    </span>
                    <span className="hot-header-see-all-short">
                      {t('dashboard.seeAllShort', { count: allHotCount })}
                    </span>
                  </button>
                ) : null
              }
            />
            <div className="dashboard-cards">
              <div
                className="dashboard-cards-grid"
                style={{
                  ['--dashboard-card-columns' as string]: String(Math.max(shownHot.length, 1))
                }}
                ref={attachHotGrid}
                onFocus={onHotGridFocus}
                onBlur={onHotGridBlur}
              >
                {shownHot.length === 0 ? (
                  <HotInstancesEmpty threshold={hotThreshold} />
                ) : (
                  shownHot.map((inst) => (
                    <HotInstanceCard
                      key={inst.groupKey}
                      instance={inst}
                      layout={compact.hot ? 'bar' : 'picture'}
                      onOpen={openSheet}
                    />
                  ))
                )}
              </div>
            </div>
          </section>
        )
    }
  }
  const sectionGrid = (friendsReady: boolean, hidden = false): React.JSX.Element => (
    <div
      className="dashboard-grid"
      hidden={hidden}
      data-dashboard-sections=""
      data-narrow={narrow ? '' : undefined}
    >
      {packDashboardRows(
        layout,
        (section) => sectionVisible(section, friendsReady),
        narrow ? 1 : DASHBOARD_COLUMNS
      )
        .flatMap((row) => row.cells)
        .map((cell) => renderCell(cell))}
    </div>
  )
  // Popular now reports its own emptiness. Unmounting it when it is empty
  // would leave nothing to notice when worlds arrive or the filter changes,
  // so the observer stays mounted outside the packed grid.
  const popularObserver =
    popularNow && !popularShown ? (
      <div hidden>
        <ExploreDashboardPreviewRoute
          onSheetOpen={clearSelection}
          dismissSignal={exploreDismissSignal}
          cardLayout={popularLayout}
          onShownChange={setPopularHasContent}
          span={6}
          narrow={narrow}
        />
      </div>
    ) : null

  if (!hasData) {
    // Loading while ANY scoped query is still pending or holds a placeholder
    // that has not failed (don't flash an error while the other platform may
    // yet deliver); error only when every scoped source has settled with nothing.
    if (isLoading) {
      return (
        <div>
          <p className="text-sm text-[var(--text-dim)]">{t('dashboard.loading')}</p>
          {sectionGrid(false)}
          {popularObserver}
        </div>
      )
    }
    // Manual retry (same affordance as FriendsList's Refresh) — without it the
    // only recovery is the background re-sync (hourly by default) or a view remount.
    return (
      <div>
        <div className="flex items-center gap-[var(--space-3)]">
          <p className="text-sm text-[var(--error)]">{t('dashboard.error')}</p>
          <button
            type="button"
            onClick={retry}
            className="rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
          >
            {t('dashboard.retry')}
          </button>
        </div>
        {sectionGrid(false)}
        {popularObserver}
      </div>
    )
  }

  return (
    <div className="relative">
      {/* The source line sits above the grid so Popular now keeps its slot.
          The number cards are the grid's first block. */}
      <div>
        <FriendsSourceNotice failures={sourceFailures} wording="summary" />
      </div>

      {/* Sections stay mounted but hidden in reorder mode, so nothing loads again.
          This node stays the second child of the root so Popular now is reused
          when friends finish loading. */}
      {sectionGrid(true, reorderOn)}
      {popularObserver}
      {reorderOn ? <DashboardReorderList /> : null}

      <HotInstanceSheet instance={selectedInstance} onClose={closeSheet} />
    </div>
  )
}

/**
 * Secondary navigation follows the content in every loading/feature state.
 *
 * This is also the area a right-click offers "Reorder" on. It is the whole
 * page, not only the cards: `AppShell` lets it grow to the bottom of the
 * window, so the empty space under a short Dashboard (few sections, a tall
 * window, reorder mode's short list) answers a right-click too.
 */
export default function DashboardView(): React.JSX.Element {
  const { t } = useTranslation()
  const pageRef = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const quickReorder = useSettingsStore((s) => s.settings.quickReorder)
  const reorderOn = useReorderMode().on
  const [menu, setMenu] = useState<{ point: MenuPoint; section: DashboardBlock | null } | null>(
    null
  )
  if (!quickReorder && menu !== null) setMenu(null)
  const close = (restoreFocus = false): void => {
    setMenu(null)
    if (restoreFocus) opener.current?.focus()
    opener.current = null
  }
  return (
    <div
      ref={pageRef}
      className="relative flex min-h-full flex-1 flex-col"
      data-dashboard-page=""
      onContextMenu={
        quickReorder
          ? (event) => {
              const container = pageRef.current
              if (!container) return
              event.preventDefault()
              const box = container.getBoundingClientRect()
              const fromKeyboard = event.clientX === 0 && event.clientY === 0
              const target = event.target instanceof HTMLElement ? event.target : container
              const anchor = fromKeyboard ? target.getBoundingClientRect() : null
              opener.current =
                document.activeElement instanceof HTMLElement ? document.activeElement : null
              const raw = target.closest('[data-section]')?.getAttribute('data-section')
              setMenu({
                point: {
                  x: (anchor ? anchor.left + 24 : event.clientX) - box.left,
                  y: (anchor ? anchor.bottom : event.clientY) - box.top
                },
                section: !reorderOn && isDashboardBlock(raw) ? raw : null
              })
            }
          : undefined
      }
    >
      {/* Same outer panel as Friends: 16 px padding on every side, hugging
          the cards. Empty space below stays on this page so a right-click
          still offers Reorder, without stretching the frost into a tail. */}
      <div
        data-page-panel=""
        className="glass-panel rounded-panel border border-[var(--glass-border)] p-[var(--space-4)]"
      >
        <DashboardContent />
        <div className="mt-[var(--space-4)] flex justify-end">
          <button
            type="button"
            className="rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-2)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
            onClick={() => {
              const { setSettingsCategory, setActiveTab } = useUiStore.getState()
              setSettingsCategory('dashboard')
              setActiveTab('settings')
            }}
          >
            {t('settings.dashboard.shortcut')}
          </button>
        </div>
      </div>
      {menu?.section != null ? (
        <DashboardSectionMenu section={menu.section} point={menu.point} onClose={close} />
      ) : (
        <ReorderMenu point={menu?.point ?? null} onClose={close} />
      )}
    </div>
  )
}
