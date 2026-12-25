import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BackgroundPictureFade,
  DrawerOpener,
  FriendAlertScope,
  JoinModePreference,
  ReconcileInterval,
  StartWithComputer,
  Theme,
  UpdateChannel,
  VrAlertDuration
} from '@shared/types'
import {
  BACKGROUND_GLOWS,
  BACKGROUND_PICTURE_FADES,
  DRAWER_OPENERS,
  FRIEND_ALERT_SCOPES,
  LABEL_SCHEMES,
  RECONCILE_INTERVALS,
  START_WITH_COMPUTER,
  THEMES,
  UPDATE_CHANNELS,
  VR_ALERT_DURATIONS,
  VRCHAT_OPEN_GAME_JOINS
} from '@shared/types'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { useUpdater } from '../hooks/useUpdater'
import { ISSUES_URL, releasesUrlFor } from '@shared/constants'
import AccountCard from './AccountCard'
import { DoNotDisturbCard } from './DoNotDisturbCard'
import NumberStepper from './NumberStepper'
import SegmentedControl from './SegmentedControl'
import { SETTINGS_BUTTON, SettingCard, SettingRow, SettingText, SwitchRow } from './SettingRow'
import Toggle from './Toggle'
import DashboardSectionsCard from './DashboardSectionsCard'
import { OPTIONAL_PAGES, PAGE_TITLE_KEYS } from '../utils/pages'
import { ALERT_SWITCHES, GLOW_LABEL_KEYS, SCHEME_LABEL_KEYS } from '../utils/settingLabels'
import QuickReorderMenu from './QuickReorderMenu'
import { HOT_INSTANCE_THRESHOLD_MAX, HOT_INSTANCE_THRESHOLD_MIN } from '@shared/constants'
import { IconDownload, IconSpinner, IconRestart, IconExternalLink } from './UpdaterIcons'
import type { UpdaterFailure } from '@shared/ipc'
import { BackgroundPictureControls, BackgroundPictureMessage } from './BackgroundPicturePicker'
import { useBackgroundPicturePicker } from '../hooks/useBackgroundPicturePicker'
import { useAlertPicks } from '../queries/alertPicks'
import { useLoginItemProblem, type LoginItemProblem } from '../queries/loginItem'
import PickedFriendsDialog from './PickedFriendsDialog'
import ExportDataRow from './ExportDataRow'
import AutoBackupCard from './AutoBackupCard'
import PerformanceSettings from './PerformanceSettings'

const THEME_LABEL_KEYS: Record<Theme, string> = {
  dark: 'settings.theme.dark',
  light: 'settings.theme.light',
  system: 'settings.theme.system'
}

const PICTURE_FADE_LABEL_KEYS: Record<BackgroundPictureFade, string> = {
  low: 'settings.backgroundPicture.fade.low',
  medium: 'settings.backgroundPicture.fade.medium',
  high: 'settings.backgroundPicture.fade.high'
}

const RECONCILE_LABEL_KEYS: Record<ReconcileInterval, string> = {
  '5m': 'settings.reconcileInterval.5m',
  '10m': 'settings.reconcileInterval.10m',
  '30m': 'settings.reconcileInterval.30m',
  '1h': 'settings.reconcileInterval.1h',
  manual: 'settings.reconcileInterval.manual'
}

const START_WITH_COMPUTER_LABEL_KEYS: Record<StartWithComputer, string> = {
  off: 'settings.startWithComputer.off',
  window: 'settings.startWithComputer.window',
  tray: 'settings.startWithComputer.tray'
}

const LOGIN_ITEM_PROBLEM_KEYS: Record<LoginItemProblem, string> = {
  'not-applied': 'settings.startWithComputer.notApplied',
  'still-on': 'settings.startWithComputer.stillOn',
  unavailable: 'settings.startWithComputer.unavailable'
}

const OPENER_LABEL_KEYS: Record<DrawerOpener, string> = {
  card: 'settings.drawerOpener.card',
  avatar: 'settings.drawerOpener.avatar'
}

// §8 center-neutral rule: 'ask' DEFERS the mode choice to join time, so it
// sits in the middle and the two polar modes flank it. JOIN_MODE_PREFERENCES
// (@shared/types) remains the enum's source of truth — this is display order.
const JOIN_MODE_DISPLAY: readonly JoinModePreference[] = ['vr', 'ask', 'desktop']
const JOIN_MODE_LABEL_KEYS: Record<JoinModePreference, string> = {
  ask: 'settings.joinMode.ask',
  vr: 'settings.joinMode.vr',
  desktop: 'settings.joinMode.desktop'
}

