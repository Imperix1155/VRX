import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  DO_NOT_DISTURB_CHOICES,
  doNotDisturbRemain,
  isDoNotDisturbActive,
  startDoNotDisturb,
  type DoNotDisturbChoice,
  type DoNotDisturbRemain
} from '@shared/doNotDisturb'
import { useSettingsStore } from '../stores/settings'
import { stepMenuFocus } from '../utils/menuFocus'
import { IconBell } from './NavIcons'
import SegmentedControl from './SegmentedControl'
import Toggle from './Toggle'

const CHOICE_LABEL_KEYS: Record<DoNotDisturbChoice, string> = {
  off: 'settings.doNotDisturb.off',
  '1h': 'settings.doNotDisturb.oneHour',
  '3h': 'settings.doNotDisturb.threeHours',
  'until-off': 'settings.doNotDisturb.untilOff'
}

function remainText(t: TFunction, remain: DoNotDisturbRemain): string {
  switch (remain.kind) {
    case 'off':
      return ''
    case 'until-off':
      return t('settings.doNotDisturb.untilOffDetail')
    case 'under-a-minute':
      return t('settings.doNotDisturb.underAMinute')
    case 'minutes':
      return t('settings.doNotDisturb.minutes', { count: remain.count })
    case 'hours':
      return t('settings.doNotDisturb.hours', { count: remain.count })
    case 'hours-minutes':
      return t('settings.doNotDisturb.hoursMinutes', {
        count: remain.hours,
        hours: remain.hours,
        minutes: remain.minutes
      })
  }
}

/** The time, read again when a mute with an end starts and every 30 seconds
 *  while it counts down. */
function useCountdownNow(until: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useLayoutEffect(() => {
    if (until === null) return
    const read = (): void => setNow(Date.now())
    read()
    const timer = window.setInterval(read, 30_000)
    return () => window.clearInterval(timer)
  }, [until])
  return now
}

/** Settings → Notifications. One control mutes every desktop and VR alert. */
export function DoNotDisturbCard(): React.JSX.Element {
  const { t } = useTranslation()
  const noteId = useId()
  const choice = useSettingsStore((s) => s.settings.doNotDisturb)
  const until = useSettingsStore((s) => s.settings.doNotDisturbUntil)
  const endOnGameStart = useSettingsStore((s) => s.settings.doNotDisturbEndOnGameStart)
  const followStatus = useSettingsStore((s) => s.settings.doNotDisturbFollowStatus)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const now = useCountdownNow(until)
  const selected: DoNotDisturbChoice = isDoNotDisturbActive(choice, until, now) ? choice : 'off'
  const detail = remainText(t, doNotDisturbRemain(choice, until, now))

  return (
    <div className="setting-card">
      <div className="setting-row flex-wrap">
        <div>
          <p className="text-sm font-medium text-[var(--text)]">
            {t('settings.doNotDisturb.label')}
          </p>
          <p id={noteId} className="mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]">
            {detail === '' ? t('settings.doNotDisturb.description') : detail}
          </p>
        </div>
        <SegmentedControl<DoNotDisturbChoice>
          values={DO_NOT_DISTURB_CHOICES}
          active={selected}
          labelKeys={CHOICE_LABEL_KEYS}
          ariaLabel={t('settings.doNotDisturb.aria')}
          ariaDescribedBy={noteId}
          onChange={(value) => updateSettings(startDoNotDisturb(value, Date.now()))}
        />
      </div>
      <div className="setting-children">
        <SwitchRow
          label={t('settings.doNotDisturb.endOnGameStart.label')}
          description={t('settings.doNotDisturb.endOnGameStart.description')}
          ariaLabel={t('settings.doNotDisturb.endOnGameStart.aria')}
          checked={endOnGameStart}
          onChange={(checked) => updateSettings({ doNotDisturbEndOnGameStart: checked })}
        />
        <SwitchRow
          label={t('settings.doNotDisturb.followStatus.label')}
          description={t('settings.doNotDisturb.followStatus.description')}
          ariaLabel={t('settings.doNotDisturb.followStatus.aria')}
          checked={followStatus}
          onChange={(checked) => updateSettings({ doNotDisturbFollowStatus: checked })}
        />
      </div>
    </div>
  )
}

