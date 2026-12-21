/**
 * Avatars page (owner, 2026-10-27). The avatars the user uploaded, the one
 * they wear now, and a details sheet with a Wear button.
 *
 * One unified page, like Friends: with ALL selected, VRChat and ChilloutVR
 * share the same "Wearing now" row (side by side, equal size) and one uploads
 * grid sorted by name, so neither platform leads. Per-platform states (not
 * connected, loading, failed) use the same one-line notice; under ALL, like
 * every other page, a platform the user isn't signed in to adds none. Data
 * loads when the page opens and when the user presses Refresh, never on a
 * timer.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UseQueryResult } from '@tanstack/react-query'
import type { AvatarItem, AvatarLibraryFailure, AvatarLibraryResult } from '@shared/avatarLibrary'
import type { AuthStatus, Platform } from '@shared/types'
import { useAuthStatus } from '../queries/auth'
import { useAvatarLibrary } from '../queries/avatarLibrary'
import { useFriendsStore } from '../stores/friends'
import { isNotConnectedAuth } from '../hooks/useNotConnectedGate'
import GoToAccountsButton from './GoToAccountsButton'
import { sourcesSettled, type Kept } from '../utils/community'
import AvatarCard from './AvatarCard'
import AvatarSheet from './AvatarSheet'

const PLATFORMS: readonly Platform[] = ['vrchat', 'chilloutvr']

/** Quoted literals keep the locale parity scan aware of these key families. */
const NOT_CONNECTED_KEYS: Record<Platform, string> = {
  vrchat: 'avatars.notConnected.vrchat',
  chilloutvr: 'avatars.notConnected.chilloutvr'
}
const NO_CURRENT_KEYS: Record<Platform, string> = {
  vrchat: 'avatars.noCurrent.vrchat',
  chilloutvr: 'avatars.noCurrent.chilloutvr'
}
const ERROR_KEYS: Record<AvatarLibraryFailure, string> = {
  unavailable: 'avatars.error.unavailable',
  'rate-limited': 'avatars.error.rate-limited',
  'not-authenticated': 'avatars.error.not-authenticated'
}

const UPLOAD_GRID: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))',
  gap: 'var(--space-3)'
}
/** Two equal columns: one worn avatar per platform, side by side. */
const WORN_GRID: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: 'var(--space-3)'
}

/**
 * Cards drawn in the first frame, then per follow-up step. A big library
 * (hundreds of uploads) drawn in one go froze the window for most of a second
 * on a slower PC each time the page opened; drawing it in steps shows the
 * first screenful at once and keeps clicks and scrolling responsive while the
 * rest fills in below.
 */
export const UPLOADS_FIRST_STEP = 48
const UPLOADS_STEP = 48

/** How many of `total` cards to draw now; grows by a step after each paint. */
function useProgressiveCount(total: number): number {
  const [count, setCount] = useState(UPLOADS_FIRST_STEP)
  useEffect(() => {
    if (count >= total) return
    const timer = setTimeout(() => setCount((drawn) => drawn + UPLOADS_STEP), 0)
    return () => clearTimeout(timer)
  }, [count, total])
  return Math.min(count, total)
}

/**
 * `stale` still shows the library that loaded last; a later read failed.
 * `idle`: nothing is being read, because the sign-in check couldn't say who is
 * signed in; it shows no line, like the community pages.
 */
type SourceState =
  | { kind: 'auth-pending' | 'not-connected' | 'loading' }
  | { kind: 'idle' }
  | { kind: 'failed'; reason: AvatarLibraryFailure }
  | { kind: 'ready'; result: ReadyLibrary }
  | { kind: 'stale'; result: ReadyLibrary; rateLimited: boolean }

/** The states that show a line above the avatars. */
type NoticeState = Exclude<SourceState, { kind: 'ready' } | { kind: 'idle' }>

type LibraryQuery = UseQueryResult<Kept<AvatarLibraryResult>, Error>

