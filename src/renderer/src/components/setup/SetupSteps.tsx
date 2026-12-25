import { forwardRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { AuthState, Platform, Theme } from '@shared/types'
import {
  BACKGROUND_GLOWS,
  DASHBOARD_SECTION_ORDERS,
  LABEL_SCHEMES,
  SIDEBAR_PAGES
} from '@shared/types'
import {
  dashboardLayoutPatch,
  dashboardSectionsFromLayout,
  withDashboardLayoutOrder
} from '@shared/dashboardLayout'
import type { Settings } from '@shared/settings'
import { useSettingsStore } from '../../stores/settings'
import { SECTION_SETTINGS } from '../../utils/dashboardSections'
import { focusRadioSibling, segArrowTarget } from '../../utils/segmented'
import AccountCard from '../AccountCard'
import SegmentedControl from '../SegmentedControl'
import { SettingRow, SwitchRow } from '../SettingRow'
import { PageIcon } from '../NavIcons'
import { isPageShown, OPTIONAL_PAGES, PAGE_TITLE_KEYS } from '../../utils/pages'
import { ALERT_SWITCHES, GLOW_LABEL_KEYS, SCHEME_LABEL_KEYS } from '../../utils/settingLabels'
import { BackgroundPictureControls, BackgroundPictureMessage } from '../BackgroundPicturePicker'
import { useBackgroundPicturePicker } from '../../hooks/useBackgroundPicturePicker'
import FinePrint from '../FinePrint'
import { useAppBackground } from '../../queries/appBackground'
import { SECONDARY_BUTTON, SETUP_PLATFORMS } from './setupModel'

/**
 * The questions the welcome setup asks (owner, 2026-10-20). Each step edits the
 * real settings directly, so every choice applies the moment it is made and
 * leaving setup early keeps whatever was already picked.
 */

const PLATFORM_LABEL_KEYS: Record<Platform, string> = {
  vrchat: 'settings.accounts.vrchat.label',
  chilloutvr: 'settings.accounts.chilloutvr.label'
}

const ORDER_LABEL_KEYS = {
  'popular-first': 'settings.dashboard.order.popularFirst',
  'hot-first': 'settings.dashboard.order.hotFirst'
} as const

const StepHeading = forwardRef<
  HTMLHeadingElement,
  { title: string; lead?: string; centered?: boolean; leadLive?: boolean }
>(function StepHeading({ title, lead, centered = false, leadLive = false }, ref) {
  return (
    <div className={centered ? 'text-center' : undefined}>
      {/* Focus lands here on every step change so screen readers announce it.
          The setup has no top bar, so each step's title is the page's heading,
          in the page title's type (DESIGN.md §7: 25 px extra bold). */}
      <h1
        ref={ref}
        id="setup-step-title"
        tabIndex={-1}
        className="text-[25px] font-extrabold leading-[1.2] text-[var(--text)] text-balance focus:outline-none"
      >
        {title}
      </h1>
      {lead && (
        <p
          role={leadLive ? 'status' : undefined}
          className={`mt-[var(--space-1)] text-[13px] leading-[1.45] text-[var(--text-dim)]${centered ? ' mx-auto max-w-[44ch] text-balance' : ''}`}
        >
          {lead}
        </p>
      )}
    </div>
  )
})

function RowIcon({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="glass-chip grid h-[32px] w-[32px] flex-none place-items-center rounded-[10px] border border-[var(--border)] bg-[var(--control-fill)] text-[var(--text)]">
      {children}
    </span>
  )
}

/** One card of rows, a little roomier than in Settings. */
function Card({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="setting-card grid gap-[var(--space-2)] py-[10px]">{children}</div>
}

const FINE_PRINT = 'text-[11.5px] leading-[1.45] text-[var(--text-dim)]'

// ─── Welcome ─────────────────────────────────────────────────────────────────

export const WelcomeStep = forwardRef<HTMLHeadingElement>(function WelcomeStep(_props, ref) {
  const { t } = useTranslation()
  const lines = [
    ['friends', 'setup.welcome.friends.title', 'setup.welcome.friends.body'],
    ['hot', 'setup.welcome.hot.title', 'setup.welcome.hot.body'],
    ['explore', 'setup.welcome.explore.title', 'setup.welcome.explore.body']
  ] as const
  return (
    <div className="flex flex-col items-center gap-[var(--space-3)] pt-[var(--space-2)]">
      {/* Brand mark (DESIGN.md §1: per-letter spans, VT323, platform colors) */}
      <div
        className="inline-flex font-mono text-[64px] leading-none tracking-[2px]"
        role="img"
        aria-label="VRX"
      >
        <span style={{ color: 'var(--vrc)' }}>V</span>
        <span style={{ color: 'var(--bridge)' }}>R</span>
        <span style={{ color: 'var(--cvr)' }}>X</span>
      </div>
      <StepHeading
        ref={ref}
        centered
        title={t('setup.welcome.title')}
        lead={t('setup.welcome.lead')}
      />
      <ul className="my-[var(--space-2)] grid w-full max-w-[420px] gap-[var(--space-2)]">
        {lines.map(([page, titleKey, bodyKey]) => (
          <li key={page} className="setting-card flex items-center gap-[var(--space-3)] py-[10px]">
            <RowIcon>
              <PageIcon page={page} />
            </RowIcon>
            <span className="flex min-w-0 flex-col">
              <span className="text-[13.5px] font-semibold text-[var(--text)]">{t(titleKey)}</span>
              <span className="text-[12.5px] text-[var(--text-dim)]">{t(bodyKey)}</span>
            </span>
          </li>
        ))}
      </ul>
      {/* One line; the full legal text lives in Settings → About → Legal
          (docs/api-policy.md). */}
      <p className={`${FINE_PRINT} max-w-[52ch] text-center text-balance`}>
        {t('shell.unofficialNotice')}
      </p>
    </div>
  )
})

// ─── Sign in ─────────────────────────────────────────────────────────────────

export const SignInStep = forwardRef<HTMLHeadingElement, { skipping: boolean; readyCount: number }>(
  function SignInStep({ skipping, readyCount }, ref) {
    const { t } = useTranslation()
    // The lead doubles as the live status, so the step fits without scrolling
    // once both cards carry the "sign-in from this PC" button.
    const lead =
      readyCount === 0
        ? t(skipping ? 'setup.signin.skipLead' : 'setup.signin.lead')
        : readyCount === 1
          ? t('setup.signin.one')
          : t('setup.signin.both')
    return (
      <div className="flex flex-col gap-[var(--space-3)]">
        <StepHeading ref={ref} title={t('setup.signin.title')} lead={lead} leadLive />
        {/* The same cards as Settings → Accounts: equal size, side by side. */}
        <div className="grid grid-cols-2 gap-[var(--space-3)]">
          {SETUP_PLATFORMS.map((platform) => (
            <AccountCard key={platform} platform={platform} />
          ))}
        </div>
        <FinePrint summary={t('setup.signin.storage')} full={t('setup.signin.storageFull')} />
      </div>
    )
  }
)

// ─── Pages ───────────────────────────────────────────────────────────────────

export const PagesStep = forwardRef<HTMLHeadingElement>(function PagesStep(_props, ref) {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.updateSettings)
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <StepHeading ref={ref} title={t('setup.pages.title')} lead={t('setup.pages.lead')} />
      {/* One card like the Alerts step, so all six pages fit without scrolling. */}
      <Card>
        {OPTIONAL_PAGES.map(({ id, setting, switchKey, setupNoteKey }) => (
          <div key={id} className="flex items-center gap-[var(--space-3)]">
            <RowIcon>
              <PageIcon page={id} />
            </RowIcon>
            <div className="min-w-0 flex-1">
              <SwitchRow
                label={t(PAGE_TITLE_KEYS[id])}
                description={t(setupNoteKey)}
                ariaLabel={t(switchKey)}
                checked={settings[setting]}
                onChange={(checked) => update({ [setting]: checked })}
              />
            </div>
          </div>
        ))}
      </Card>
    </div>
  )
})

