/**
 * Activity page (owner, 2026-10-27): friends coming online, joining a world,
 * and going offline, newest first, for both platforms in one list. Main keeps
 * the list in memory from the live sockets (`activityFeed.ts`); this page only
 * reads it, so opening it makes no platform request. Since 2026-11-15
 * (owner) main also saves the list on this computer, per account: Show older
 * reads further back a page at a time, Kept for sets how long it stays, and
 * Clear asks first when it would delete saved entries.
 *
 * Both platforms share one row layout. Each entry is a capsule tinted with its
 * platform's color (owner, 2026-10-27); the platform pill carries the platform
 * in words, never color alone. The TopBar's platform filter scopes the list;
 * the Show control here picks a kind and is saved like any other setting.
 * Clear forgets only what that scope shows. A row opens that friend's details
 * on the Friends page.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  ACTIVITY_FILTERS,
  ACTIVITY_KEEP_DAYS,
  ACTIVITY_SEARCH_MAX_LENGTH,
  matchesActivityFilter,
  type ActivityEntry,
  type ActivityFilter,
  type ActivityListQuery
} from '@shared/activity'
import { ACTIVITY_MAX_ENTRIES_PER_PLATFORM, SEARCH_DEBOUNCE_MS } from '@shared/constants'
import type { LinkSnapshot } from '@shared/linkedProfiles'
import type { Friend, Platform } from '@shared/types'
import { asTranslate } from '../i18n/translate'
import { activityKey, clearActivity, useActivity } from '../queries/activity'
import { useAuthStatus } from '../queries/auth'
import { clearInstanceLog, useInstanceVisits } from '../queries/instanceLog'
import { useFriends } from '../queries/friends'
import { useLinkedProfiles } from '../queries/linkedProfiles'
import { useActivityPager } from '../hooks/useActivityPager'
import { useAppliedKeepFor } from '../hooks/useAppliedKeepFor'
import { useCarriedRows } from '../hooks/useCarriedRows'
import { useNotConnectedGate } from '../hooks/useNotConnectedGate'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useProfileSelection } from '../stores/profileSelection'
import type { PlatformFilter } from '../stores/friends'
import type { ProfileTarget } from '../utils/projectLinkedFriends'
import { NOT_CONNECTED_KEY } from '../utils/notConnectedKeys'
import { mergeActivity, olderThanList } from '../utils/activityPaging'
import {
  ACTIVITY_KEEP_LABEL_KEYS,
  activityTimeFormats,
  describeActivity,
  formatActivityTime
} from '../utils/activityText'
import { ActivityClearDialog, ActivityKeepDialog } from './ActivityDialogs'
import { Avatar } from './Avatar'
import PlatformPill from './PlatformPill'
import InstanceVisitList from './InstanceVisitList'
import SegmentedControl from './SegmentedControl'
import { initialOf } from '../utils/initialOf'
import {
  ACTIVITY_DATE_PRESETS,
  activityDateBounds,
  type ActivityDatePreset
} from '../utils/activityRange'

const DAY_MS = 86_400_000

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

const activityEntryId = (entry: ActivityEntry): number => entry.id

export default function ActivityView(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const activity = useActivity()
  const vrcFriends = useFriends('vrchat')
  const cvrFriends = useFriends('chilloutvr')
  const platformFilter = useFriendsStore((s) => s.platformFilter)
  const filter = useSettingsStore((s) => s.settings.activityFilter)
  const keepFor = useSettingsStore((s) => s.settings.activityKeepFor)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const links = useLinkedProfiles().data
  const openFriend = (entry: ActivityEntry): void => {
    useProfileSelection.getState().select(profileTargetFor(entry, links, platformFilter))
    useUiStore.getState().setActiveTab('friends')
  }
  const { selectedPlatform, isAuthStatusPending, isNotConnected, openAccounts } =
    useNotConnectedGate(platformFilter)

  const vrcData = vrcFriends.data
  const cvrData = cvrFriends.data
  const friendsByKey = useMemo(() => {
    const byKey = new Map<string, Friend>()
    for (const friend of [...(vrcData ?? []), ...(cvrData ?? [])]) {
      byKey.set(friendKey(friend.platform, friend.platformUserId), friend)
    }
    return byKey
  }, [vrcData, cvrData])

  const live = activity.data
  const platforms = useMemo<Platform[]>(
    () => (platformFilter === 'all' ? ['vrchat', 'chilloutvr'] : [platformFilter]),
    [platformFilter]
  )

  // Saved activity belongs to an account, and main learns the account only
  // when the sign-in check answers, a few seconds after launch. Until the
  // list has been read after that, an empty list means "not read yet", never
  // "nothing saved": the page says it is loading instead of "No activity yet".
  const vrcAuth = useAuthStatus('vrchat')
  const cvrAuth = useAuthStatus('chilloutvr')
  const accountsPending = platforms.some((platform) => {
    const auth = platform === 'vrchat' ? vrcAuth : cvrAuth
    return auth.data === undefined && auth.isPending
  })
  // The list outlives this page in the cache, and a change that comes while the
  // page is closed only marks it stale. It may hold rows a restore or a shorter
  // Kept choice deleted, so nothing is carried or paged from it until it has
  // been read again.
  const [readSinceOpen, setReadSinceOpen] = useState(!activity.isStale)
  if (!readSinceOpen && !activity.isStale) setReadSinceOpen(true)
  const readList = readSinceOpen ? live : undefined
  const [readSinceAccounts, setReadSinceAccounts] = useState(!accountsPending)
  if (accountsPending && readSinceAccounts) setReadSinceAccounts(false)
  useEffect(() => {
    if (accountsPending || readSinceAccounts) return
    let current = true
    void client.refetchQueries({ queryKey: activityKey }).finally(() => {
      if (current) setReadSinceAccounts(true)
    })
    return () => {
      current = false
    }
  }, [accountsPending, readSinceAccounts, client])
  const listNotReadYet = accountsPending || !readSinceAccounts

  // Older saved pages start over after a Clear or a restore, when an account
  // changes, and when main applied another Kept choice, which may have deleted
  // some of them. They also start over when the scope changes; a platform
  // takes part only while the list holds its full allowance (see
  // `olderThanList`).
  const [restarts, setRestarts] = useState(0)
  const startOver = (): void => setRestarts((count) => count + 1)
  useEffect(() => window.vrx?.onIdentityBoundary?.(() => setRestarts((count) => count + 1)), [])
  // Main keeps only the newest per platform, so once older pages are shown,
  // an entry that leaves the list for a newer one would otherwise vanish from
  // the middle of the page. A Clear, restore or account change replaces the
  // page. A Kept choice leaves it in place, so that reset reseeds it: the
  // activity query does not read again here, and the next arrival must not
  // drop a row that was never carried.
  const keptFor = useAppliedKeepFor()
  const carried = useCarriedRows(readList, activityEntryId, {
    replaced: String(restarts),
    retained: keptFor
  })
  const olderStart = useMemo(
    () => olderThanList(readList ?? [], platforms, ACTIVITY_MAX_ENTRIES_PER_PLATFORM),
    [readList, platforms]
  )
  const knownIds = useMemo(() => new Set(carried.keys()), [carried])
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [datePreset, setDatePreset] = useState<ActivityDatePreset>('all')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const updateSearch = (value: string): void => {
    setSearch(value)
    if (value.trim() === '') setAppliedSearch('')
  }
  useEffect(() => {
    const trimmed = search.trim()
    if (trimmed === '') return
    const timeout = window.setTimeout(() => setAppliedSearch(trimmed), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [search])
  const bounds = activityDateBounds(datePreset, new Date(), customFrom, customTo)
  const listQuery = useMemo<ActivityListQuery | undefined>(() => {
    const text = appliedSearch.trim()
    if (text === '' && bounds.from === undefined && bounds.to === undefined) return undefined
    return {
      ...(text === '' ? {} : { text }),
      ...(bounds.from === undefined ? {} : { from: bounds.from }),
      ...(bounds.to === undefined ? {} : { to: bounds.to })
    }
  }, [appliedSearch, bounds.from, bounds.to])
  const filtering = listQuery !== undefined
  // Clear takes everything in the filters above, so it is off from the first
  // letter of a search, not only once the search is applied.
  const canClear = !filtering && search.trim() === ''
  const queryStart = useMemo(
    () => platforms.map((platform) => ({ platform, beforeId: null })),
    [platforms]
  )
  // Every page read so far may be wrong once main applies a Keep for choice,
  // and after a Clear or an account change. A change notice is not that: it
  // brings a new row, or a world name on a row that has an id. The live list
  // shows those by itself, and a search reads again what it shows.
  const historyStamp = `${keptFor}|${restarts}`
  const pager = useActivityPager({
    restartKey: filtering
      ? [
          'query',
          platformFilter,
          filter,
          listQuery.text ?? '',
          listQuery.from ?? '',
          listQuery.to ?? '',
          historyStamp
        ].join('|')
      : [
          'list',
          readList === undefined ? 'waiting' : 'ready',
          platformFilter,
          filter,
          keepFor === 'session' ? 'session' : 'saved',
          olderStart.map((cursor) => cursor.platform).join('+'),
          historyStamp
        ].join('|'),
    start: filtering ? queryStart : olderStart,
    filter,
    ...(filtering
      ? { query: listQuery, revealFirst: true, refreshKey: activity.dataUpdatedAt }
      : { known: knownIds })
  })

  const entries = useMemo(() => {
    // What a shorter Kept choice deleted leaves the page with it, also where
    // the rows are still held here (`carried`).
    const days = keptFor === 'session' ? null : ACTIVITY_KEEP_DAYS[keptFor]
    const since = days === null ? 0 : new Date().getTime() - days * DAY_MS
    return (
      filtering ? pager.entries : mergeActivity(pager.entries, carried.values(), live ?? [])
    ).filter(
      (entry) =>
        entry.at >= since &&
        (platformFilter === 'all' || entry.platform === platformFilter) &&
        matchesActivityFilter(entry.kind, filter)
    )
  }, [filtering, pager.entries, carried, live, platformFilter, filter, keptFor])
  const hasAnyInScope =
    (live ?? []).some((entry) => platformFilter === 'all' || entry.platform === platformFilter) ||
    pager.canShowOlder
  // The instance log is its own list under the same header. Which list is
  // open is not saved: the page opens on the Activity list.
  const [showInstances, setShowInstances] = useState(false)
  const instanceVisits = useInstanceVisits(platforms, showInstances, listQuery)
  const shownCount = showInstances ? instanceVisits.visits.length : entries.length
  const [keepOpen, setKeepOpen] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const clearShown = (): void => {
    if (showInstances) {
      clearInstanceLog(client, platforms)
        .then(() => instanceVisits.startOver())
        .catch(() => undefined)
      return
    }
    // Drop what this page holds first, so nothing cleared is carried on.
    startOver()
    // Clear takes only what is on screen, like the Inbox's Hide all: the
    // filtered platforms and the shown kind, saved entries included. A failed
    // clear keeps the list as it is; the next push refreshes it.
    clearActivity(client, { platforms, filter }).catch(() => undefined)
  }

  const language = i18n.language
  const formats = useMemo(() => activityTimeFormats(language), [language])
  const now = new Date()

  if (isAuthStatusPending) {
    return <p className="text-sm text-[var(--text-dim)]">{t('activity.loading')}</p>
  }
  if (isNotConnected) {
    return (
      <div className="glass glass-layer flex flex-col items-center justify-center gap-[var(--space-3)] p-[var(--space-10)] text-center min-h-[180px]">
        <p className="text-sm font-semibold text-[var(--text-dim)]">
          {selectedPlatform === null ? null : t(NOT_CONNECTED_KEY.activity[selectedPlatform])}
        </p>
        <button
          type="button"
          onClick={openAccounts}
          className="rounded-control px-[var(--space-3)] py-[var(--space-2)] text-sm text-[var(--text)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] motion-safe:transition-colors"
        >
          {t('activity.notConnected.openAccounts')}
        </button>
      </div>
    )
  }

  const noMatches = (
    <div className="glass glass-layer flex flex-col items-center justify-center text-center p-[var(--space-10)] min-h-[180px]">
      <p className="text-sm font-semibold text-[var(--text-dim)]">{t('activity.noMatches')}</p>
      <p className="mt-[var(--space-1)] max-w-[52ch] text-balance text-xs text-[var(--text-dim)]">
        {t('activity.noMatchesHint')}
      </p>
    </div>
  )
  const activityList = (
    <ol className="flex flex-col gap-[6px]">
      {entries.map((entry) => {
        const at = new Date(entry.at)
        const time = formatActivityTime(at, now, formats)
        return (
          <li key={entry.id} className={`platform-row platform-row--${entry.platform}`}>
            <ActivityRow
              entry={entry}
              friend={friendsByKey.get(friendKey(entry.platform, entry.platformUserId))}
              time={time}
              dateTime={at.toISOString()}
              onOpen={openFriend}
            />
          </li>
        )
      })}
    </ol>
  )

  let content: React.JSX.Element
  if (showInstances) {
    if (!instanceVisits.ready) {
      content = instanceVisits.failed ? (
        <div className="flex items-center gap-[var(--space-3)]">
          <p className="text-sm text-[var(--error)]">{t('instances.error')}</p>
          <button
            type="button"
            onClick={instanceVisits.retry}
            className="rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
          >
            {t('activity.retry')}
          </button>
        </div>
      ) : (
        <p className="text-sm text-[var(--text-dim)]">{t('activity.loading')}</p>
      )
    } else if (instanceVisits.visits.length === 0) {
      content = filtering ? (
        noMatches
      ) : (
        <div className="glass glass-layer flex flex-col items-center justify-center text-center p-[var(--space-10)] min-h-[180px]">
          <p className="text-sm font-semibold text-[var(--text-dim)]">
            {t('instances.emptyHeading')}
          </p>
          <p className="mt-[var(--space-1)] max-w-[52ch] text-balance text-xs text-[var(--text-dim)]">
            {t(keepFor === 'session' ? 'instances.sessionHint' : 'instances.emptyHint')}
          </p>
        </div>
      )
    } else {
      content = <InstanceVisitList visits={instanceVisits.visits} now={now} formats={formats} />
    }
  } else if (filtering) {
    if (listNotReadYet || !pager.ready) {
      content = <p className="text-sm text-[var(--text-dim)]">{t('activity.loading')}</p>
    } else if (pager.status === 'failed' && entries.length === 0) {
      content = (
        <div className="flex items-center gap-[var(--space-3)]">
          <p className="text-sm text-[var(--error)]">{t('activity.error')}</p>
          <button
            type="button"
            onClick={pager.retry}
            className="rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
          >
            {t('activity.retry')}
          </button>
        </div>
      )
    } else if (entries.length === 0 && !pager.canShowOlder) {
      content = noMatches
    } else {
      content = activityList
    }
  } else if (activity.data === undefined) {
    content = activity.isError ? (
      <div className="flex items-center gap-[var(--space-3)]">
        <p className="text-sm text-[var(--error)]">{t('activity.error')}</p>
        <button
          type="button"
          onClick={() => void activity.refetch()}
          className="rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
        >
          {t('activity.retry')}
        </button>
      </div>
    ) : (
      <p className="text-sm text-[var(--text-dim)]">{t('activity.loading')}</p>
    )
  } else if (entries.length === 0 && !pager.canShowOlder && listNotReadYet) {
    content = <p className="text-sm text-[var(--text-dim)]">{t('activity.loading')}</p>
  } else if (entries.length === 0 && !pager.canShowOlder) {
    content = (
      <div className="glass glass-layer flex flex-col items-center justify-center text-center p-[var(--space-10)] min-h-[180px]">
        {hasAnyInScope ? (
          <p className="text-sm font-semibold text-[var(--text-dim)]">
            {t('activity.filteredEmpty')}
          </p>
        ) : (
          <>
            <p className="text-sm font-semibold text-[var(--text-dim)]">
              {t('activity.emptyHeading')}
            </p>
            <p className="mt-[var(--space-1)] max-w-[52ch] text-balance text-xs text-[var(--text-dim)]">
              {t('activity.emptyHint')}
            </p>
          </>
        )}
      </div>
    )
  } else {
    content = activityList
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
              aria-disabled={shownCount === 0 || !canClear}
              aria-label={
                canClear
                  ? t(showInstances ? 'instances.clearAria' : 'activity.clearAria')
                  : t('activity.clearFiltered')
              }
              onClick={() => {
                if (shownCount === 0 || !canClear) return
                // Saved activity is deleted for good, so ask first. With nothing
                // saved, Clear acts at once as it always did.
                if (keepFor === 'session' && !showInstances) clearShown()
                else setClearOpen(true)
              }}
              className="rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent motion-safe:transition-colors"
            >
              {t('activity.clear')}
            </button>
          </div>
        </div>
        <div role="search" className="relative">
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            maxLength={ACTIVITY_SEARCH_MAX_LENGTH}
            onChange={(event) => updateSearch(event.target.value)}
            aria-label={t('activity.search.aria')}
            placeholder={t('activity.search.placeholder')}
            className="glass-layer w-full rounded-control border border-[var(--border)] py-[var(--space-2)] pr-[var(--space-10)] pl-[var(--space-3)] text-sm text-[var(--text)] placeholder:text-[var(--text-faint)] hover:bg-[color-mix(in_srgb,var(--glass-layer),var(--text)_8%)] focus:outline-none focus:ring-1 focus:ring-[var(--text-dim)] motion-safe:transition-colors"
          />
          {search.length > 0 && (
            <button
              type="button"
              onClick={() => {
                updateSearch('')
                searchInputRef.current?.focus()
              }}
              aria-label={t('activity.search.clear')}
              className="absolute top-1/2 right-[var(--space-2)] grid h-[24px] w-[24px] -translate-y-1/2 place-items-center rounded-control text-base leading-none text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </div>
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
      {content}
      {showInstances && (instanceVisits.canShowOlder || instanceVisits.olderFailed) && (
        <div className="mt-[var(--space-3)] flex items-center justify-center gap-[var(--space-3)]">
          {instanceVisits.olderFailed && (
            <p className="text-xs text-[var(--text-dim)]">{t('activity.olderFailed')}</p>
          )}
          <button
            type="button"
            onClick={instanceVisits.olderFailed ? instanceVisits.retry : instanceVisits.showOlder}
            className="rounded-control bg-[var(--control-fill)] px-[var(--space-4)] py-[var(--space-2)] text-xs font-medium text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] motion-safe:transition-colors"
          >
            {t(instanceVisits.olderFailed ? 'activity.retry' : 'activity.showOlder')}
          </button>
        </div>
      )}
      {!showInstances &&
        (filtering ? pager.ready && entries.length > 0 : live !== undefined) &&
        (pager.canShowOlder || pager.status === 'failed') && (
          <div className="mt-[var(--space-3)] flex items-center justify-center gap-[var(--space-3)]">
            {pager.status === 'failed' ? (
              <>
                <p className="text-xs text-[var(--text-dim)]">{t('activity.olderFailed')}</p>
                <button
                  type="button"
                  onClick={pager.retry}
                  className="rounded-control bg-[var(--control-fill)] px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] motion-safe:transition-colors"
                >
                  {t('activity.retry')}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={pager.showOlder}
                className="rounded-control bg-[var(--control-fill)] px-[var(--space-4)] py-[var(--space-2)] text-xs font-medium text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] motion-safe:transition-colors"
              >
                {t('activity.showOlder')}
              </button>
            )}
          </div>
        )}
      {keepOpen && (
        <ActivityKeepDialog
          value={keepFor}
          onChange={(value) => updateSettings({ activityKeepFor: value })}
          onRestored={() => {
            // Everything saved was replaced: drop the rows and older pages
            // this page still holds from before. The list is emptied, not only
            // read again: older pages continue below the list, and the list
            // from before the restore ends in the wrong place.
            startOver()
            void client.resetQueries({ queryKey: activityKey })
            instanceVisits.startOver()
          }}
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