function sourceState(auth: UseQueryResult<AuthStatus, Error>, library: LibraryQuery): SourceState {
  if (auth.data === undefined && auth.isPending) return { kind: 'auth-pending' }
  if (isNotConnectedAuth(auth)) return { kind: 'not-connected' }
  const result = library.data
  // A failure being asked again (Try again) reads as loading until the
  // platform answers, as on the community pages.
  if (result?.ok !== true && library.fetchStatus === 'fetching') return { kind: 'loading' }
  if (result === undefined) {
    return library.isError ? { kind: 'failed', reason: 'unavailable' } : { kind: 'idle' }
  }
  if (!result.ok) return { kind: 'failed', reason: result.reason }
  if (result.refreshFailed !== true) return { kind: 'ready', result }
  return { kind: 'stale', result, rateLimited: result.refreshRateLimited === true }
}

export default function AvatarsView(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const platformFilter = useFriendsStore((s) => s.platformFilter)
  const shown = PLATFORMS.filter(
    (platform) => platformFilter === 'all' || platformFilter === platform
  )
  const vrcAuth = useAuthStatus('vrchat')
  const cvrAuth = useAuthStatus('chilloutvr')
  const vrcLibrary = useAvatarLibrary('vrchat', shown.includes('vrchat'))
  const cvrLibrary = useAvatarLibrary('chilloutvr', shown.includes('chilloutvr'))
  const libraries: Record<Platform, LibraryQuery> = {
    vrchat: vrcLibrary,
    chilloutvr: cvrLibrary
  }
  const states: Record<Platform, SourceState> = {
    vrchat: sourceState(vrcAuth, vrcLibrary),
    chilloutvr: sourceState(cvrAuth, cvrLibrary)
  }
  const sources = shown.map((platform) => ({ platform, state: states[platform] }))
  // Under ALL, a platform the user isn't signed in to is a choice, not
  // missing data, so it adds no line; a single-platform filter says so.
  const noticed = sources.filter(
    (source): source is { platform: Platform; state: NoticeState } =>
      source.state.kind !== 'ready' &&
      source.state.kind !== 'idle' &&
      (platformFilter !== 'all' || source.state.kind !== 'not-connected')
  )
  const vrcReady = readyResult(shown, 'vrchat', states.vrchat)
  const cvrReady = readyResult(shown, 'chilloutvr', states.chilloutvr)
  // Query results keep their identity between renders, so the merged, sorted
  // grid is rebuilt only when a library actually changes, not on every
  // fetching flag or sheet open.
  const { ready, worn, wornIds, uploads, anyIncomplete } = useLibrarySummary(
    vrcReady,
    cvrReady,
    i18n.language
  )
  const drawnUploads = useProgressiveCount(uploads.length)
  // With no uploads to draw yet, the section (its count and "none" line)
  // waits for every shown platform, so one platform's empty library never
  // reads as none at all while the other is still loading.
  const showUploads = uploads.length > 0 || sourcesSettled(sources)

  const [selection, setSelection] = useState<AvatarItem | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const openSheet = useCallback((avatar: AvatarItem, opener: HTMLElement) => {
    openerRef.current = opener
    setSelection(avatar)
  }, [])
  const closeSheet = useCallback(() => {
    const opener = openerRef.current
    openerRef.current = null
    setSelection(null)
    // A card that left the page hands focus to the top of the page instead.
    if (opener?.isConnected) opener.focus()
    else topRef.current?.focus()
  }, [])

  const refreshable = shown.filter((platform) => libraries[platform].isEnabled !== false)
  const refreshing = refreshable.some((platform) => libraries[platform].isFetching)
  const selectedLibrary = selection ? libraries[selection.platform].data : undefined
  const wornAvatarId = selectedLibrary?.ok ? (selectedLibrary.current?.avatarId ?? null) : null

  return (
    <div>
      <div
        ref={topRef}
        tabIndex={-1}
        className="mb-[var(--space-4)] flex items-center justify-end focus:outline-none"
      >
        <button
          type="button"
          onClick={() => {
            if (refreshing) return
            for (const platform of refreshable) void libraries[platform].refetch()
          }}
          // A pressed Refresh stays focusable while it runs (aria-disabled), so
          // keyboard focus stays on it; with nothing to refresh it is off.
          aria-disabled={refreshing || undefined}
          disabled={refreshable.length === 0}
          className="canvas-control rounded-control px-[var(--space-3)] py-[var(--space-2)] text-sm text-[var(--text)] bg-[var(--control-fill)] hover:bg-[var(--control-fill-hover)] disabled:cursor-default disabled:opacity-60 aria-disabled:cursor-default aria-disabled:opacity-60 motion-safe:transition-colors"
        >
          {refreshing ? t('avatars.refreshing') : t('avatars.refresh')}
        </button>
      </div>

      {noticed.length > 0 ? (
        <div className="mb-[var(--space-4)] flex flex-col gap-[var(--space-2)]">
          {noticed.map(({ platform, state }) => (
            <SourceNotice
              key={platform}
              platform={platform}
              state={state}
              onRetry={() => void libraries[platform].refetch()}
            />
          ))}
        </div>
      ) : null}

      {ready.length > 0 ? (
        <div className="flex flex-col gap-[var(--space-6)]">
          <section aria-label={t('avatars.wearingNow')}>
            <SubHeading>{t('avatars.wearingNow')}</SubHeading>
            {worn.length > 0 ? (
              <div style={WORN_GRID}>
                {worn.map((avatar) => (
                  <AvatarCard
                    key={`${avatar.platform}:${avatar.avatarId}`}
                    avatar={avatar}
                    worn
                    onOpen={openSheet}
                    layout="bar"
                  />
                ))}
              </div>
            ) : null}
            {ready.map((result) =>
              result.current ? null : (
                <p
                  key={result.platform}
                  className="canvas-text mt-[var(--space-2)] text-sm text-[var(--text-dim)]"
                >
                  {t(NO_CURRENT_KEYS[result.platform])}
                </p>
              )
            )}
          </section>
          {showUploads ? (
            <section aria-label={t('avatars.yourUploads')}>
              <SubHeading>
                {t('avatars.yourUploads')}
                <span className="ml-[var(--space-2)] normal-case tracking-normal text-[var(--text-dim)]">
                  {t('avatars.uploadCount', { count: uploads.length })}
                </span>
              </SubHeading>
              {uploads.length === 0 ? (
                <p className="canvas-text text-sm text-[var(--text-dim)]">{t('avatars.empty')}</p>
              ) : (
                <div style={UPLOAD_GRID}>
                  {uploads.slice(0, drawnUploads).map((avatar) => (
                    <AvatarCard
                      key={`${avatar.platform}:${avatar.avatarId}`}
                      avatar={avatar}
                      worn={wornIds.has(`${avatar.platform}:${avatar.avatarId}`)}
                      onOpen={openSheet}
                    />
                  ))}
                </div>
              )}
              {anyIncomplete ? (
                <p className="canvas-text mt-[var(--space-2)] text-xs text-[var(--text-dim)]">
                  {t('avatars.partial')}
                </p>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      <AvatarSheet avatar={selection} wornAvatarId={wornAvatarId} onClose={closeSheet} />
    </div>
  )
}

type ReadyLibrary = Extract<AvatarLibraryResult, { ok: true }>

/** The library the grid shows for a platform, or null while it has none. */
function readyResult(
  shown: readonly Platform[],
  platform: Platform,
  state: SourceState
): ReadyLibrary | null {
  return shown.includes(platform) && (state.kind === 'ready' || state.kind === 'stale')
    ? state.result
    : null
}

function useLibrarySummary(
  vrchat: ReadyLibrary | null,
  chilloutvr: ReadyLibrary | null,
  language: string
): ReturnType<typeof summarizeLibraries> {
  return useMemo(
    () => summarizeLibraries([vrchat, chilloutvr], language),
    [vrchat, chilloutvr, language]
  )
}

function summarizeLibraries(
  results: ReadonlyArray<ReadyLibrary | null>,
  language: string
): {
  ready: ReadyLibrary[]
  worn: AvatarItem[]
  wornIds: Set<string>
  uploads: AvatarItem[]
  anyIncomplete: boolean
} {
  const ready = results.filter((result): result is ReadyLibrary => result !== null)
  const worn = ready.flatMap((result) => (result.current ? [result.current] : []))
  const wornIds = new Set(worn.map((avatar) => `${avatar.platform}:${avatar.avatarId}`))
  const collator = new Intl.Collator(language, { sensitivity: 'base', numeric: true })
  // Name order keeps the mixed grid neutral: no platform is listed first.
  const uploads = ready
    .flatMap((result) => result.avatars)
    .sort((a, b) => collator.compare(a.name, b.name) || a.platform.localeCompare(b.platform))
  const anyIncomplete = ready.some((result) => !result.complete)
  return { ready, worn, wornIds, uploads, anyIncomplete }
}

function SourceNotice({
  platform,
  state,
  onRetry
}: {
  platform: Platform
  state: NoticeState
  onRetry: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const noticeRef = useRef<HTMLDivElement>(null)
  const platformName = t(platform === 'vrchat' ? 'dashboard.platformVrc' : 'dashboard.platformCvr')

  let text: string
  let action: React.JSX.Element | null = null
  let tone = 'text-[var(--text-dim)]'
  const accountsButton = <GoToAccountsButton label={t('avatars.notConnected.openAccounts')} />
  if (state.kind === 'not-connected') {
    text = t(NOT_CONNECTED_KEYS[platform])
    action = accountsButton
  } else if (state.kind === 'failed') {
    text = t(ERROR_KEYS[state.reason], { platform: platformName })
    tone = 'text-[var(--error)]'
    // "Sign in again" is done in Accounts; another try would only fail the same way.
    action =
      state.reason === 'not-authenticated' ? (
        accountsButton
      ) : (
        <button
          type="button"
          onClick={() => {
            onRetry()
            // The line turns into the loading line and this button leaves it;
            // focus stays on the line, beside a Try again that comes back.
            noticeRef.current?.focus({ preventScroll: true })
          }}
          className="canvas-control rounded-control bg-[var(--control-fill)] px-[var(--space-2)] py-[var(--space-1)] text-xs text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] motion-safe:transition-colors"
        >
          {t('avatars.retry')}
        </button>
      )
  } else if (state.kind === 'stale') {
    // Dim: the library that loaded last still shows. Refresh tries again.
    text = t(state.rateLimited ? 'avatars.staleRateLimited' : 'avatars.stale', {
      platform: platformName
    })
  } else {
    text = t('avatars.loadingPlatform', { platform: platformName })
  }

  return (
    // Keyboard focus can rest on the line, so the line itself has no role that
    // changes under it; its words are what screen readers hear change.
    <div
      ref={noticeRef}
      data-source-notice={platform}
      tabIndex={-1}
      className="flex flex-wrap items-center gap-x-[var(--space-3)] gap-y-[var(--space-1)] outline-none"
    >
      {/* The notice text names the platform, so the dot is never the only cue. */}
      <span
        aria-hidden="true"
        className="inline-block h-[8px] w-[8px] shrink-0 rounded-full"
        style={{ background: platform === 'vrchat' ? 'var(--vrc)' : 'var(--cvr)' }}
      />
      <p
        role={state.kind === 'failed' ? 'alert' : 'status'}
        className={`canvas-text text-sm ${tone}`}
      >
        {text}
      </p>
      {action}
    </div>
  )
}

function SubHeading({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <h2 className="canvas-text mb-[var(--space-2)] text-[10.5px] font-semibold uppercase tracking-[1.4px] text-[var(--text-dim)]">
      {children}
    </h2>
  )
}
