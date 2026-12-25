import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Glyph from './Glyph'
import type { FriendAlertKind } from '@shared/alertPicks'
import type { Friend } from '@shared/types'
import { useFriendAlertEditor } from '../queries/alertPicks'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import Toggle from './Toggle'

/** Friend alert kinds in Settings → Notifications order (quoted keys for the
 *  i18n key-existence scan). */
const KINDS = [
  { kind: 'online', setting: 'notifyFriendOnline', key: 'drawer.alerts.kinds.online' },
  { kind: 'in-game', setting: 'notifyFriendInGame', key: 'drawer.alerts.kinds.inGame' },
  { kind: 'offline', setting: 'notifyFriendOffline', key: 'drawer.alerts.kinds.offline' }
] as const satisfies readonly { kind: FriendAlertKind; setting: string; key: string }[]

/** Bell glyph (18×18, stroke 1.8, NavIcons dialect). On adds sound waves and
 *  Off adds a slash, so the state never rests on color alone. */
function BellGlyph({ on }: { on: boolean }): React.JSX.Element {
  return (
    <Glyph
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[18px] w-[18px] overflow-visible"
    >
      <g className="alert-bell-body">
        <path
          d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14l1.5-2Z"
          fill={on ? 'currentColor' : 'none'}
          fillOpacity={on ? 0.18 : 0}
        />
        <path className="alert-bell-clapper" d="M10.2 21a2 2 0 0 0 3.6 0" />
      </g>
      {on ? (
        <g className="alert-bell-waves">
          <path d="M3 9.5a9 9 0 0 1 2.2-4.8" />
          <path d="M21 9.5a9 9 0 0 0-2.2-4.8" />
        </g>
      ) : (
        <path d="M4 4l16 16" />
      )}
    </Glyph>
  )
}

/**
 * The friend details bell (owner, 2026-10-27): bottom right, across from
 * Identities. It shows whether this friend can alert you, and opens a small
 * panel that springs out of the bell with "Alert me about this friend" while
 * alerts are limited to picked friends, which alerts are on, and a way to
 * Settings → Notifications. A linked person's accounts change together: a
 * choice reads On while it is for any of them, so Off always stops every one.
 * Non-modal disclosure: Esc or a press outside folds it, and the drawer
 * closing folds it too.
 */
