import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useUiStore } from '../stores/ui'
import { useSettingsStore } from '../stores/settings'
import { isPageShown } from '../utils/pages'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { VIEW_TITLE_KEYS } from '../utils/viewTitles'
import FriendsList from './FriendsList'
import DashboardView from './DashboardView'
import HotInstancesView from './HotInstancesView'
import ActivityView from './ActivityView'
import InboxView from './InboxView'
import SettingsView from './SettingsView'
import ErrorBoundary from './ErrorBoundary'
import RecoveryNotices from './RecoveryNotices'
import JoinConfirmDialog from './JoinConfirmDialog'
import ExploreRoute from './ExploreRoute'
import AvatarsView from './AvatarsView'
import SearchView from './SearchView'
import GroupsView from './GroupsView'
import { useExploreCoordinator } from '../hooks/useExploreCoordinator'

/** A page the user turned off falls back to the Dashboard before paint, so a
 *  stale tab (or a link from an older entry point) never shows a hidden page.
 *  A hot-instance alert click is the one way in: the alert outlives the page. */
function useHiddenPageFallback(): void {
  const activeTab = useUiStore((s) => s.activeTab)
  const showHotInstancesPage = useSettingsStore((s) => s.settings.showHotInstancesPage)
  const showExplorePage = useSettingsStore((s) => s.settings.showExplorePage)
  const showActivityPage = useSettingsStore((s) => s.settings.showActivityPage)
  const showInboxPage = useSettingsStore((s) => s.settings.showInboxPage)
  const showSearchPage = useSettingsStore((s) => s.settings.showSearchPage)
  const showGroupsPage = useSettingsStore((s) => s.settings.showGroupsPage)
  const hotOpenedFromAlert = useUiStore((s) => s.hotOpenedFromAlert)
  const shown =
    isPageShown(activeTab, {
      showHotInstancesPage,
      showExplorePage,
      showActivityPage,
      showInboxPage,
      showSearchPage,
      showGroupsPage
    }) ||
    (activeTab === 'hot' && hotOpenedFromAlert)
  useLayoutEffect(() => {
    if (!shown) useUiStore.getState().setActiveTab('dashboard')
  }, [shown])
}

function MainContent(): React.JSX.Element {
  const activeTab = useUiStore((s) => s.activeTab)

  switch (activeTab) {
    case 'friends':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <FriendsList />
        </ErrorBoundary>
      )
    case 'dashboard':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <DashboardView />
        </ErrorBoundary>
      )
    case 'hot':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <HotInstancesView />
        </ErrorBoundary>
      )
    case 'activity':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <ActivityView />
        </ErrorBoundary>
      )
    case 'inbox':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <InboxView />
        </ErrorBoundary>
      )
    case 'explore':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <ExploreRoute />
        </ErrorBoundary>
      )
    case 'search':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <SearchView />
        </ErrorBoundary>
      )
    case 'groups':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <GroupsView />
        </ErrorBoundary>
      )
    case 'avatars':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <AvatarsView />
        </ErrorBoundary>
      )
    case 'settings':
      return (
        <ErrorBoundary key={activeTab} variant="panel">
          <SettingsView />
        </ErrorBoundary>
      )
  }
}

/**
 * §8 App shell — 248px sidebar | 1fr main, height:100vh, only .main scrolls.
 * Grid + overflow rules are inline style (not Tailwind) so they exactly match
 * the §8 CSS spec without needing a custom Tailwind plugin. The 248px sidebar
 * width is shared via `--sidebar-width` so HotInstanceSheet can stay inside the
 * main content area instead of covering the sidebar.
 */
export default function AppShell(): React.JSX.Element {
  const { t } = useTranslation()
  const activeTab = useUiStore((s) => s.activeTab)
  useHiddenPageFallback()
  const mainRef = useRef<HTMLElement>(null)
  useExploreCoordinator()

  // One scroller holds every view, so a new view would otherwise open at the
  // previous view's offset (e.g. "See all" from low on the Dashboard).
  useLayoutEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [activeTab])

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'var(--sidebar-width) 1fr',
        // One row, never taller than the window: what does not fit scrolls
        // inside its own column instead of pushing the whole app up.
        gridTemplateRows: 'minmax(0, 1fr)',
        height: '100vh',
        padding: 'var(--space-4)',
        gap: 'var(--space-4)'
      }}
    >
      <Sidebar />
      {/* The landmark is labelled by the active view so screen-reader users hear
          which view the main region currently holds (audit W5). */}
      <main
        ref={mainRef}
        aria-label={t(VIEW_TITLE_KEYS[activeTab])}
        // tabIndex -1: programmatically focusable so the join dialog's
        // focus-restore has a stable container fallback (VRX-210). It is a
        // place to land, not a control, so the browser draws no ring around
        // the whole page.
        tabIndex={-1}
        className="outline-none"
        style={{
          overflowY: 'auto',
          // Keep the social filter fixed when a view gains or loses its scrollbar.
          scrollbarGutter: 'stable',
          padding:
            activeTab === 'settings'
              ? 'var(--space-2)'
              : 'var(--space-2) var(--space-2) var(--space-10)'
        }}
      >
        {/* Glass blur layers reach a little past their cards' right and bottom
            edges and are trimmed back by clip-path (main.css, "Edge reach").
            Clipping only hides paint, so without this wrapper the hidden part
            would still count as content and give the page a sideways
            scrollbar. Clipping here, at main's own padding edge, changes
            nothing that is visible. Down the page it only clips Settings,
            whose bottom padding is thinner than the reach; other views keep
            room for menus that open downward. */}
        <div
          style={{
            overflowX: 'clip',
            overflowY: activeTab === 'settings' ? 'clip' : 'visible',
            overflowClipMargin: 'var(--space-2)',
            // The Dashboard reaches the bottom of the window even when its
            // cards do not, so a right-click on the empty space below them
            // still offers "Reorder" (`DashboardView` grows into the rest).
            ...(activeTab === 'dashboard'
              ? { minHeight: '100%', display: 'flex', flexDirection: 'column' }
              : null)
          }}
        >
          <TopBar />
          <RecoveryNotices />
          {/* Friends, Settings and the Dashboard already sit on their own back
              panel. Every other page takes the same Layer 2 frost and the
              Friends padding so Layer 3 fields, rows and controls stack on it. */}
          {activeTab === 'friends' || activeTab === 'settings' || activeTab === 'dashboard' ? (
            <MainContent />
          ) : (
            <div
              data-page-panel=""
              className="glass-panel rounded-panel border border-[var(--glass-border)] p-[var(--space-4)]"
            >
              <MainContent />
            </div>
          )}
        </div>
      </main>
      {/* VRX-210: the ONE join confirmation dialog — mounted at shell level so
          every join surface (row pill, drawer, future hot-card join) is covered. */}
      <JoinConfirmDialog />
    </div>
  )
}
