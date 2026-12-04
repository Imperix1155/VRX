/**
 * The Dashboard's condensed glance row (owner, 2026-10-27), placed by the
 * Dashboard order (`dashboardSections`); next to each other they share a row:
 * "Wearing now" (the avatar worn on each signed-in platform) and "Latest
 * invites" (the newest invite or invite request from each platform). Both
 * follow the platform filter, use one row shape for VRChat and ChilloutVR with
 * the platform as a word, and can be hidden in Settings → Dashboard.
 *
 * With "Hide empty sections" (`dashboardHideEmpty`, on by default) a section
 * with nothing to show steps aside and the other one takes the whole row; a
 * lone section lays its two platform rows side by side.
 *
 * Nothing here polls. The worn avatar comes from `useWornAvatar` (the Avatars
 * page's data when fresh, else one request per platform); invites come from
 * the socket-fed inbox that is already in memory.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AvatarItem, AvatarLibraryFailure } from '@shared/avatarLibrary'
import type { InboxItem } from '@shared/inbox'
import type { Friend, Platform } from '@shared/types'
import { asTranslate } from '../i18n/translate'
import {
  cellGridColumn,
  DASHBOARD_TRACKS,
  innerTracks,
  itemGridStyle
} from '@shared/dashboardLayout'
import type { GlanceSection } from '../utils/dashboardAggregations'
import { useWornAvatar, type WornAvatarState } from '../queries/currentAvatar'
import { useAvatarAccount } from '../queries/avatarLibrary'
import { useInbox } from '../queries/inbox'
import { useFriends } from '../queries/friends'
import { useAvatar } from '../hooks/useAvatar'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import GoToAccountsButton from './GoToAccountsButton'
import { inboxActionText, latestInvitePerPlatform, relativeInboxTime } from '../utils/inbox'
import { InboxAvatar } from './InboxView'
import PlatformPill from './PlatformPill'

/** Ages refresh once a minute while the section shows; no data is read. */
const AGE_TICK_MS = 60_000

const ERROR_KEYS: Record<AvatarLibraryFailure, string> = {
  unavailable: 'avatars.error.unavailable',
  'rate-limited': 'avatars.error.rate-limited',
  'not-authenticated': 'avatars.error.not-authenticated'
}
/** Quoted literals keep the locale parity scan aware of these key families. */
const NO_CURRENT_KEYS: Record<Platform, string> = {
  vrchat: 'avatars.noCurrent.vrchat',
  chilloutvr: 'avatars.noCurrent.chilloutvr'
}

/** One row height for both sections and every state, so the two lists line up. */
const ROW =
  'flex min-h-[76px] w-full min-w-0 items-center gap-[var(--space-3)] px-[var(--space-4)] py-[var(--space-3)]'
const ROW_BUTTON = `${ROW} text-left hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--text-dim)] motion-safe:transition-colors`
const HEADER_BUTTON =
  'canvas-control rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]'

function platformName(platform: Platform, t: (key: string) => string): string {
  return t(platform === 'vrchat' ? 'dashboard.platformVrc' : 'dashboard.platformCvr')
}

/** The two small sections; next to each other in the Dashboard order they share a row. */
const BOTH: readonly GlanceSection[] = ['wearing-now', 'invites']

export default function DashboardGlance({
  platforms,
  sections = BOTH,
  tracks = DASHBOARD_TRACKS,
  narrow = false
}: {
  /** The platforms in the global filter's scope. */
  platforms: readonly Platform[]
  /** Which small sections this row holds, in Dashboard order. */
  sections?: readonly GlanceSection[]
  /** Tracks this section occupies on the dashboard grid. */
  tracks?: number
  /** The pane is too narrow for columns, so the rows stack. */
  narrow?: boolean
}): React.JSX.Element | null {
  const showWorn =
    useSettingsStore((s) => s.settings.dashboardWearingNow) && sections.includes('wearing-now')
  const showInvites =
    useSettingsStore((s) => s.settings.dashboardInvites) && sections.includes('invites')
  const hideEmpty = useSettingsStore((s) => s.settings.dashboardHideEmpty)
  const inbox = useInbox()
  const invites = useMemo(
    () => latestInvitePerPlatform(inbox.data?.items ?? [], platforms),
    [inbox.data, platforms]
  )
  const vrcAccount = useAvatarAccount('vrchat')
  const cvrAccount = useAvatarAccount('chilloutvr')
  const signedIn = platforms.filter(
    (platform) => (platform === 'vrchat' ? vrcAccount : cvrAccount) !== null
  )
  const wornShown = showWorn && signedIn.length > 0
  const vrcWorn = useWornAvatar('vrchat', wornShown && signedIn.includes('vrchat'))
  const cvrWorn = useWornAvatar('chilloutvr', wornShown && signedIn.includes('chilloutvr'))

  // With "Hide empty sections" on, a platform that reported no worn avatar
  // and a section with nothing in it step aside; loading and failures stay.
  const wornRows = signedIn
    .map((platform) => ({ platform, state: platform === 'vrchat' ? vrcWorn : cvrWorn }))
    .filter(
      ({ state }) => !(hideEmpty && state.result?.ok === true && state.result.current === null)
    )
  const wornVisible = wornShown && wornRows.length > 0
  const invitesVisible = showInvites && !(hideEmpty && invites.latest.length === 0)

  if (!wornVisible && !invitesVisible) return null
  // One cell per section, so each one sits on the dashboard's column grid.
  // A fragment keeps those cells as the grid's own items.
  return (
    <>
      {sections.map((section) =>
        section === 'wearing-now' ? (
          wornVisible ? (
            <WornAvatars key={section} rows={wornRows} tracks={tracks} narrow={narrow} />
          ) : null
        ) : invitesVisible ? (
          <LatestInvites
            key={section}
            latest={invites.latest}
            total={invites.total}
            tracks={tracks}
            narrow={narrow}
          />
        ) : null
      )}
    </>
  )
}