// ─── Dashboard ───────────────────────────────────────────────────────────────

export const DashboardStep = forwardRef<HTMLHeadingElement>(function DashboardStep(_props, ref) {
  const { t } = useTranslation()
  const popular = useSettingsStore((s) => s.settings.dashboardPopularNow)
  const hot = useSettingsStore((s) => s.settings.hotInstancesEnabled)
  const order = useSettingsStore((s) => s.settings.dashboardSectionOrder)
  const layout = useSettingsStore((s) => s.settings.dashboardLayout)
  const update = useSettingsStore((s) => s.updateSettings)
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <StepHeading ref={ref} title={t('setup.dashboard.title')} lead={t('setup.dashboard.lead')} />
      <div className="settings-cards">
        <Card>
          <SwitchRow
            label={t('settings.dashboard.popular.label')}
            description={t('setup.dashboard.popular')}
            ariaLabel={t('setup.dashboard.popularAria')}
            checked={popular}
            onChange={(checked) => update({ dashboardPopularNow: checked })}
          />
        </Card>
        <Card>
          <SwitchRow
            label={t('settings.dashboard.hot.label')}
            description={t('setup.dashboard.hot')}
            ariaLabel={t('setup.dashboard.hotAria')}
            checked={hot}
            onChange={(checked) => update({ hotInstancesEnabled: checked })}
          />
        </Card>
        {/* The order only matters while both sections show; the saved choice
            is kept either way. */}
        {popular && hot && (
          <Card>
            <SettingRow
              label={t('setup.dashboard.order.label')}
              description={t('setup.dashboard.order.description')}
            >
              <SegmentedControl
                values={DASHBOARD_SECTION_ORDERS}
                active={order}
                labelKeys={ORDER_LABEL_KEYS}
                // Named with the question it shows, so voice control can say it.
                ariaLabel={t('setup.dashboard.order.label')}
                // The Dashboard layout owns the order; swap the two in it.
                onChange={(value) =>
                  update(dashboardLayoutPatch(withDashboardLayoutOrder(layout, value)))
                }
              />
            </SettingRow>
          </Card>
        )}
      </div>
    </div>
  )
})

