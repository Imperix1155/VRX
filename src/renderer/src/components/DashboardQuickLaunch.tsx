/**
 * The Dashboard's Quick launch row (owner, 2026-11-18): one slim button per
 * platform that starts the game without joining anyone. It sits under the
 * numbers by default, follows the Dashboard order (`dashboardSections`) and
 * the platform filter, and can be hidden in Settings → Dashboard.
 *
 * Both platforms use one button shape; the platform's name is the label, with
 * its tint behind it. A platform shows once VRX knows an account for it
 * (signed in, or its check is failing), so someone who uses one platform does
 * not get a button for the other.
 *
 * The press names the platform and nothing else: main owns the link, leaves a
 * game that is already open alone, and never calls either platform.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DASHBOARD_COLUMNS, cellGridColumn } from '@shared/dashboardLayout'
import type { GameLaunchResult } from '@shared/ipc'
import type { Platform } from '@shared/types'
import { useAuthStatus } from '../queries/auth'
import { useSettingsStore } from '../stores/settings'
import { quickLaunchPlatforms } from '../utils/dashboardSections'
import Glyph from './Glyph'

/** How long "Starting…" holds the button after main opened the game. */
export const QUICK_LAUNCH_STARTING_MS = 8_000
/** How long "already open" and a failure line stay before clearing themselves. */
export const QUICK_LAUNCH_NOTICE_MS = 10_000

type LaunchStatus = 'idle' | 'starting' | 'already-open'
type LaunchFailure = { platform: Platform; kind: 'failed' | 'busy' }

const PLATFORM_NAME_KEYS: Record<Platform, string> = {
  vrchat: 'dashboard.platformVrc',
  chilloutvr: 'dashboard.platformCvr'
}
/** Quoted literals keep the locale parity scan aware of these keys. */
const STATUS_KEYS: Record<LaunchStatus, string> = {
  idle: 'dashboard.quickLaunch.launch',
  starting: 'dashboard.quickLaunch.starting',
  'already-open': 'dashboard.quickLaunch.alreadyOpen'
}
const FAILURE_KEYS: Record<LaunchFailure['kind'], string> = {
  failed: 'dashboard.quickLaunch.failed',
  busy: 'dashboard.quickLaunch.busy'
}

function PlayIcon(): React.JSX.Element {
  return (
    <Glyph strokeLinejoin="round" className="h-[16px] w-[16px]">
      <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
    </Glyph>
  )
}

function LaunchButton({
  platform,
  onFailure
}: {
  platform: Platform
  /** Null when a new press starts. */
  onFailure: (kind: LaunchFailure['kind'] | null) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [status, setStatus] = useState<LaunchStatus>('idle')
  const busy = status !== 'idle'
  const text = t(STATUS_KEYS[status], { platform: t(PLATFORM_NAME_KEYS[platform]) })

  useEffect(() => {
    if (status === 'idle') return
    const ms = status === 'starting' ? QUICK_LAUNCH_STARTING_MS : QUICK_LAUNCH_NOTICE_MS
    const timer = setTimeout(() => setStatus('idle'), ms)
    return () => clearTimeout(timer)
  }, [status])

  const launch = async (): Promise<void> => {
    onFailure(null)
    // "Starting…" at once, so the press is answered before main replies.
    setStatus('starting')
    const result = await window.vrx
      .launchGame({ platform })
      .catch((): GameLaunchResult => ({ ok: false, reason: 'launch-failed' }))
    if (!result.ok) {
      setStatus('idle')
      onFailure(result.reason === 'launch-failed' ? 'failed' : 'busy')
    } else if (result.state === 'already-open') setStatus('already-open')
  }

  return (
    <li className={`platform-row platform-row--${platform}`}>
      <button
        type="button"
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : () => void launch()}
        className={[
          'flex min-h-[44px] w-full min-w-0 items-center justify-center gap-[var(--space-2)]',
          'px-[var(--space-2)] py-[var(--space-2)] text-sm font-semibold text-[var(--text)]',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--text-dim)]',
          'motion-safe:transition-colors',
          busy ? 'cursor-default' : 'hover:bg-[var(--surface-hover)]'
        ].join(' ')}
      >
        {busy ? null : <PlayIcon />}
        <span className="truncate">{text}</span>
      </button>
      {/* The button's own words change; this says the change aloud. */}
      <p role="status" className="sr-only">
        {busy ? text : ''}
      </p>
    </li>
  )
}

export default function DashboardQuickLaunch({
  platforms,
  span = 6,
  narrow = false
}: {
  /** The platforms in the global filter's scope. */
  platforms: readonly Platform[]
  /** Columns this section occupies after packing. */
  span?: number
  /** The pane is too narrow for columns, so the section is full width. */
  narrow?: boolean
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const headingId = useId()
  const shown = useSettingsStore((s) => s.settings.dashboardQuickLaunch)
  const vrcAuth = useAuthStatus('vrchat').data?.state
  const cvrAuth = useAuthStatus('chilloutvr').data?.state
  const [failure, setFailure] = useState<LaunchFailure | null>(null)

  useEffect(() => {
    if (failure === null) return
    const timer = setTimeout(() => setFailure(null), QUICK_LAUNCH_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [failure])

  const buttons = quickLaunchPlatforms(platforms, { vrchat: vrcAuth, chilloutvr: cvrAuth })
  if (!shown || buttons.length === 0) return null
  const sharesRow = span < DASHBOARD_COLUMNS && !narrow

  return (
    <section
      aria-labelledby={headingId}
      className="dashboard-section"
      data-quick-launch=""
      data-section="quick-launch"
      data-span={span}
      style={{ gridColumn: cellGridColumn(span, narrow) }}
    >
      <h2 id={headingId} className="sr-only">
        {t('dashboard.quickLaunch.heading')}
      </h2>
      {/* A shared row's other cells have a heading. Hold the same space so
          the buttons line up with those cells' rows. A full-width launch
          row has no heading, so it does not. */}
      {sharesRow ? <div aria-hidden="true" className="dashboard-section-header" /> : null}
      <ul className="fit-row fit-row--launch">
        {buttons.map((platform) => (
          <LaunchButton
            key={platform}
            platform={platform}
            onFailure={(kind) => setFailure(kind && { platform, kind })}
          />
        ))}
      </ul>
      {failure === null ? null : (
        <p role="alert" className="mx-[2px] mt-[var(--space-2)] text-xs text-[var(--error)]">
          {t(FAILURE_KEYS[failure.kind], { platform: t(PLATFORM_NAME_KEYS[failure.platform]) })}
        </p>
      )}
    </section>
  )
}