/** One row for both open-game settings: Off keeps the saved VRChat choice. */
const OPEN_GAME_CHOICES = [...VRCHAT_OPEN_GAME_JOINS, 'off'] as const
type OpenGameChoice = (typeof OPEN_GAME_CHOICES)[number]
const OPEN_GAME_LABEL_KEYS: Record<OpenGameChoice, string> = {
  go: 'settings.openGameJoin.go',
  invite: 'settings.openGameJoin.invite',
  off: 'settings.openGameJoin.off'
}

const UPDATER_FAILURE_KEYS: Record<UpdaterFailure, string> = {
  'check-network': 'updater.settings.failure.checkNetwork',
  'download-write': 'updater.settings.failure.downloadWrite',
  'staged-install': 'updater.settings.failure.stagedInstall'
}

const NOTE = 'mt-[var(--space-0-5)] text-xs text-[var(--text-dim)]'

/** A button inside a note's own line of text. */
const NOTE_BUTTON =
  'whitespace-nowrap text-[var(--text)] underline decoration-dotted underline-offset-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--text-dim)] cursor-pointer'

const FRIEND_ALERT_SCOPE_LABEL_KEYS: Record<FriendAlertScope, string> = {
  everyone: 'settings.notifications.scope.everyone',
  picked: 'settings.notifications.scope.picked'
}

/** The hideable sidebar pages as one compact two-column card: the page name
 *  beside its On/Off, with the longer note behind the name (depth on demand). */
function SidebarPagesCard(): React.JSX.Element {
  const { t } = useTranslation()
  const noteId = useId()
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  return (
    <div className="setting-card" data-sidebar-pages="">
      {/* Name and note share one line so Appearance still fits the window
          with a background picture and its size note showing. "Order" opens
          the quick reorder panel, which costs no line of its own. */}
      <div className="flex items-start justify-between gap-[var(--space-3)]">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-[var(--space-2)]">
          <span className="text-sm font-medium text-[var(--text)]">
            {t('settings.pages.sidebar.label')}
          </span>
          <span className="text-xs text-[var(--text-dim)]">
            {t('settings.pages.sidebar.description')}
          </span>
        </p>
        <QuickReorderMenu />
      </div>
      <div className="mt-[var(--space-1)] grid grid-cols-2 gap-x-[var(--space-4)]">
        {OPTIONAL_PAGES.map(({ id, setting, switchKey, noteKey }) => (
          <div key={id} className="flex min-w-0 items-center justify-between gap-[var(--space-3)]">
            {/* The note shows on hover and is read with the switch, so it is
                not mouse-only. */}
            <span className="min-w-0 truncate text-sm text-[var(--text)]" title={t(noteKey)}>
              {t(PAGE_TITLE_KEYS[id])}
            </span>
            <span id={`${noteId}-${id}`} className="sr-only">
              {t(noteKey)}
            </span>
            <Toggle
              checked={settings[setting]}
              ariaLabel={t(switchKey)}
              ariaDescribedBy={`${noteId}-${id}`}
              onChange={(checked) => updateSettings({ [setting]: checked })}
            />
          </div>
        ))}
      </div>
      <div className="mt-[var(--space-2)] flex items-center justify-between gap-[var(--space-3)]">
        <div className="min-w-0">
          <p className="text-sm text-[var(--text)]">{t('settings.pages.doNotDisturb.short')}</p>
          <p id={`${noteId}-dnd`} className="text-xs text-[var(--text-dim)]">
            {t('settings.pages.doNotDisturb.description')}
          </p>
        </div>
        <Toggle
          checked={settings.showSidebarDoNotDisturb}
          ariaLabel={t('settings.pages.doNotDisturb.label')}
          ariaDescribedBy={`${noteId}-dnd`}
          onChange={(checked) => updateSettings({ showSidebarDoNotDisturb: checked })}
        />
      </div>
    </div>
  )
}

/** Every alert in one card (as in the welcome setup), so the page still fits
 *  the 900x670 window. Who alerts you covers the friend alerts right under it;
 *  the divider sets off the alerts it never limits. Picked friends are chosen
 *  in each friend's details panel; the list behind Show lets the user review
 *  and remove them. */