// ─── Alerts ──────────────────────────────────────────────────────────────────

export const AlertsStep = forwardRef<HTMLHeadingElement>(function AlertsStep(_props, ref) {
  const { t } = useTranslation()
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.updateSettings)
  const allOn = ALERT_SWITCHES.every(({ setting }) => settings[setting])
  const setAll = (on: boolean): void => {
    const patch: Partial<Settings> = {}
    for (const { setting } of ALERT_SWITCHES) patch[setting] = on
    update(patch)
  }
  // Friend alerts share one card and inbox alerts another, so the step fits
  // without scrolling.
  const inbox = ALERT_SWITCHES.filter((alert) => alert.group === 'inbox')
  const friends = ALERT_SWITCHES.filter((alert) => alert.group !== 'inbox')
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <StepHeading ref={ref} title={t('setup.alerts.title')} lead={t('setup.alerts.lead')} />
      <div className="settings-cards">
        {[friends, inbox].map((alerts) => (
          <Card key={alerts[0]?.setting}>
            {alerts.map(({ setting, labelKey, noteKey, ariaKey }) => (
              <SwitchRow
                key={setting}
                label={t(labelKey)}
                description={t(noteKey)}
                ariaLabel={t(ariaKey)}
                checked={settings[setting]}
                onChange={(checked) => update({ [setting]: checked })}
              />
            ))}
          </Card>
        ))}
      </div>
      <div>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setAll(!allOn)}>
          {t(allOn ? 'setup.alerts.allOff' : 'setup.alerts.allOn')}
        </button>
      </div>
    </div>
  )
})

// ─── Look ────────────────────────────────────────────────────────────────────

/** A small picture of each theme. Its colors are fixed on purpose: it shows
 *  the theme you would get, not the one showing now. */
function ThemePicture({ mode }: { mode: 'dark' | 'light' }): React.JSX.Element {
  return (
    <span className={`setup-theme-picture setup-theme-picture-${mode}`} aria-hidden="true">
      <span className="setup-theme-picture-side" />
      <span className="setup-theme-picture-main">
        <span />
        <span />
        <span />
      </span>
    </span>
  )
}

const THEME_CHOICES: ReadonlyArray<[Theme, string]> = [
  ['system', 'setup.look.system'],
  ['dark', 'settings.theme.dark'],
  ['light', 'settings.theme.light']
]

export const LookStep = forwardRef<HTMLHeadingElement>(function LookStep(_props, ref) {
  const { t } = useTranslation()
  const theme = useSettingsStore((s) => s.settings.theme)
  const glow = useSettingsStore((s) => s.settings.backgroundGlow)
  const labelScheme = useSettingsStore((s) => s.settings.labelScheme)
  const update = useSettingsStore((s) => s.updateSettings)
  const picker = useBackgroundPicturePicker()
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <StepHeading ref={ref} title={t('setup.look.title')} lead={t('setup.look.lead')} />
      {/* Radiogroup + roving tabindex: the house segmented-control dialect. */}
      <div
        role="radiogroup"
        aria-label={t('setup.look.aria')}
        className="grid grid-cols-3 gap-[var(--space-3)]"
      >
        {THEME_CHOICES.map(([value, labelKey], index) => {
          const checked = theme === value
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onClick={() => update({ theme: value })}
              onKeyDown={(e) => {
                const next = segArrowTarget(e.key, index, THEME_CHOICES.length)
                const choice = next === null ? undefined : THEME_CHOICES[next]
                if (next === null || choice === undefined) return
                e.preventDefault()
                update({ theme: choice[0] })
                focusRadioSibling(e.currentTarget, next)
              }}
              className="setup-theme-choice"
            >
              {value === 'system' ? (
                <span className="setup-theme-split">
                  <ThemePicture mode="dark" />
                  <ThemePicture mode="light" />
                </span>
              ) : (
                <ThemePicture mode={value} />
              )}
              <span className="flex items-center gap-[var(--space-2)] px-[2px] pb-[2px] text-[13px] font-semibold">
                {/* The filled dot and the label weight, not color, mark the pick. */}
                <span className="setup-radio" aria-hidden="true" />
                {t(labelKey)}
              </span>
            </button>
          )
        })}
      </div>
      <Card>
        <SettingRow
          label={t('settings.backgroundGlow.label')}
          description={t('settings.backgroundGlow.description')}
        >
          <SegmentedControl
            values={BACKGROUND_GLOWS}
            active={glow}
            labelKeys={GLOW_LABEL_KEYS}
            ariaLabel={t('settings.backgroundGlow.aria')}
            onChange={(value) => update({ backgroundGlow: value })}
          />
        </SettingRow>
      </Card>
      {/* Optional, like the rest of setup (owner, 2026-10-28). The same picker,
          checks and wording as Settings → Appearance; the fade stays there. */}
      <Card>
        <SettingRow
          label={t('settings.backgroundPicture.label')}
          description={t('settings.backgroundPicture.description')}
          more={<BackgroundPictureMessage picker={picker} />}
        >
          <BackgroundPictureControls picker={picker} />
        </SettingRow>
      </Card>
      {/* Asked here so new users pick their terms (owner, 2026-10-20); leaving
          setup before this step keeps the VRChat default. */}
      <Card>
        <SettingRow
          label={t('settings.labelScheme.label')}
          description={t('setup.look.labelsDescription')}
        >
          <SegmentedControl
            values={LABEL_SCHEMES}
            active={labelScheme}
            labelKeys={SCHEME_LABEL_KEYS}
            ariaLabel={t('settings.labelScheme.aria')}
            onChange={(value) => update({ labelScheme: value })}
          />
        </SettingRow>
      </Card>
    </div>
  )
})