export default function FriendAlertBell({
  accounts,
  name,
  drawerOpen,
  onLeave
}: {
  accounts: readonly Friend[]
  name: string
  drawerOpen: boolean
  /** Runs before leaving for Settings, so the drawer can save its note. */
  onLeave: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s.settings)
  const pickedOnly = settings.friendAlertScope === 'picked'
  const { picks, isReady, failure, set } = useFriendAlertEditor(accounts)
  const [open, setOpen] = useState(false)
  if (open && !drawerOpen) setOpen(false)

  const isPicked = ({ platform, platformUserId }: Friend): boolean =>
    picks[platform]?.picked.includes(platformUserId) === true
  const isOn = ({ platform, platformUserId }: Friend, kind: FriendAlertKind): boolean =>
    picks[platform]?.off[platformUserId]?.includes(kind) !== true
  const bypasses = ({ platform, platformUserId }: Friend): boolean =>
    picks[platform]?.bypass.includes(platformUserId) === true
  // Main asks each account by itself: a pick on one and a kind left on for
  // the other do not add up to an alert.
  const canAlert = (kind: FriendAlertKind): boolean =>
    accounts.some((account) => (!pickedOnly || isPicked(account)) && isOn(account, kind))

  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const headingId = useId()
  const hintId = useId()
  const on = KINDS.some(({ kind, setting }) => settings[setting] && canAlert(kind))

  // The bell rings when it opens and whenever this friend starts alerting.
  // A new key remounts the glyph, which restarts the CSS animation.
  const [ring, setRing] = useState(0)
  const [wasOn, setWasOn] = useState(on)
  if (on !== wasOn) {
    setWasOn(on)
    if (on) setRing((n) => n + 1)
  }

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent): void {
      const target = event.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  if (accounts.length === 0) return null

  const toggle = (): void => {
    if (!open) setRing((n) => n + 1)
    setOpen(!open)
  }

  const openSettings = (): void => {
    onLeave()
    useUiStore.getState().openSettings('notifications')
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        // Esc folds the panel first; the drawer's own Esc waits for the next press.
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
        buttonRef.current?.focus()
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        data-alert-bell
        data-on={on}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t(on ? 'drawer.alerts.bellOn' : 'drawer.alerts.bellOff', { name })}
        title={t(on ? 'drawer.alerts.bellOn' : 'drawer.alerts.bellOff', { name })}
        onClick={toggle}
        className="alert-bell glass grid h-[var(--space-8)] w-[var(--space-8)] place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)]"
      >
        <span key={ring} className="alert-bell-glyph grid place-items-center" data-ring={ring > 0}>
          <BellGlyph on={on} />
        </span>
      </button>
      <div
        id={panelId}
        data-alert-panel
        data-open={open}
        inert={!open}
        aria-hidden={!open}
        aria-labelledby={headingId}
        role="group"
        className="alert-bell-panel glass glass-information absolute right-0 bottom-[calc(100%+var(--space-2))] z-20 flex w-[340px] flex-col gap-[var(--space-3)] p-[var(--space-3)]"
      >
        <div className="alert-bell-step flex items-center gap-[var(--space-2)]" style={step(0)}>
          <span className="text-[var(--text-dim)]" aria-hidden="true">
            <BellGlyph on={on} />
          </span>
          <h3
            id={headingId}
            className="text-[10.5px] font-semibold tracking-widest text-[var(--text-dim)] uppercase"
          >
            {t('drawer.alerts.heading')}
          </h3>
        </div>

        <div className="alert-bell-step" style={step(1)}>
          {pickedOnly ? (
            <SwitchBox
              label={t('drawer.alerts.label')}
              ariaLabel={t('drawer.alerts.aria', { name })}
              checked={accounts.some(isPicked)}
              disabled={!isReady}
              onChange={(next) => set('picked', next)}
            />
          ) : (
            <p className="text-[13px] leading-snug text-[var(--text)]">
              {t('drawer.alerts.everyone')}
            </p>
          )}
        </div>

        <div className="alert-bell-step flex flex-col gap-[var(--space-2)]" style={step(2)}>
          <div
            role="group"
            aria-label={t('drawer.alerts.kinds.label')}
            className="flex flex-wrap gap-[6px]"
          >
            {KINDS.map(({ kind, key }) => {
              const kindOn = accounts.some((account) => isOn(account, kind))
              return (
                <button
                  key={kind}
                  type="button"
                  role="checkbox"
                  aria-checked={kindOn}
                  aria-describedby={hintId}
                  aria-label={t('drawer.alerts.kinds.aria', { kind: t(key), name })}
                  data-kind-on={kindOn}
                  // Not `disabled`, which would drop the keyboard's place while saving.
                  aria-disabled={!isReady}
                  onClick={() => {
                    if (isReady) set(kind, !kindOn)
                  }}
                  className="alert-bell-kind glass-chip inline-flex h-[24px] cursor-pointer items-center gap-[5px] rounded-[9px] border bg-transparent px-[var(--space-2)] text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--text-dim)] aria-disabled:cursor-default"
                >
                  <span aria-hidden="true">{kindOn ? '✓' : '–'}</span>
                  {t(key)}
                </button>
              )
            })}
          </div>
          <p id={hintId} className="text-[12px] text-[var(--text-dim)]">
            {t('drawer.alerts.kinds.hint')}
          </p>
          {failure && (
            <p role="alert" className="text-[12px] text-[var(--text-dim)]">
              {t(failure === 'full' ? 'drawer.alerts.full' : 'common.saveFailed')}
            </p>
          )}
          <SwitchBox
            label={t('drawer.alerts.bypass.label')}
            ariaLabel={t('drawer.alerts.bypass.aria', { name })}
            checked={accounts.some(bypasses)}
            disabled={!isReady}
            onChange={(next) => set('bypass', next)}
          />
          <button
            type="button"
            onClick={openSettings}
            className="self-start rounded-pill px-[var(--space-1)] text-[12px] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)]"
          >
            {t('drawer.alerts.settings')} <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </div>
  )
}

function SwitchBox({
  label,
  ...toggle
}: { label: string } & React.ComponentProps<typeof Toggle>): React.JSX.Element {
  return (
    <div
      className="flex items-center justify-between gap-[var(--space-3)] rounded-control border bg-[var(--control-fill)] px-[var(--space-3)] py-[var(--space-2)]"
      style={{ borderColor: 'var(--border)' }}
    >
      <p className="min-w-0 text-[13px] text-[var(--text)]">{label}</p>
      <Toggle {...toggle} />
    </div>
  )
}

/** Stagger index for the panel's spring-in, read by `.alert-bell-step`. */
function step(index: number): React.CSSProperties {
  return { '--alert-step': index } as React.CSSProperties
}