function AlertsCard(): React.JSX.Element {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s.settings)
  const scope = settings.friendAlertScope
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const vrchat = useAlertPicks('vrchat').picked.size
  const chilloutvr = useAlertPicks('chilloutvr').picked.size
  const [showList, setShowList] = useState(false)
  const alertSwitch = (alert: (typeof ALERT_SWITCHES)[number]): React.JSX.Element => (
    <SwitchRow
      key={alert.setting}
      label={t(alert.labelKey)}
      description={t(alert.noteKey)}
      ariaLabel={t(alert.ariaKey)}
      checked={settings[alert.setting]}
      onChange={(checked) => updateSettings({ [alert.setting]: checked })}
    />
  )
  return (
    <>
      <div className="setting-card">
        {/* Picked friends swaps the explanation for each platform's count
            and Show, so the page still fits the 900x670 window. */}
        <SettingRow
          label={t('settings.notifications.scope.label')}
          description={
            scope === 'picked' ? (
              <>
                <span>
                  {t('settings.notifications.picked.description', { vrchat, chilloutvr })}
                </span>{' '}
                <button
                  type="button"
                  onClick={() => setShowList(true)}
                  aria-label={t('settings.notifications.picked.showAria')}
                  className={NOTE_BUTTON}
                >
                  {t('settings.notifications.picked.show')}
                </button>
              </>
            ) : (
              t('settings.notifications.scope.description')
            )
          }
        >
          <SegmentedControl<FriendAlertScope>
            values={FRIEND_ALERT_SCOPES}
            active={scope}
            labelKeys={FRIEND_ALERT_SCOPE_LABEL_KEYS}
            ariaLabel={t('settings.notifications.scope.aria')}
            onChange={(value) => updateSettings({ friendAlertScope: value })}
          />
        </SettingRow>
        <div className="mt-[var(--space-2)] grid gap-[var(--space-2)]">
          {ALERT_SWITCHES.filter((alert) => alert.group === 'friend').map(alertSwitch)}
        </div>
        <div className="setting-children">
          {ALERT_SWITCHES.filter((alert) => alert.group !== 'friend').map(alertSwitch)}
        </div>
      </div>
      {showList && <PickedFriendsDialog onClose={() => setShowList(false)} />}
    </>
  )
}

const VR_ALERT_DURATION_LABEL_KEYS: Record<VrAlertDuration, string> = {
  short: 'settings.vrAlerts.duration.short',
  medium: 'settings.vrAlerts.duration.medium',
  long: 'settings.vrAlerts.duration.long'
}

type VrAlertTest = 'idle' | 'sending' | 'sent' | 'failed'

const VR_ALERT_TEST_KEYS: Record<Exclude<VrAlertTest, 'idle'>, string> = {
  sending: 'settings.vrAlerts.test.sending',
  sent: 'settings.vrAlerts.test.sent',
  failed: 'settings.vrAlerts.test.failed'
}

/** The alerts switched on above, also in the VR headset through XSOverlay
 *  (owner, 2026-10-31). Same words and switches for both platforms; main sends
 *  them to this computer only. Time on screen and a test sit under the switch. */
function VrAlertsCard(): React.JSX.Element {
  const { t } = useTranslation()
  const on = useSettingsStore((s) => s.settings.vrOverlayAlerts)
  const duration = useSettingsStore((s) => s.settings.vrOverlayAlertDuration)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const [test, setTest] = useState<VrAlertTest>('idle')
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (resetTimer.current !== null) clearTimeout(resetTimer.current)
    }
  }, [])
  const sendTest = (): void => {
    if (test === 'sending') return
    if (resetTimer.current !== null) clearTimeout(resetTimer.current)
    setTest('sending')
    const settle = (result: VrAlertTest): void => {
      if (!mounted.current) return
      setTest(result)
      resetTimer.current = setTimeout(() => setTest('idle'), 6_000)
    }
    const sending = window.vrx?.testVrAlert?.()
    if (!sending) {
      settle('failed')
      return
    }
    sending.then(
      (result) => settle(result.ok ? 'sent' : 'failed'),
      () => settle('failed')
    )
  }
  return (
    <SettingCard
      expanded={on}
      parent={
        <SwitchRow
          label={t('settings.vrAlerts.label')}
          description={t('settings.vrAlerts.description')}
          ariaLabel={t('settings.vrAlerts.aria')}
          checked={on}
          onChange={(checked) => updateSettings({ vrOverlayAlerts: checked })}
        />
      }
    >
      {/* The result takes the explanation's place for a few seconds. The
          button stays put so keyboard focus stays on it, and only the
          result is announced. */}
      <SettingRow
        label={t('settings.vrAlerts.duration.label')}
        description={
          <>
            {test === 'idle' && <span>{t('settings.vrAlerts.duration.description')}</span>}
            <span role="status" aria-live="polite">
              {test === 'idle' ? '' : t(VR_ALERT_TEST_KEYS[test])}
            </span>{' '}
            <button
              type="button"
              onClick={sendTest}
              aria-disabled={test === 'sending'}
              className={NOTE_BUTTON}
            >
              {t('settings.vrAlerts.test.send')}
            </button>
          </>
        }
      >
        <SegmentedControl<VrAlertDuration>
          values={VR_ALERT_DURATIONS}
          active={duration}
          labelKeys={VR_ALERT_DURATION_LABEL_KEYS}
          ariaLabel={t('settings.vrAlerts.duration.aria')}
          onChange={(value) => updateSettings({ vrOverlayAlertDuration: value })}
        />
      </SettingRow>
    </SettingCard>
  )
}

