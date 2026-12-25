/**
 * Activity page (owner, 2026-10-27): friends coming online, joining a world,
 * and going offline, newest first, for both platforms in one list. Since
 * 2026-11-15 (owner) main saves it on this computer, per account, and the
 * instances the user was in are a second list under the same header. This page
 * only reads what main holds (`queries/history.ts`), so opening it makes no
 * platform request.
 *
 * Both platforms share one row layout. Each entry is a capsule tinted with its
 * platform's color (owner, 2026-10-27); the platform pill carries the platform
 * in words, never color alone. The TopBar's platform filter scopes the list;
 * the Show control here picks a kind and is saved like any other setting.
 * Clear forgets only what that scope shows. A row opens that friend's details
 * on the Friends page.
 */
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ACTIVITY_FILTERS,
  ACTIVITY_SEARCH_MAX_LENGTH,
  type ActivityEntry,
  type ActivityFilter
} from '@shared/activity'
import type { LinkSnapshot } from '@shared/linkedProfiles'
import type { Friend, Platform } from '@shared/types'
import { asTranslate } from '../i18n/translate'
import { useAuthStatus } from '../queries/auth'
import { useFriends } from '../queries/friends'
import { useActivityList, useInstanceVisits } from '../queries/history'
import { useLinkedProfiles } from '../queries/linkedProfiles'
import { useAppliedSearch } from '../hooks/useAppliedSearch'
import { useNotConnectedGate } from '../hooks/useNotConnectedGate'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useProfileSelection } from '../stores/profileSelection'
import type { PlatformFilter } from '../stores/friends'
import type { ProfileTarget } from '../utils/projectLinkedFriends'
import { NOT_CONNECTED_KEY } from '../utils/notConnectedKeys'
import {
  ACTIVITY_KEEP_LABEL_KEYS,
  activityTimeFormats,
  describeActivity,
  formatActivityTime
} from '../utils/activityText'
import { ActivityClearDialog, ActivityKeepDialog } from './ActivityDialogs'
import { Avatar } from './Avatar'
import EmptyCard from './EmptyCard'
import HistoryListBody from './HistoryListBody'
import InstanceVisitList from './InstanceVisitList'
import NotConnectedCard from './NotConnectedCard'
import PlatformPill from './PlatformPill'
import SearchBox from './SearchBox'
import SegmentedControl from './SegmentedControl'
import { initialOf } from '../utils/initialOf'
import {
  ACTIVITY_DATE_PRESETS,
  activityDateBounds,
  type ActivityDatePreset
} from '../utils/activityRange'

/** The page's tabs: the Activity list's kinds, then the instance log. */
const INSTANCES = 'instances'
type ActivityTab = ActivityFilter | typeof INSTANCES
const ACTIVITY_TABS: readonly ActivityTab[] = [...ACTIVITY_FILTERS, INSTANCES]
const FILTER_LABEL_KEYS: Record<ActivityTab, string> = {
  all: 'activity.kinds.all',
  online: 'activity.kinds.online',
  world: 'activity.kinds.world',
  offline: 'activity.kinds.offline',
  friends: 'activity.kinds.friends',
  instances: 'activity.kinds.instances'
}
const DATE_LABEL_KEYS: Record<ActivityDatePreset, string> = {
  today: 'activity.range.today',
  '7d': 'activity.range.7d',
  '30d': 'activity.range.30d',
  all: 'activity.range.all',
  custom: 'activity.range.custom'
}

function friendKey(platform: Friend['platform'], platformUserId: string): string {
  return `${platform}\u0000${platformUserId}`
}

/** The same target a Friends row for this account would carry: a linked
 *  person under All, otherwise the one account. */
function profileTargetFor(
  entry: ActivityEntry,
  links: LinkSnapshot | undefined,
  platformFilter: PlatformFilter
): ProfileTarget {
  const ref = { platform: entry.platform, friendId: entry.platformUserId }
  const person = links?.profiles.find((profile) =>
    profile.members.some(
      (member) =>
        member.platform === entry.platform &&
        member.friendId === entry.platformUserId &&
        links.accountIds[member.platform] === member.platformAccountId
    )
  )
  if (person === undefined) return { kind: 'account', account: ref, personId: null }
  return platformFilter === 'all'
    ? { kind: 'person', personId: person.id, anchor: ref }
    : { kind: 'account', account: ref, personId: person.id }
}

