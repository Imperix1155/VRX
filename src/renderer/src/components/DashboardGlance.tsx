/**
 * The Dashboard's two small sections (owner, 2026-10-27): "Wearing now" (the
 * avatar worn on each signed-in platform) and "Latest invites" (the newest
 * invite or invite request from each platform). Both use one row shape for
 * VRChat and ChilloutVR with the platform as a word. `useGlance` says what
 * each has to show; the Dashboard order places them.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AvatarItem, AvatarLibraryFailure } from '@shared/avatarLibrary'
import type { InboxItem } from '@shared/inbox'
import type { Friend, Platform } from '@shared/types'
import { asTranslate } from '../i18n/translate'
import { cellGridColumn } from '@shared/dashboardLayout'
import type { GlanceSection } from '../utils/dashboardAggregations'
import type { WornAvatarState } from '../queries/currentAvatar'
import { useFriends } from '../queries/friends'
import { useAvatar } from '../hooks/useAvatar'
import type { Glance } from '../hooks/useGlance'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import GoToAccountsButton from './GoToAccountsButton'
import { inboxActionText, relativeInboxTime } from '../utils/inbox'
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
  'shrink-0 whitespace-nowrap rounded-control bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]'

function platformName(platform: Platform, t: (key: string) => string): string {
  return t(platform === 'vrchat' ? 'dashboard.platformVrc' : 'dashboard.platformCvr')
}

/** One section as its own cell on the dashboard's column grid. */
export default function DashboardGlance({
  section,
  glance,
  span = 6,
  narrow = false
}: {
  section: GlanceSection
  glance: Glance
  /** Columns this section occupies after packing. */
  span?: number
  /** The pane is too narrow for columns, so the section is full width. */
  narrow?: boolean
}): React.JSX.Element | null {
  if (section === 'wearing-now') {
    return glance.wearing === null ? null : (
      <WornAvatars rows={glance.wearing} span={span} narrow={narrow} />
    )
  }
  return glance.invites === null ? null : (
    <LatestInvites {...glance.invites} span={span} narrow={narrow} />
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
    <div className="dashboard-section-header">
      <h2 id={id} className="dashboard-section-heading text-[var(--text-dim)]">
        {label}
      </h2>
      {action}
    </div>
  )
}

// ─── Wearing now ──────────────────────────────────────────────────────────────

function WornAvatars({
  rows,
  span,
  narrow
}: {
  rows: { platform: Platform; state: WornAvatarState }[]
  span: number
  narrow: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const headingId = useId()
  const openAvatars = (): void => useUiStore.getState().setActiveTab('avatars')
  return (
    <section
      aria-labelledby={headingId}
      className="dashboard-section"
      data-section="wearing-now"
      data-span={span}
      style={{ gridColumn: cellGridColumn(span, narrow) }}
    >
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
      <div className="glance-rows">
        <ul>
          {rows.map(({ platform, state }) => (
            <li key={platform} className={`platform-row platform-row--${platform}`}>
              <WornRow platform={platform} state={state} onOpen={openAvatars} />
            </li>
          ))}
        </ul>
      </div>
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
  span,
  narrow
}: {
  latest: readonly InboxItem[]
  total: number
  span: number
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

  return (
    <section
      aria-labelledby={headingId}
      className="dashboard-section"
      data-section="invites"
      data-span={span}
      style={{ gridColumn: cellGridColumn(span, narrow) }}
    >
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
      <div className="glance-rows">
        <ul>
          {hasRows ? (
            latest.map((item) => {
              const friend = friendsById[item.platform].get(item.senderId)
              const name = friend?.displayName ?? item.senderName ?? t('inbox.someone')
              const action = inboxActionText(item, translate)
              const age =
                relativeInboxTime(item.receivedAt, now, i18n.language) ?? t('inbox.justNow')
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
            <li className={`platform-row platform-row--none ${ROW}`}>
              <p className="text-sm text-[var(--text-dim)]">{t('dashboard.glance.noInvites')}</p>
            </li>
          )}
        </ul>
      </div>
    </section>
  )
}