const UPDATE_CHANNEL_LABEL_KEYS: Record<UpdateChannel, string> = {
  stable: 'updater.settings.channel.stable',
  beta: 'updater.settings.channel.beta',
  dev: 'updater.settings.channel.dev'
}

function UpdaterSettingsRow(): React.JSX.Element {
  const { t } = useTranslation()
  const noteId = useId()
  const { state, check, download, install, actionFailed } = useUpdater()
  const autoUpdate = useSettingsStore((s) => s.settings.autoUpdate)
  const updateChannel = useSettingsStore((s) => s.settings.updateChannel)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  // Set once a check pressed here has answered, until the next press.
  const [checkedHere, setCheckedHere] = useState(false)

  const handleButtonClick = (): void => {
    if (state.state === 'checking' || state.state === 'downloading') return
    setCheckedHere(false)
    if (state.state === 'unsupported') {
      void window.vrx?.openUrl({ url: releasesUrlFor(__APP_VERSION__) })
      return
    }
    if (state.state === 'update-available') {
      void download()
      return
    }
    if (state.state === 'downloaded') {
      void install()
      return
    }
    void check().then(() => setCheckedHere(true))
  }

  const isChecking = state.state === 'checking'
  const isDownloading = state.state === 'downloading'
  const isDownloaded = state.state === 'downloaded'
  const isUnsupported = state.state === 'unsupported'
  const isUpdateAvailable = state.state === 'update-available'
  // The check found nothing newer: say so, or the press looks like it did nothing.
  const upToDate = checkedHere && state.state === 'idle' && state.failure == null && !actionFailed

  const buttonLabel = isUnsupported
    ? t('updater.settings.releases')
    : isChecking
      ? t('updater.settings.checking')
      : isUpdateAvailable
        ? t('updater.settings.updateTo', { version: state.availableVersion ?? '' })
        : isDownloading
          ? state.progressPercent > 0
            ? t('updater.settings.downloading', { percent: state.progressPercent })
            : t('updater.settings.downloadingIndeterminate')
          : isDownloaded
            ? t('updater.settings.restart')
            : t('updater.settings.check')

  const buttonIcon = isUnsupported ? (
    <IconExternalLink />
  ) : isChecking || isDownloading ? (
    <IconSpinner />
  ) : isDownloaded ? (
    <IconRestart />
  ) : (
    <IconDownload />
  )

  return (
    <div className="setting-card grid gap-[var(--space-2)]">
      <SettingText
        label={t('updater.settings.label')}
        description={t('updater.settings.description')}
        descriptionId={noteId}
        more={
          <>
            {isUnsupported && <p className={NOTE}>{t('updater.settings.unsupportedNote')}</p>}
            {actionFailed && (
              <p role="alert" className={NOTE}>
                {t('updater.settings.actionFailed')}
              </p>
            )}
            {state.failure != null && (
              <p role="alert" className={NOTE}>
                {t(UPDATER_FAILURE_KEYS[state.failure])}
              </p>
            )}
            <p role="status" className={NOTE}>
              {t(upToDate ? 'updater.settings.upToDate' : 'updater.settings.currentVersion', {
                version: state.currentVersion
              })}
            </p>
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-end gap-[var(--space-2)]">
        {/* A build that cannot update itself has nothing for these to change. */}
        <SegmentedControl
          values={UPDATE_CHANNELS}
          active={updateChannel}
          labelKeys={UPDATE_CHANNEL_LABEL_KEYS}
          ariaLabel={t('updater.settings.channel.aria')}
          onChange={(value) => updateSettings({ updateChannel: value })}
          disabled={isUnsupported}
        />
        <Toggle
          checked={autoUpdate}
          ariaLabel={t('updater.settings.label')}
          ariaDescribedBy={noteId}
          onChange={(checked) => updateSettings({ autoUpdate: checked })}
          disabled={isUnsupported}
        />
        <button
          type="button"
          onClick={handleButtonClick}
          // aria-disabled keeps keyboard focus on the button while it works.
          aria-disabled={isChecking || isDownloading || undefined}
          className={SETTINGS_BUTTON}
        >
          {buttonIcon}
          {buttonLabel}
        </button>
      </div>
    </div>
  )
}

/** A row whose button asks main to open something, and says so when it can't. */
function OpenRow({
  label,
  description,
  error,
  button,
  open
}: {
  label: string
  description: string
  error: string
  button: React.ReactNode
  open: () => Promise<unknown> | undefined
}): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  const press = (): void => {
    setFailed(false)
    const opening = open()
    if (!opening) {
      setFailed(true)
      return
    }
    opening.catch(() => setFailed(true))
  }
  return (
    <SettingRow
      card
      label={label}
      description={description}
      more={
        failed && (
          <p role="alert" className={NOTE}>
            {error}
          </p>
        )
      }
    >
      <button type="button" onClick={press} className={SETTINGS_BUTTON}>
        {button}
      </button>
    </SettingRow>
  )
}