function ActivityRow({
  entry,
  friend,
  time,
  dateTime,
  onOpen
}: {
  entry: ActivityEntry
  friend: Friend | undefined
  time: string
  dateTime: string
  onOpen: (entry: ActivityEntry) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const description = describeActivity(entry, asTranslate(t))
  const name = friend?.displayName ?? entry.displayName
  const body = (
    <>
      <span aria-hidden="true" className="shrink-0">
        {friend === undefined ? (
          <span className="grid h-[24px] w-[24px] place-items-center rounded-full text-[10px] font-semibold text-[var(--text-dim)] bg-[color-mix(in_srgb,var(--text)_10%,transparent)]">
            {initialOf(entry.displayName)}
          </span>
        ) : (
          <Avatar friend={friend} variant="small" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[var(--text)]" title={name}>
          {name}
        </span>
        {/* The full world name on hover, a "(#…)" tag included, like the hot
            cards (owner rule VRX-199). */}
        <span
          className="block truncate text-xs text-[var(--text-dim)]"
          title={entry.worldName ?? undefined}
        >
          {description}
        </span>
      </span>
      {/* One fixed column, and the pill fills it, so both platforms' pills are
          the same size and line up; the shorter word sits centered. */}
      <span className="flex w-[96px] shrink-0">
        <PlatformPill platform={entry.platform} className="w-full" />
      </span>
      <time
        dateTime={dateTime}
        className="w-[104px] shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-[var(--text-dim)]"
      >
        {time}
      </time>
    </>
  )
  const rowClass =
    'flex w-full items-center gap-[var(--space-3)] px-[var(--space-3)] py-[var(--space-2)] text-left'
  if (friend === undefined) {
    // No longer on the friends list: nothing to open.
    return <div className={rowClass}>{body}</div>
  }
  return (
    <button
      type="button"
      className={`${rowClass} cursor-pointer rounded-control hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--text-dim)] motion-safe:transition-colors`}
      aria-label={t('activity.rowAria', {
        name,
        platform: t(
          entry.platform === 'vrchat' ? 'dashboard.platformVrc' : 'dashboard.platformCvr'
        ),
        description,
        time
      })}
      onClick={() => onOpen(entry)}
    >
      {body}
    </button>
  )
}

export default function ActivityView(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const vrcFriends = useFriends('vrchat').data
  const cvrFriends = useFriends('chilloutvr').data
  const platformFilter = useFriendsStore((s) => s.platformFilter)
  const filter = useSettingsStore((s) => s.settings.activityFilter)
  const keepFor = useSettingsStore((s) => s.settings.activityKeepFor)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const links = useLinkedProfiles().data
  const openFriend = (entry: ActivityEntry): void => {
    useProfileSelection.getState().select(profileTargetFor(entry, links, platformFilter))
    useUiStore.getState().setActiveTab('friends')
  }
  const { selectedPlatform, isNotConnected, openAccounts } = useNotConnectedGate(platformFilter)
  const friendsByKey = useMemo(() => {
    const byKey = new Map<string, Friend>()
    for (const friend of [...(vrcFriends ?? []), ...(cvrFriends ?? [])]) {
      byKey.set(friendKey(friend.platform, friend.platformUserId), friend)
    }
    return byKey
  }, [vrcFriends, cvrFriends])

  const searchInputRef = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const text = useAppliedSearch(search)
  const [datePreset, setDatePreset] = useState<ActivityDatePreset>('all')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const now = new Date()
  const dates = activityDateBounds(datePreset, now, customFrom, customTo)
  const filtering = text !== '' || dates.from !== undefined || dates.to !== undefined
  // Clear takes everything in the filters above, so it is off from the first
  // letter of a search, not only once the search is applied.
  const canClear = !filtering && search.trim() === ''

  // Saved history belongs to an account, and main learns the account only when
  // the sign-in check answers, a few seconds after launch. Until then an empty
  // list means "not known yet", never "nothing saved".
  const auth = { vrchat: useAuthStatus('vrchat'), chilloutvr: useAuthStatus('chilloutvr') }
  const platforms: Platform[] =
    platformFilter === 'all' ? ['vrchat', 'chilloutvr'] : [platformFilter]
  const isSigningIn = platforms.some((platform) => auth[platform].isPending)
  // Which list is open is not saved: the page opens on the Activity list.
  const [showInstances, setShowInstances] = useState(false)
  const asked = { platforms, query: { text, ...dates } }
  const activity = useActivityList({ ...asked, filter }, { enabled: !showInstances, isSigningIn })
  const visits = useInstanceVisits(asked, { enabled: showInstances, isSigningIn })
  const list = showInstances ? visits : activity

  const [keepOpen, setKeepOpen] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const clearShown = (): void => {
    // Only what is on screen, saved entries included: the filtered platforms
    // and the shown kind. Main says when they are gone, and the page reads
    // again; a Clear that failed leaves the list as it is.
    const cleared = showInstances
      ? window.vrx.clearInstanceLog({ platforms })
      : window.vrx.clearActivity({ platforms, filter })
    cleared.catch(() => undefined)
  }

  const language = i18n.language
  const formats = useMemo(() => activityTimeFormats(language), [language])

  if (isNotConnected) {
    return (
      <NotConnectedCard
        message={selectedPlatform === null ? null : t(NOT_CONNECTED_KEY.activity[selectedPlatform])}
        onOpenAccounts={openAccounts}
      />
    )
  }

  let empty: React.JSX.Element
  if (filtering) {
    empty = <EmptyCard heading={t('activity.noMatches')} hint={t('activity.noMatchesHint')} />
  } else if (showInstances) {
    empty = (
      <EmptyCard
        heading={t('instances.emptyHeading')}
        hint={t(keepFor === 'session' ? 'instances.sessionHint' : 'instances.emptyHint')}
      />
    )
  } else if (filter !== 'all') {
    empty = <EmptyCard heading={t('activity.filteredEmpty')} />
  } else {
    empty = <EmptyCard heading={t('activity.emptyHeading')} hint={t('activity.emptyHint')} />
  }

  return (
    <section aria-label={t('shell.nav.activity')}>
      <div className="mb-[12px] flex flex-col gap-[var(--space-2)]">
        <div className="flex flex-wrap items-center justify-between gap-[var(--space-2)]">
          <SegmentedControl
            values={ACTIVITY_TABS}
            active={showInstances ? INSTANCES : filter}
            labelKeys={FILTER_LABEL_KEYS}
            ariaLabel={t('activity.filterAria')}
            onChange={(value) => {
              setShowInstances(value === INSTANCES)
              if (value !== INSTANCES) updateSettings({ activityFilter: value })
            }}
          />
          <div className="flex items-center gap-[var(--space-1)]">
            {/* How long activity stays saved: the choice in words, and the
              button that changes it (owner, 2026-11-15). */}
            <button
              type="button"
              onClick={() => setKeepOpen(true)}
              aria-label={t('activity.keep.buttonAria', {
                choice: t(ACTIVITY_KEEP_LABEL_KEYS[keepFor])
              })}
              className="rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] motion-safe:transition-colors"
            >
              {t('activity.keep.button', { choice: t(ACTIVITY_KEEP_LABEL_KEYS[keepFor]) })}
            </button>
            <button
              type="button"
              // Not `disabled`: once the list it cleared is empty, a disabled
              // button would drop keyboard focus to the page.
              aria-disabled={list.rows.length === 0 || !canClear}
              aria-label={
                canClear
                  ? t(showInstances ? 'instances.clearAria' : 'activity.clearAria')
                  : t('activity.clearFiltered')
              }
              onClick={() => {
                if (list.rows.length === 0 || !canClear) return
                // Saved history is deleted for good, so ask first. With nothing
                // saved, Clear acts at once as it always did.
                if (keepFor === 'session') clearShown()
                else setClearOpen(true)
              }}
              className="rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent motion-safe:transition-colors"
            >
              {t('activity.clear')}
            </button>
          </div>
        </div>
        <SearchBox
          inputRef={searchInputRef}
          value={search}
          onChange={setSearch}
          maxLength={ACTIVITY_SEARCH_MAX_LENGTH}
          label={t('activity.search.aria')}
          placeholder={t('activity.search.placeholder')}
          clearLabel={t('activity.search.clear')}
        />
        <div className="flex flex-wrap items-center gap-[var(--space-2)]">
          <SegmentedControl
            values={ACTIVITY_DATE_PRESETS}
            active={datePreset}
            labelKeys={DATE_LABEL_KEYS}
            ariaLabel={t('activity.range.aria')}
            onChange={setDatePreset}
          />
          {datePreset === 'custom' && (
            <>
              <label
                htmlFor="activity-from"
                className="flex items-center gap-[var(--space-1)] text-xs text-[var(--text-dim)]"
              >
                {t('activity.range.from')}
                <input
                  id="activity-from"
                  type="date"
                  value={customFrom}
                  onChange={(event) => setCustomFrom(event.target.value)}
                  className="glass-layer rounded-control border border-[var(--border)] bg-transparent px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text)]"
                />
              </label>
              <label
                htmlFor="activity-to"
                className="flex items-center gap-[var(--space-1)] text-xs text-[var(--text-dim)]"
              >
                {t('activity.range.to')}
                <input
                  id="activity-to"
                  type="date"
                  value={customTo}
                  onChange={(event) => setCustomTo(event.target.value)}
                  className="glass-layer rounded-control border border-[var(--border)] bg-transparent px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text)]"
                />
              </label>
            </>
          )}
        </div>
      </div>
      <HistoryListBody
        list={list}
        loading={t('activity.loading')}
        error={t(showInstances ? 'instances.error' : 'activity.error')}
        empty={empty}
      >
        {showInstances ? (
          <InstanceVisitList visits={visits.rows} now={now} formats={formats} />
        ) : (
          <ol className="flex flex-col gap-[6px]">
            {activity.rows.map((entry) => {
              const at = new Date(entry.at)
              return (
                <li key={entry.id} className={`platform-row platform-row--${entry.platform}`}>
                  <ActivityRow
                    entry={entry}
                    friend={friendsByKey.get(friendKey(entry.platform, entry.platformUserId))}
                    time={formatActivityTime(at, now, formats)}
                    dateTime={at.toISOString()}
                    onOpen={openFriend}
                  />
                </li>
              )
            })}
          </ol>
        )}
      </HistoryListBody>
      {keepOpen && (
        <ActivityKeepDialog
          value={keepFor}
          onChange={(value) => updateSettings({ activityKeepFor: value })}
          onClose={() => setKeepOpen(false)}
        />
      )}
      {clearOpen && (
        <ActivityClearDialog
          body={showInstances ? t('instances.clearBody') : undefined}
          onConfirm={clearShown}
          onClose={() => setClearOpen(false)}
        />
      )}
    </section>
  )
}