function SwitchRow({
  label,
  description,
  ariaLabel,
  checked,
  onChange
}: {
  label: string
  description: string
  ariaLabel: string
  checked: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const descriptionId = useId()
  return (
    <div className="setting-row">
      <div>
        <p className="text-sm font-medium text-[var(--text)]">{label}</p>
        <p id={descriptionId} className="mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]">
          {description}
        </p>
      </div>
      <Toggle
        checked={checked}
        ariaLabel={ariaLabel}
        ariaDescribedBy={descriptionId}
        onChange={onChange}
      />
    </div>
  )
}

/**
 * The line under the sidebar's wordmark and the round button beside it. Off,
 * the line is the app's subtitle and the button opens the durations. On, the
 * line says how long the mute lasts and the button ends it. Neither takes
 * height of its own: the sidebar has none to spare at the minimum window.
 */
export function SidebarDoNotDisturb({ subtitle }: { subtitle: string }): React.JSX.Element {
  const { t } = useTranslation()
  const choice = useSettingsStore((s) => s.settings.doNotDisturb)
  const until = useSettingsStore((s) => s.settings.doNotDisturbUntil)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const now = useCountdownNow(until)
  const active = isDoNotDisturbActive(choice, until, now)
  const remain = doNotDisturbRemain(choice, until, now)
  const detail = remainText(t, remain)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const menuWasOpen = useRef(false)

  useLayoutEffect(() => {
    if (open) stepMenuFocus(menu.current, 1)
    else if (menuWasOpen.current) opener.current?.focus()
    menuWasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && root.current?.contains(target)) return
      setOpen(false)
    }
    const onBlur = (): void => setOpen(false)
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('blur', onBlur)
    }
  }, [open])

  const choose = (value: DoNotDisturbChoice): void => {
    updateSettings(startDoNotDisturb(value, Date.now()))
    setOpen(false)
  }

  return (
    <>
      {active ? (
        <span className="text-[var(--text-dim)]">
          {remain.kind === 'until-off'
            ? t('settings.doNotDisturb.sidebar.mutedUntilOff')
            : t('settings.doNotDisturb.sidebar.muted', { detail })}
        </span>
      ) : (
        subtitle
      )}
      <div
        ref={root}
        className="absolute right-0 top-[6px] tracking-normal"
        onKeyDown={(event) => {
          if (!open) return
          if (event.key === 'Escape') {
            // The menu folds first; a sheet's own Esc waits for the next press.
            event.preventDefault()
            event.stopPropagation()
            setOpen(false)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            stepMenuFocus(menu.current, event.key === 'ArrowDown' ? 1 : -1)
          } else if (event.key === 'Tab') {
            setOpen(false)
          }
        }}
      >
        <button
          ref={opener}
          type="button"
          title={t('settings.doNotDisturb.label')}
          aria-haspopup={active ? undefined : 'menu'}
          aria-expanded={active ? undefined : open}
          aria-label={
            active
              ? t('settings.doNotDisturb.sidebar.turnOff', { detail })
              : t('settings.doNotDisturb.sidebar.open')
          }
          onClick={() => {
            if (active) choose('off')
            else setOpen((value) => !value)
          }}
          className={[
            'flex h-[36px] w-[36px] cursor-pointer items-center justify-center rounded-full border',
            active
              ? 'text-[var(--text)]'
              : 'border-[var(--border)] bg-[var(--control-fill)] text-[var(--text-dim)] hover:bg-[var(--control-fill-hover)] hover:text-[var(--text)]',
            'focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)]',
            'motion-safe:transition-colors'
          ].join(' ')}
          style={
            active
              ? {
                  background: 'var(--control-active-bg)',
                  borderColor: 'var(--control-active-border)',
                  boxShadow: 'var(--control-active-shadow)'
                }
              : undefined
          }
        >
          <IconBell muted={active} />
        </button>
        {open && !active ? (
          <div
            ref={menu}
            role="menu"
            aria-label={t('settings.doNotDisturb.aria')}
            className="glass glass-information absolute right-0 top-[calc(100%+6px)] z-30 flex min-w-[160px] flex-col gap-[2px] p-[4px]"
          >
            <p className="px-[11px] pt-[4px] text-[11px] font-semibold text-[var(--text-dim)]">
              {t('settings.doNotDisturb.label')}
            </p>
            {(['1h', '3h', 'until-off'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="menuitem"
                onClick={() => choose(value)}
                className="rounded-control px-[11px] py-[8px] text-left text-[13px] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)] cursor-pointer"
              >
                {t(CHOICE_LABEL_KEYS[value])}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </>
  )
}