const LEGAL_SECTIONS = [
  {
    title: 'settings.legal.officialTitle',
    body: ['settings.legal.independent', 'settings.legal.vrchat', 'settings.legal.chilloutvr']
  },
  { title: 'settings.legal.helpTitle', body: ['settings.legal.support'], report: true },
  { title: 'settings.legal.termsTitle', body: ['settings.legal.terms'] },
  { title: 'settings.legal.privacyTitle', body: ['settings.legal.privacy'] },
  { title: 'settings.legal.licenseTitle', body: ['settings.legal.license'] }
] as const

/**
 * Performance (owner, 2026-11-25): the old category, now a disclosure on
 * About. Closed by default. Readings update only while it is open.
 */
function PerformanceSettingsRow(): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  // The readings open at the bottom of About. Bring them to the top of the
  // settings scroller once the disclosure has its height.
  useEffect(() => {
    if (!open) return
    const reveal = (): void => {
      const panel = document.getElementById(panelId)
      const scroller = panel?.closest('main')
      if (panel === null || !(scroller instanceof HTMLElement)) return
      const delta = panel.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      if (delta > 8) scroller.scrollTop += delta
    }
    reveal()
    const timer = window.setTimeout(reveal, 240)
    return () => window.clearTimeout(timer)
  }, [open, panelId])
  return (
    <SettingCard
      // About has no room for another full card at 900×670. One line, with the
      // tighter vertical padding, keeps this closed row on screen.
      className="py-[var(--space-0-5)]"
      expanded={open}
      parent={
        <div className="setting-row">
          <p className="flex min-w-0 items-baseline gap-x-[var(--space-2)]">
            <span className="shrink-0 text-sm font-medium text-[var(--text)]">
              {t('settings.performance.heading')}
            </span>
            <span className="truncate text-xs text-[var(--text-dim)]">
              {t('settings.performance.summary')}
            </span>
          </p>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
            className={SETTINGS_BUTTON}
          >
            {t(open ? 'settings.performance.hide' : 'settings.performance.show')}
          </button>
        </div>
      }
    >
      <div id={panelId} className="grid gap-[var(--space-2)]">
        <PerformanceSettings active={open} />
      </div>
    </SettingCard>
  )
}

/**
 * Legal (owner, 2026-10-23): closed by default, opens in place. Carries
 * ChilloutVR's required sentence word for word and a matching VRChat one
 * (docs/api-policy.md); the short notice elsewhere stays one line.
 */
function LegalSettingsRow(): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <SettingCard
      expanded={open}
      parent={
        <SettingRow label={t('settings.legal.label')} description={t('settings.legal.description')}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
            className={SETTINGS_BUTTON}
          >
            {t(open ? 'settings.legal.hide' : 'settings.legal.show')}
          </button>
        </SettingRow>
      }
    >
      <div id={panelId} className="grid gap-[var(--space-3)]">
        {LEGAL_SECTIONS.map((section) => (
          <div key={section.title}>
            <h3 className="text-xs font-semibold text-[var(--text)]">{t(section.title)}</h3>
            {section.body.map((key) => (
              <p key={key} className={NOTE}>
                {t(key)}
              </p>
            ))}
            {'report' in section && (
              <button
                type="button"
                onClick={() => void window.vrx?.openUrl({ url: ISSUES_URL })}
                className={`${SETTINGS_BUTTON} mt-[var(--space-2)]`}
              >
                {t('settings.legal.report')}
                <IconExternalLink />
              </button>
            )}
          </div>
        ))}
      </div>
    </SettingCard>
  )
}

/**
 * Background picture (owner, 2026-10-26). The picker (shared with the welcome
 * setup) owns choosing and removing; the fade choice appears once a picture
 * is set.
 */
function BackgroundPictureCard(): React.JSX.Element {
  const { t } = useTranslation()
  const picker = useBackgroundPicturePicker()
  const fade = useSettingsStore((s) => s.settings.backgroundPictureFade)
  const updateSettings = useSettingsStore((s) => s.updateSettings)

  return (
    <SettingCard
      expanded={picker.dataUrl !== null}
      parent={
        // The buttons keep to one line and a warning runs the card's full
        // width, so a picture's note costs one short line, not two.
        <>
          <SettingRow
            label={t('settings.backgroundPicture.label')}
            description={t('settings.backgroundPicture.description')}
          >
            <BackgroundPictureControls picker={picker} />
          </SettingRow>
          <BackgroundPictureMessage picker={picker} />
        </>
      }
    >
      <SettingRow
        label={t('settings.backgroundPicture.fade.label')}
        description={t('settings.backgroundPicture.fade.description')}
      >
        <SegmentedControl
          values={BACKGROUND_PICTURE_FADES}
          active={fade}
          labelKeys={PICTURE_FADE_LABEL_KEYS}
          ariaLabel={t('settings.backgroundPicture.fade.aria')}
          onChange={(value) => updateSettings({ backgroundPictureFade: value })}
        />
      </SettingRow>
    </SettingCard>
  )
}