// ─── Done ────────────────────────────────────────────────────────────────────

export const DoneStep = forwardRef<
  HTMLHeadingElement,
  { authStates: Record<Platform, AuthState | undefined> }
>(function DoneStep({ authStates }, ref) {
  const { t } = useTranslation()
  const s = useSettingsStore((state) => state.settings)
  const { data: picture } = useAppBackground()

  const accounts = SETUP_PLATFORMS.map((platform) => {
    const state = authStates[platform]
    const name = t(PLATFORM_LABEL_KEYS[platform])
    return t(
      state === 'authenticated'
        ? 'setup.done.connected'
        : state === 'error'
          ? 'setup.done.unreachable'
          : 'setup.done.notConnected',
      { platform: name }
    )
  }).join(' · ')

  // The UI language's own list punctuation ("A, B" in English, "A、B" in Japanese).
  const pages = [...SIDEBAR_PAGES, 'settings' as const]
    .filter((page) => isPageShown(page, s))
    .map((page) => t(PAGE_TITLE_KEYS[page]))
    .join(t('listSeparator'))

  // Every section that's on, in its Dashboard order, named as Settings →
  // Dashboard names it.
  const sections = dashboardSectionsFromLayout(s.dashboardLayout)
    .filter((section) => s[SECTION_SETTINGS[section].setting])
    .map((section) => t(SECTION_SETTINGS[section].labelKey))
  const dashboard =
    sections.length === 0 ? t('setup.done.dashboardNone') : sections.join(t('listSeparator'))

  const alertsOn = ALERT_SWITCHES.filter(({ setting }) => s[setting]).length
  const alerts =
    alertsOn === 0
      ? t('setup.done.alertsOff')
      : t('setup.done.alertsSome', { count: alertsOn, total: ALERT_SWITCHES.length })

  // "Dark, no glow" rather than "Dark, Off glow".
  const noGlow = s.backgroundGlow === 'off'
  const look = t(
    picture
      ? noGlow
        ? 'setup.done.lookValuePictureNoGlow'
        : 'setup.done.lookValuePicture'
      : noGlow
        ? 'setup.done.lookValueNoGlow'
        : 'setup.done.lookValue',
    {
      theme: t(THEME_CHOICES.find(([value]) => value === s.theme)?.[1] ?? 'setup.look.system'),
      glow: t(GLOW_LABEL_KEYS[s.backgroundGlow])
    }
  )

  const rows: Array<[string, string]> = [
    ['setup.done.accounts', accounts],
    ['setup.done.pages', pages],
    ['setup.done.dashboard', dashboard],
    ['setup.done.alerts', alerts],
    ['setup.done.look', look],
    ['settings.labelScheme.label', t(SCHEME_LABEL_KEYS[s.labelScheme])]
  ]
  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <StepHeading ref={ref} title={t('setup.done.title')} lead={t('setup.done.lead')} />
      <dl className="setting-card divide-y divide-[var(--border)] p-0">
        {rows.map(([labelKey, value]) => (
          <div
            key={labelKey}
            className="grid grid-cols-[128px_minmax(0,1fr)] gap-[var(--space-3)] px-[14px] py-[10px] text-[13px]"
          >
            <dt className="font-semibold text-[var(--text-dim)]">{t(labelKey)}</dt>
            <dd className="text-[var(--text)]">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
})
