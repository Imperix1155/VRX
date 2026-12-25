/**
 * Hot Instances page (owner, 2026-10-18). Every hot instance for the selected
 * platform filter, most friends first, as picture cards. The Dashboard shows
 * only two of these; this page has the room for all of them.
 *
 * Shares the Dashboard's pieces exactly: `getHotInstances` (exact-instance
 * grouping, VRX-237), `HotInstanceCard`, the threshold/help header, the empty
 * state, and the non-modal `HotInstanceSheet`. The TopBar owns the page heading.
 * The Settings → Dashboard "Hot Instances" switch only hides the Dashboard
 * section; this page is always available.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useHotGridFocus } from '../hooks/useFocusFollowsList'
import { useFriendSummary } from '../hooks/useFriendSummary'
import { useHotInstanceSheet } from '../hooks/useHotInstanceSheet'
import { useSettingsStore } from '../stores/settings'
import { getHotInstances } from '../utils/dashboardAggregations'
import FriendsSourceNotice from './FriendsSourceNotice'
import HotInstanceCard from './HotInstanceCard'
import HotInstanceSheet from './HotInstanceSheet'
import HotInstancesHeader from './HotInstancesHeader'
import EmptyCard from './EmptyCard'
import LoadFailed from './LoadFailed'
import NotConnectedCard from './NotConnectedCard'

export default function HotInstancesView(): React.JSX.Element {
  const { t } = useTranslation()
  const threshold = useSettingsStore((s) => s.settings.hotInstanceThreshold)
  // The same sources and loading rules as the Dashboard.
  const { friends, hasData, isLoading, retry, sourceFailures, isAuthStatusPending, notConnected } =
    useFriendSummary()
  const hotInstances = getHotInstances(friends, threshold)
  const sheet = useHotInstanceSheet(hotInstances)
  const headerRef = useRef<HTMLElement>(null)
  // A card that leaves by itself (its friends moved on) hands keyboard focus
  // to the card in its place, not the page.
  const {
    attach: attachHotGrid,
    onFocus: onHotGridFocus,
    onBlur: onHotGridBlur
  } = useHotGridFocus(hotInstances, headerRef)

  if (isAuthStatusPending) {
    return <p className="text-sm text-[var(--text-dim)]">{t('common.loading')}</p>
  }
  if (notConnected) return <NotConnectedCard page="friends" platform={notConnected} />
  // Same gate as the Dashboard: a sign-in's empty placeholder is not a roster.
  if (!hasData) {
    if (isLoading) {
      return <p className="text-sm text-[var(--text-dim)]">{t('common.loading')}</p>
    }
    return <LoadFailed message={t('dashboard.error')} onRetry={retry} />
  }

  return (
    <div>
      <FriendsSourceNotice failures={sourceFailures} wording="summary" />
      {/* The top bar holds the page's heading; this one, for screen readers
          only, puts the cards' headings under it in order (§8). */}
      <section aria-labelledby="hot-instances-heading">
        <h2 id="hot-instances-heading" className="sr-only">
          {t('shell.nav.hot')}
        </h2>
        <div className="mb-[12px]">
          <HotInstancesHeader ref={headerRef} />
        </div>
        {hotInstances.length === 0 ? (
          <EmptyCard
            heading={t('dashboard.emptyHeading')}
            hint={t('dashboard.emptyHint', { threshold })}
          />
        ) : (
          <div className="picture-gridwrap">
            <div
              ref={attachHotGrid}
              className="picture-grid"
              onFocus={onHotGridFocus}
              onBlur={onHotGridBlur}
            >
              {hotInstances.map((hot) => (
                <HotInstanceCard
                  key={hot.groupKey}
                  hot={hot}
                  layout="picture"
                  onOpen={sheet.open}
                />
              ))}
            </div>
          </div>
        )}
      </section>
      <HotInstanceSheet instance={sheet.instance} onClose={sheet.close} />
    </div>
  )
}