/** Category pages with compact cards and retained dependent preferences. */
export default function SettingsView(): React.JSX.Element {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s.settings)
  const updateSettings = useSettingsStore((s) => s.updateSettings)
  const loginItemProblem = useLoginItemProblem(settings.startWithComputer)
  // Category mini-pages (VRX-186): one page at a time — Settings never scrolls
  // (§8 no-scroll rule: control surfaces don't scroll, feeds do). The category
  // nav lives in the TopBar's contextual slot (the ONLY selector — no in-panel
  // duplicate, owner rule). Session state, deliberately not persisted.
  const category = useUiStore((s) => s.settingsCategory)

  return (
    <div className="glass glass-panel settings-panel p-[var(--space-2)]">
      <div className="relative">
        {/* ── Appearance page ── */}
        {category === 'appearance' && (
          <section className="settings-cards" aria-labelledby="settings-appearance-heading">
            {/* sr-only: the TopBar category nav shows this label visually — a
                visible duplicate reads twice (owner + advisor, VRX-186); the
                heading stays for the section landmark/outline. */}
            <h2 id="settings-appearance-heading" className="sr-only">
              {t('settings.appearance.heading')}
            </h2>

            {/* Theme row */}
            <SettingRow
              card
              label={t('settings.theme.label')}
              description={t('settings.theme.description')}
            >
              <SegmentedControl
                values={THEMES}
                active={settings.theme}
                labelKeys={THEME_LABEL_KEYS}
                ariaLabel={t('settings.theme.aria')}
                onChange={(value) => updateSettings({ theme: value })}
              />
            </SettingRow>

            {/* Background-glow row (owner-ratified 2026-07-17) */}
            <SettingRow
              card
              label={t('settings.backgroundGlow.label')}
              description={t('settings.backgroundGlow.description')}
            >
              <SegmentedControl
                values={BACKGROUND_GLOWS}
                active={settings.backgroundGlow}
                labelKeys={GLOW_LABEL_KEYS}
                ariaLabel={t('settings.backgroundGlow.aria')}
                onChange={(value) => updateSettings({ backgroundGlow: value })}
              />
            </SettingRow>

            <BackgroundPictureCard />

            {/* Instance-labels row (VRX-183) */}
            <SettingRow
              card
              label={t('settings.labelScheme.label')}
              description={t('settings.labelScheme.description')}
            >
              <SegmentedControl
                values={LABEL_SCHEMES}
                active={settings.labelScheme}
                labelKeys={SCHEME_LABEL_KEYS}
                ariaLabel={t('settings.labelScheme.aria')}
                onChange={(value) => updateSettings({ labelScheme: value })}
              />
            </SettingRow>
            {/* Every optional page switch (owner, 2026-10-20, 2026-10-27 and
                2026-10-31) sits at the bottom of Appearance in one compact
                grid, in sidebar order, so they are all in one place and every
                Settings page still fits the 900x670 window. Hiding a page
                keeps its alerts; each switch's longer note is its label's
                tooltip. */}
            <SidebarPagesCard />
          </section>
        )}

        {category === 'dashboard' && (
          <section className="settings-cards" aria-labelledby="settings-dashboard-heading">
            <h2 id="settings-dashboard-heading" className="sr-only">
              {t('settings.dashboard.heading')}
            </h2>
            {/* Hide empty sections (owner, 2026-10-27): the whole Dashboard
                shifts to what has something to show. */}
            <SwitchRow
              card
              label={t('settings.dashboard.hideEmpty.label')}
              description={t('settings.dashboard.hideEmpty.description')}
              checked={settings.dashboardHideEmpty}
              onChange={(checked) => updateSettings({ dashboardHideEmpty: checked })}
            />
            {/* "Playing now" under the stat cards (owner, 2026-10-31). */}
            <SwitchRow
              card
              label={t('settings.dashboard.playersOnline.label')}
              description={t('settings.dashboard.playersOnline.description')}
              checked={settings.dashboardPlayersOnline}
              onChange={(checked) => updateSettings({ dashboardPlayersOnline: checked })}
            />
            {/* Every section's place and On/Off (owner, 2026-10-27). Hiding
                one keeps its page and alerts. */}
            <DashboardSectionsCard />
            {/* Hot-instance threshold (VRX-78) — its own row so it keeps working
                when the Dashboard section is off. Also quick-adjustable on the
                Dashboard and the Hot Instances page; all write the same setting. */}
            <SettingRow
              card
              label={t('settings.hotThreshold.label')}
              description={t('settings.hotThreshold.description')}
            >
              <NumberStepper
                value={settings.hotInstanceThreshold}
                min={HOT_INSTANCE_THRESHOLD_MIN}
                max={HOT_INSTANCE_THRESHOLD_MAX}
                onChange={(next) => updateSettings({ hotInstanceThreshold: next })}
                ariaLabel={t('settings.hotThreshold.aria')}
              />
            </SettingRow>
          </section>
        )}

        {/* ── Behavior page (VRX-231: renamed from the 'dashboard' category;
            session-only key, nothing persisted) ── */}
        {category === 'behavior' && (
          <section className="settings-cards" aria-labelledby="settings-behavior-heading">
            <h2 id="settings-behavior-heading" className="sr-only">
              {t('settings.behavior.heading')}
            </h2>

            {/* Drawer-opener row (VRX-228, moved here from Appearance in
                VRX-231): whole-card pointer opener (default, owner ruling
                2026-07-27) vs the VRX-225 avatar-only behavior. The avatar
                button stays the semantic/keyboard opener either way. */}
            <SettingRow
              card
              label={t('settings.drawerOpener.label')}
              description={t('settings.drawerOpener.description')}
            >
              <SegmentedControl
                values={DRAWER_OPENERS}
                active={settings.drawerOpener}
                labelKeys={OPENER_LABEL_KEYS}
                ariaLabel={t('settings.drawerOpener.aria')}
                onChange={(value) => updateSettings({ drawerOpener: value })}
              />
            </SettingRow>

            {/* What VRX keeps on the user's own accounts, as VRCX and CVRX do
                (owner, 2026-11-01): friend notes (off keeps them on this
                computer) and favorites (off keeps stars in VRX only). One card
                with a divider keeps Behavior inside the 900x670 window. */}
            <div className="setting-card">
              <SwitchRow
                label={t('settings.saveNotesToAccounts.label')}
                description={t('settings.saveNotesToAccounts.description')}
                ariaLabel={t('settings.saveNotesToAccounts.aria')}
                checked={settings.saveNotesToAccounts}
                onChange={(checked) => updateSettings({ saveNotesToAccounts: checked })}
              />
              <div className="setting-children">
                <SwitchRow
                  label={t('settings.useGameFavorites.label')}
                  description={t('settings.useGameFavorites.description')}
                  ariaLabel={t('settings.useGameFavorites.aria')}
                  checked={settings.useGameFavorites}
                  onChange={(checked) => updateSettings({ useGameFavorites: checked })}
                />
              </div>
            </div>

            {/* Friends background-reconcile row (VRX-77, moved here from
                Appearance in VRX-231) */}
            <SettingRow
              card
              label={t('settings.reconcileInterval.label')}
              description={t('settings.reconcileInterval.note')}
            >
              <SegmentedControl
                values={RECONCILE_INTERVALS}
                active={settings.reconcileInterval}
                labelKeys={RECONCILE_LABEL_KEYS}
                ariaLabel={t('settings.reconcileInterval.aria')}
                onChange={(value) => updateSettings({ reconcileInterval: value })}
              />
            </SettingRow>

            <SettingCard
              expanded={settings.allowJoinInstances}
              parent={
                <SwitchRow
                  label={t('settings.allowJoinInstances.label')}
                  description={t('settings.allowJoinInstances.description')}
                  ariaLabel={t('settings.allowJoinInstances.aria')}
                  checked={settings.allowJoinInstances}
                  onChange={(checked) => updateSettings({ allowJoinInstances: checked })}
                />
              }
            >
              <SwitchRow
                label={t('settings.confirmJoin.label')}
                description={t('settings.confirmJoin.description')}
                ariaLabel={t('settings.confirmJoin.aria')}
                checked={settings.confirmJoin}
                onChange={(checked) => updateSettings({ confirmJoin: checked })}
              />

              <SettingRow
                label={t('settings.joinMode.label')}
                description={t('settings.joinMode.description')}
              >
                <SegmentedControl
                  values={JOIN_MODE_DISPLAY}
                  active={settings.joinMode}
                  labelKeys={JOIN_MODE_LABEL_KEYS}
                  ariaLabel={t('settings.joinMode.aria')}
                  onChange={(value) => updateSettings({ joinMode: value })}
                />
              </SettingRow>

              <SettingRow
                label={t('settings.openGameJoin.label')}
                description={t('settings.openGameJoin.description')}
              >
                <SegmentedControl
                  values={OPEN_GAME_CHOICES}
                  active={settings.joinOpenGame ? settings.vrchatOpenGameJoin : 'off'}
                  labelKeys={OPEN_GAME_LABEL_KEYS}
                  ariaLabel={t('settings.openGameJoin.aria')}
                  onChange={(value) =>
                    updateSettings(
                      value === 'off'
                        ? { joinOpenGame: false }
                        : { joinOpenGame: true, vrchatOpenGameJoin: value }
                    )
                  }
                />
              </SettingRow>
            </SettingCard>
          </section>
        )}

        {/* ── Notifications page (VRX-84) ── */}
        {category === 'notifications' && (
          <section className="settings-cards" aria-labelledby="settings-notifications-heading">
            <h2 id="settings-notifications-heading" className="sr-only">
              {t('settings.notifications.heading')}
            </h2>

            <DoNotDisturbCard />

            <AlertsCard />

            {/* Alerts in VR (owner, 2026-10-31): the alerts above, also in
                the headset through XSOverlay. */}
            <VrAlertsCard />
          </section>
        )}

        {/* ── Accounts page (VRX-37) ── */}
        {category === 'accounts' && (
          <section className="settings-cards" aria-labelledby="settings-accounts-heading">
            <h2 id="settings-accounts-heading" className="sr-only">
              {t('settings.accounts.heading')}
            </h2>

            <div className="grid grid-cols-2 gap-[var(--space-6)]">
              <AccountCard platform="vrchat" profileEditing />
              <AccountCard platform="chilloutvr" profileEditing />
            </div>
            <ExportDataRow />
            <AutoBackupCard />
            <p className="text-xs text-[var(--text-dim)]">{t('shell.unofficialNotice')}</p>
          </section>
        )}

        {/* ── About page: the app's own upkeep (version, updates, setup, bug reports, logs). Moved
            out of Behavior so every page fits the default window (§8). ── */}
        {category === 'about' && (
          <section className="settings-cards" aria-labelledby="settings-about-heading">
            <h2 id="settings-about-heading" className="sr-only">
              {t('settings.about.heading')}
            </h2>
            {/* Automatic updates row (VRX-113) */}
            <UpdaterSettingsRow />
            {/* Start with your computer (owner, 2026-11-11): one row for both
                choices. It sits here with updates, the other thing VRX does
                on its own, because Behavior has no room left at 900x670.
                Main mirrors it to the operating system. When the computer
                does not match what was picked, that takes the description's
                place, so the card never grows past two lines. */}
            <SettingRow
              card
              label={t('settings.startWithComputer.label')}
              description={
                loginItemProblem === null ? t('settings.startWithComputer.description') : undefined
              }
              more={
                <p
                  role="status"
                  data-login-item-problem={loginItemProblem ?? ''}
                  className="mt-[var(--space-0-5)] text-xs text-[var(--error)] empty:hidden"
                >
                  {loginItemProblem !== null ? t(LOGIN_ITEM_PROBLEM_KEYS[loginItemProblem]) : null}
                </p>
              }
            >
              <SegmentedControl
                values={START_WITH_COMPUTER}
                active={settings.startWithComputer}
                labelKeys={START_WITH_COMPUTER_LABEL_KEYS}
                ariaLabel={t('settings.startWithComputer.aria')}
                onChange={(value) => updateSettings({ startWithComputer: value })}
              />
            </SettingRow>
            {/* Welcome setup again (owner, 2026-10-20; moved here from
                Appearance): the wizard replaces the shell until it is finished
                or skipped; nothing else changes. */}
            <SettingRow
              card
              label={t('settings.setup.label')}
              description={t('settings.setup.description')}
            >
              <button
                type="button"
                onClick={() => updateSettings({ setupPending: true })}
                className={SETTINGS_BUTTON}
              >
                {t('settings.setup.run')}
              </button>
            </SettingRow>
            {/* Opens GitHub's bug report form in the browser (owner, 2026-10-28).
                Main builds the link and fills in only the version, install type
                and system; the renderer sends nothing. */}
            <OpenRow
              label={t('settings.bugReport.label')}
              description={t('settings.bugReport.description')}
              error={t('settings.bugReport.error')}
              button={
                <>
                  {t('settings.bugReport.open')}
                  <IconExternalLink />
                </>
              }
              open={() => window.vrx?.openBugReport?.()}
            />
            {/* Main opens its own log folder; the path never crosses the bridge. */}
            <OpenRow
              label={t('settings.logs.label')}
              description={t('settings.logs.description')}
              error={t('settings.logs.error')}
              button={t('settings.logs.open')}
              open={() => window.vrx?.openLogsFolder?.()}
            />
            <LegalSettingsRow />
            <PerformanceSettingsRow />
          </section>
        )}
      </div>
    </div>
  )
}
