/**
 * The top bar's counts (owner, 2026-11-01): "13 friends" with the connection
 * dot, and under it how many people play each platform right now ("VRC 48,213
 * CVR 1,876"). Both follow the platform filter. Hovering or focusing the block
 * opens a small panel that spells everything out. Each number sits beside its
 * platform's word, so color is never the only cue (DESIGN.md §2).
 */
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  PLATFORM_NAMES,
  PLATFORM_SHORT_NAMES,
  type ConnectionHealth,
  type Platform
} from '@shared/types'
import { useSignedOutByPlatform } from '../hooks/useSignedOutByPlatform'
import { useWindowFocused } from '../hooks/useWindowFocused'
import { useConnectionHealth } from '../queries/appStatus'
import { isSignedIn, useAuthStatus } from '../queries/auth'
import { usePlayersOnline } from '../queries/community'
import { useFriends } from '../queries/friends'
import { useLinkedProfiles } from '../queries/linkedProfiles'
import { shownPlatforms, useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { PLATFORM_WORD_COLORS } from '../utils/platformBadge'
import { countOnlinePeople } from '../utils/projectLinkedFriends'

const HEALTH: Record<ConnectionHealth, { labelKey: string; color: string }> = {
  live: { labelKey: 'shell.connection.live', color: 'var(--ingame)' },
  reconnecting: { labelKey: 'shell.connection.reconnecting', color: 'var(--warning)' },
  down: { labelKey: 'shell.connection.down', color: 'var(--error)' }
}

/** What one platform adds to the connection line, and the state it counts as, if any. */
function usePlatformConnection(
  platform: Platform,
  health: ConnectionHealth
): { labelKey: string; health: ConnectionHealth | null } {
  const state = useAuthStatus(platform).data?.state
  const endedByPlatform = useSignedOutByPlatform(platform)
  if (isSignedIn(state)) return { labelKey: HEALTH[health].labelKey, health }
  return {
    // A saved session waiting for a sign-in code is not signed out.
    labelKey: state === 'needs-2fa' ? 'shell.connection.needsCode' : 'shell.connection.signedOut',
    // A platform the user signed out of doesn't count, so the other one alone still
    // reads live. One that signed the user out by itself counts as down until they sign
    // in again or hide its notice: friends vanishing under a green dot looked like
    // everyone had just logged off.
    health: endedByPlatform ? 'down' : null
  }
}

/** The connection line, and the worst state in it. */
function useConnection(): { label: string; health: ConnectionHealth } {
  const { t } = useTranslation()
  const health = useConnectionHealth()
  const vrc = usePlatformConnection('vrchat', health.vrchat)
  const cvr = usePlatformConnection('chilloutvr', health.chilloutvr)
  const states = [vrc.health, cvr.health]
  return {
    label: t('shell.connection.label', { vrchat: t(vrc.labelKey), chilloutvr: t(cvr.labelKey) }),
    // With nothing signed in nothing is live, so the dot must not stay green.
    health:
      states.includes('down') || states.every((state) => state === null)
        ? 'down'
        : states.includes('reconnecting')
          ? 'reconnecting'
          : 'live'
  }
}

/** Friends online on the shown platforms. Friends counts a linked person once, as its list does. */
function useOnlineCount(): number {
  const linksCount = useUiStore((s) => s.activeTab === 'friends')
  const filter = useFriendsStore((s) => s.platformFilter)
  const vrc = useFriends('vrchat').data
  const cvr = useFriends('chilloutvr').data
  const people = useLinkedProfiles().data
  // It goes through every friend, so only when one of the lists changed.
  return useMemo(
    () =>
      countOnlinePeople({
        friends: [...(vrc ?? []), ...(cvr ?? [])],
        people: linksCount ? (people ?? []) : [],
        filter,
        search: ''
      }),
    [vrc, cvr, people, linksCount, filter]
  )
}

/**
 * Everyone playing each shown platform. Read when VRX opens and again on a page switch
 * once the last answer is 5 minutes old; never on a timer, window focus or reconnect
 * (docs/api-policy.md). A platform that isn't signed in or didn't answer drops out.
 */
function usePlayerCounts(): Array<{ platform: Platform; count: number }> {
  const client = useQueryClient()
  const activeTab = useUiStore((s) => s.activeTab)
  const filter = useFriendsStore((s) => s.platformFilter)
  const isOn = useSettingsStore((s) => s.settings.dashboardPlayersOnline)
  const shown = isOn ? shownPlatforms(filter) : []
  const answers = {
    vrchat: usePlayersOnline('vrchat', shown.includes('vrchat')).data,
    chilloutvr: usePlayersOnline('chilloutvr', shown.includes('chilloutvr')).data
  }
  useEffect(() => {
    void client.refetchQueries(
      { queryKey: ['players-online'], stale: true },
      { cancelRefetch: false }
    )
  }, [client, activeTab])
  return shown.flatMap((platform) => {
    const answer = answers[platform]
    return answer?.ok ? [{ platform, count: answer.count }] : []
  })
}

// Linux keeps the live dot steady (2026-10-28). Each pulse frame redraws the
// dot, and Chromium widens that redraw to the nearby glass controls' blur area,
// a large patch of the background picture. Linux desktops at fractional scaling
// (seen on KDE Plasma) can place such partial redraws a pixel off, so the
// picture in that corner visibly shifted. Read per render so tests can stub it.
const isLinux = (): boolean => /\bLinux\b/.test(navigator.userAgent)

/**
 * The connection dot. Its shape repeats the color for colorblind users: a dot is live, a
 * hollow ring is reconnecting, a square is down. It pulses only while live and VRX has
 * focus: an endless animation keeps the window redrawing every frame, even behind a game.
 * The panel's copy is `still`.
 */
function HealthDot({
  health,
  still = false
}: {
  health: ConnectionHealth
  still?: boolean
}): React.JSX.Element {
  const windowFocused = useWindowFocused()
  const { color } = HEALTH[health]
  const pulses = !still && health === 'live' && windowFocused && !isLinux()
  return (
    <span
      aria-hidden="true"
      data-health={health}
      className={[
        'box-border h-[8px] w-[8px] flex-none',
        health === 'down' ? 'rounded-[1px]' : 'rounded-full',
        pulses ? 'motion-safe:animate-pulse' : ''
      ].join(' ')}
      style={{
        ...(health === 'reconnecting' ? { border: `2px solid ${color}` } : { background: color }),
        boxShadow: still ? undefined : `0 0 10px ${color}`
      }}
    />
  )
}

export default function TopBarCounts(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const connection = useConnection()
  const onlineCount = useOnlineCount()
  const counts = usePlayerCounts()
  const format = new Intl.NumberFormat(i18n.language)

  return (
    <div
      data-testid="topbar-counts"
      className="relative flex shrink-0 cursor-default flex-col items-end gap-[3px] rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
      tabIndex={0}
      aria-label={t('shell.counts.aria')}
      aria-describedby={panelId}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
    >
      {/* Room for three digits, so the control beside it stays where it is while the
          count changes. The count is not live: reading out every friend who comes or goes
          would drown out everything else a screen reader says. The connection line is. */}
      <div
        data-testid="topbar-status"
        className="canvas-text flex min-w-[78px] shrink-0 items-center justify-end gap-[8px] text-right text-[13px] tabular-nums text-[var(--text-dim)]"
      >
        <span role="status" className="sr-only">
          {connection.label}
        </span>
        <HealthDot health={connection.health} />
        <span>
          <Trans
            i18nKey="shell.friendCount"
            count={onlineCount}
            values={{ count: onlineCount }}
            components={{ b: <b className="font-semibold text-[var(--text)]" /> }}
          />
        </span>
      </div>
      {counts.length > 0 ? (
        <div
          data-testid="topbar-player-counts"
          className="canvas-text flex items-baseline gap-[10px] whitespace-nowrap text-[12px] tabular-nums"
        >
          {counts.map(({ platform, count }) => (
            <span key={platform} className="inline-flex items-baseline gap-[5px]">
              <span
                className="text-[11px] font-bold uppercase tracking-wide"
                style={{ color: PLATFORM_WORD_COLORS[platform] }}
              >
                {PLATFORM_SHORT_NAMES[platform]}
              </span>
              <span className="font-semibold text-[var(--text)]">{format.format(count)}</span>
            </span>
          ))}
        </div>
      ) : null}

      {/* Stays in the tree while closed so the block's description is
          always there for screen readers. */}
      <div
        id={panelId}
        role="tooltip"
        className={[
          'glass glass-information absolute right-0 top-full z-50 mt-[10px] w-[272px] p-[12px_14px] text-left text-[12.5px] leading-[1.45]',
          open ? 'block' : 'hidden'
        ].join(' ')}
      >
        <div className="flex items-center gap-[8px] text-[var(--text)]">
          <HealthDot health={connection.health} still />
          <span>{t('shell.counts.friendsOnline', { count: onlineCount })}</span>
        </div>
        <div className="mt-[2px] pl-[16px] text-[11.5px] text-[var(--text-dim)]">
          {connection.label}
        </div>
        {counts.length > 0 ? (
          <>
            <div aria-hidden="true" className="my-[10px] h-px bg-[var(--border)]" />
            <div className="text-[var(--text-dim)]">{t('shell.counts.playingNow')}</div>
            {counts.map(({ platform, count }) => (
              <div key={platform} className="mt-[4px] flex items-baseline gap-[8px] tabular-nums">
                <span
                  aria-hidden="true"
                  className="w-[30px] text-[11px] font-bold uppercase tracking-wide"
                  style={{ color: PLATFORM_WORD_COLORS[platform] }}
                >
                  {PLATFORM_SHORT_NAMES[platform]}
                </span>
                <span className="text-[var(--text-dim)]">{PLATFORM_NAMES[platform]}</span>
                <span className="ml-auto font-semibold text-[var(--text)]">
                  {format.format(count)}
                </span>
              </div>
            ))}
            <div className="mt-[8px] text-[11.5px] text-[var(--text-dim)]">
              {t('shell.counts.note')}
            </div>
          </>
        ) : null}
      </div>
    </div>
  )
}