function GlanceHeading({
  id,
  label,
  action
}: {
  id: string
  label: string
  action: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-[2px] flex min-h-[28px] items-center justify-between gap-[var(--space-3)]">
      <h2
        id={id}
        className="canvas-text truncate font-[family-name:var(--font-mono)] text-[18px] font-normal tracking-[2px] uppercase text-[var(--text-dim)]"
      >
        {label}
      </h2>
      {action}
    </div>
  )
}

// ─── Wearing now ──────────────────────────────────────────────────────────────

function WornAvatars({
  rows,
  tracks,
  narrow
}: {
  rows: { platform: Platform; state: WornAvatarState }[]
  tracks: number
  narrow: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const headingId = useId()
  const openAvatars = (): void => useUiStore.getState().setActiveTab('avatars')
  const itemTracks = innerTracks(tracks, narrow)
  return (
    <section
      aria-labelledby={headingId}
      className="dashboard-cell"
      data-section="wearing-now"
      data-tracks={tracks}
      style={{ gridColumn: cellGridColumn(tracks, narrow) }}
    >
      <div style={{ gridColumn: '1 / -1' }}>
        <GlanceHeading
          id={headingId}
          label={t('avatars.wearingNow')}
          action={
            <button
              type="button"
              onClick={openAvatars}
              aria-label={t('dashboard.glance.openAvatarsAria')}
              className={HEADER_BUTTON}
            >
              {t('shell.nav.avatars')}
            </button>
          }
        />
      </div>
      <ul style={{ display: 'contents' }}>
        {rows.map(({ platform, state }, index) => (
          <li
            key={platform}
            className={`platform-row platform-row--${platform}`}
            style={itemGridStyle(rows.length, index, itemTracks, 2)}
          >
            <WornRow platform={platform} state={state} onOpen={openAvatars} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function WornRow({
  platform,
  state,
  onOpen
}: {
  platform: Platform
  state: WornAvatarState
  onOpen: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const name = platformName(platform, t)
  const result = state.result
  if (result?.ok === true && result.current !== null) {
    return <WornAvatarButton avatar={result.current} onOpen={onOpen} />
  }

  let text: string
  let tone = 'text-[var(--text-dim)]'
  let action: 'retry' | 'accounts' | null = null
  if (result === undefined && !state.isError) {
    text = t('avatars.loadingPlatform', { platform: name })
  } else if (result?.ok === true) {
    text = t(NO_CURRENT_KEYS[platform])
  } else {
    const reason = result?.ok === false ? result.reason : 'unavailable'
    text = t(ERROR_KEYS[reason], { platform: name })
    tone = 'text-[var(--error)]'
    // "Sign in again" happens in Accounts; another try would only fail the same way.
    action = reason === 'not-authenticated' ? 'accounts' : 'retry'
  }
  return (
    <div className={ROW} role={action !== null ? 'alert' : 'status'}>
      <WornPicture url={null} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-[var(--space-1)]">
        <p className={`text-sm ${tone}`}>{text}</p>
        <PlatformPill platform={platform} />
      </div>
      {action === 'accounts' ? (
        <GoToAccountsButton className="shrink-0" label={t('avatars.notConnected.openAccounts')} />
      ) : action === 'retry' ? (
        <button
          type="button"
          onClick={state.refetch}
          className="shrink-0 rounded-control px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--surface-hover)] motion-safe:transition-colors"
        >
          {t('avatars.retry')}
        </button>
      ) : null}
    </div>
  )
}

function WornAvatarButton({
  avatar,
  onOpen
}: {
  avatar: AvatarItem
  onOpen: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('dashboard.glance.wornAria', {
        name: avatar.name,
        platform: platformName(avatar.platform, t)
      })}
      className={ROW_BUTTON}
    >
      <WornPicture url={avatar.imageUrl} />
      <span className="flex min-w-0 flex-1 flex-col items-start gap-[var(--space-1)]">
        <span
          className="block max-w-full truncate text-sm font-semibold text-[var(--text)]"
          title={avatar.name}
        >
          {avatar.name}
        </span>
        <PlatformPill platform={avatar.platform} />
      </span>
    </button>
  )
}

/** The avatar picture at 4:3, like the Avatars page cards; a neutral box without one. */
function WornPicture({ url }: { url: string | null }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  // The same copy the Avatars page shows, so the worn avatar costs one request.
  const image = useAvatar(url, ref, 'picture')
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="block h-[45px] w-[60px] shrink-0 overflow-hidden rounded-[8px] bg-[var(--surface-hover)]"
    >
      {image && image !== failed ? (
        <img
          src={image}
          alt=""
          onError={() => setFailed(image)}
          className="h-full w-full object-cover"
        />
      ) : null}
    </span>
  )
}

// ─── Latest invites ───────────────────────────────────────────────────────────

function LatestInvites({
  latest,
  total,
  tracks,
  narrow
}: {
  latest: readonly InboxItem[]
  total: number
  tracks: number
  narrow: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const translate = asTranslate(t)
  const headingId = useId()
  const vrcFriends = useFriends('vrchat')
  const cvrFriends = useFriends('chilloutvr')
  const showInboxPage = useSettingsStore((s) => s.settings.showInboxPage)
  const [now, setNow] = useState(() => Date.now())
  const friendsById = useMemo(
    (): Record<Platform, Map<string, Friend>> => ({
      vrchat: new Map((vrcFriends.data ?? []).map((f) => [f.platformUserId, f])),
      chilloutvr: new Map((cvrFriends.data ?? []).map((f) => [f.platformUserId, f]))
    }),
    [vrcFriends.data, cvrFriends.data]
  )

  const hasRows = latest.length > 0
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), AGE_TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const openInbox = (): void => useUiStore.getState().setActiveTab('inbox')

  const itemTracks = innerTracks(tracks, narrow)
  const rowCount = hasRows ? latest.length : 1
  return (
    <section
      aria-labelledby={headingId}
      className="dashboard-cell"
      data-section="invites"
      data-tracks={tracks}
      style={{ gridColumn: cellGridColumn(tracks, narrow) }}
    >
      <div style={{ gridColumn: '1 / -1' }}>
        <GlanceHeading
          id={headingId}
          label={t('dashboard.glance.invites')}
          action={
            showInboxPage && total > 0 ? (
              <button
                type="button"
                onClick={openInbox}
                aria-label={t('dashboard.glance.seeAllInvitesAria', { count: total })}
                className={HEADER_BUTTON}
              >
                {t('dashboard.seeAll', { count: total })}
              </button>
            ) : null
          }
        />
      </div>
      <ul style={{ display: 'contents' }}>
        {hasRows ? (
          latest.map((item, index) => {
            const friend = friendsById[item.platform].get(item.senderId)
            const name = friend?.displayName ?? item.senderName ?? t('inbox.someone')
            const action = inboxActionText(item, translate)
            const age = relativeInboxTime(item.receivedAt, now, i18n.language) ?? t('inbox.justNow')
            const body = (
              <>
                <InboxAvatar name={name} friend={friend} />
                <span className="flex min-w-0 flex-1 flex-col gap-[var(--space-0-5)]">
                  <span className="flex min-w-0 items-center gap-[var(--space-2)]">
                    <span
                      className="truncate text-sm font-semibold text-[var(--text)]"
                      title={name}
                    >
                      {name}
                    </span>
                    <PlatformPill platform={item.platform} className="shrink-0" />
                  </span>
                  {/* The words give way first, so a narrow window still shows when. */}
                  <span className="flex min-w-0 text-xs text-[var(--text-dim)]">
                    <span className="truncate" title={action}>
                      {action}
                    </span>
                    <span aria-hidden="true" className="shrink-0 whitespace-pre">
                      {' · '}
                    </span>
                    <time
                      className="shrink-0 whitespace-nowrap"
                      dateTime={new Date(item.receivedAt).toISOString()}
                    >
                      {age}
                    </time>
                  </span>
                </span>
              </>
            )
            return (
              <li
                key={`${item.platform}:${item.id}`}
                className={`platform-row platform-row--${item.platform}`}
                style={itemGridStyle(rowCount, index, itemTracks, 2)}
              >
                {showInboxPage ? (
                  <button
                    type="button"
                    onClick={openInbox}
                    aria-label={t('dashboard.glance.inviteAria', {
                      name,
                      action,
                      platform: platformName(item.platform, t),
                      age
                    })}
                    className={ROW_BUTTON}
                  >
                    {body}
                  </button>
                ) : (
                  <div className={ROW}>{body}</div>
                )}
              </li>
            )
          })
        ) : (
          <li
            className={`platform-row platform-row--none ${ROW}`}
            style={itemGridStyle(1, 0, itemTracks, 2)}
          >
            <p className="text-sm text-[var(--text-dim)]">{t('dashboard.glance.noInvites')}</p>
          </li>
        )}
      </ul>
    </section>
  )
}
