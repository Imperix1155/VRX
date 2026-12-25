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
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AvatarItem, AvatarLibraryResult } from '@shared/avatarLibrary'
import type { Platform } from '@shared/types'
import { useAvatarLibrary } from '../queries/avatarLibrary'
import { useFriendsStore, shownPlatforms } from '../stores/friends'
import { usePageSources } from '../hooks/usePageSources'
import { CommunityHeading, CommunityNotices } from './CommunityParts'
import RefreshButton from './RefreshButton'
import AvatarCard from './AvatarCard'
import AvatarSheet from './AvatarSheet'
import { useSheetSelection } from '../hooks/useSheetSelection'

/** Quoted literals keep the locale parity scan aware of these keys. */
const NO_CURRENT_KEYS: Record<Platform, string> = {
  vrchat: 'avatars.noCurrent.vrchat',
  chilloutvr: 'avatars.noCurrent.chilloutvr'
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

export default function AvatarsView(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const shown = shownPlatforms(useFriendsStore((s) => s.platformFilter))
  const vrc = useAvatarLibrary('vrchat', shown.includes('vrchat'))
  const cvr = useAvatarLibrary('chilloutvr', shown.includes('chilloutvr'))
  const { sources, loaded, settled } = usePageSources(vrc, cvr)
  // Query results keep their identity between renders, so the merged, sorted
  // grid is rebuilt only when a library actually changes, not on every
  // fetching flag or sheet open.
  const { ready, worn, wornIds, uploads, anyIncomplete } = useMemo(
    () => summarizeLibraries([loaded.vrchat, loaded.chilloutvr], i18n.language),
    [loaded.vrchat, loaded.chilloutvr, i18n.language]
  )
  const drawnUploads = useProgressiveCount(uploads.length)
  // With no uploads to draw yet, the section (its count and "none" line)
  // waits for every shown platform, so one platform's empty library never
  // reads as none at all while the other is still loading.
  const showUploads = uploads.length > 0 || settled

  const { selected, open, close, focusFallbackRef } = useSheetSelection<
    AvatarItem,
    HTMLDivElement
  >()

  const refreshable = sources.filter(({ query }) => query.isEnabled)
  const wornAvatarId = (selected && loaded[selected.platform]?.current?.avatarId) ?? null

  return (
    <div>
      <div
        ref={focusFallbackRef}
        tabIndex={-1}
        className="mb-[var(--space-4)] flex items-center justify-end focus:outline-none"
      >
        <RefreshButton
          busy={refreshable.some(({ query }) => query.isFetching)}
          disabled={refreshable.length === 0}
          onRefresh={() => {
            for (const { query } of refreshable) void query.refetch()
          }}
        />
      </div>

      <CommunityNotices sources={sources} />

      {ready.length > 0 ? (
        <div className="flex flex-col gap-[var(--space-6)]">
          <section aria-label={t('avatars.wearingNow')}>
            <CommunityHeading>{t('avatars.wearingNow')}</CommunityHeading>
            {worn.length > 0 ? (
              <div style={WORN_GRID}>
                {worn.map((avatar) => (
                  <AvatarCard
                    key={`${avatar.platform}:${avatar.avatarId}`}
                    avatar={avatar}
                    worn
                    onOpen={open}
                    layout="bar"
                  />
                ))}
              </div>
            ) : null}
            {ready.map((result) =>
              result.current ? null : (
                <p
                  key={result.platform}
                  className="mt-[var(--space-2)] text-sm text-[var(--text-dim)]"
                >
                  {t(NO_CURRENT_KEYS[result.platform])}
                </p>
              )
            )}
          </section>
          {showUploads ? (
            <section aria-label={t('avatars.yourUploads')}>
              <CommunityHeading>
                {t('avatars.yourUploads')}
                <span className="ml-[var(--space-2)] normal-case tracking-normal text-[var(--text-dim)]">
                  {t('avatars.uploadCount', { count: uploads.length })}
                </span>
              </CommunityHeading>
              {uploads.length === 0 ? (
                <p className="text-sm text-[var(--text-dim)]">{t('avatars.empty')}</p>
              ) : (
                <div style={UPLOAD_GRID}>
                  {uploads.slice(0, drawnUploads).map((avatar) => (
                    <AvatarCard
                      key={`${avatar.platform}:${avatar.avatarId}`}
                      avatar={avatar}
                      worn={wornIds.has(`${avatar.platform}:${avatar.avatarId}`)}
                      onOpen={open}
                    />
                  ))}
                </div>
              )}
              {anyIncomplete ? (
                <p className="mt-[var(--space-2)] text-xs text-[var(--text-dim)]">
                  {t('avatars.partial')}
                </p>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      <AvatarSheet avatar={selected} wornAvatarId={wornAvatarId} onClose={close} />
    </div>
  )
}

type ReadyLibrary = Extract<AvatarLibraryResult, { ok: true }>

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
  const ready = results.filter((result) => result !== null)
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
