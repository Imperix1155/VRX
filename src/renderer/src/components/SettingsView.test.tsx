// @vitest-environment jsdom
/**
 * SettingsView tests (CodeRabbit follow-up on VRX-78): the Behavior section's
 * hot-threshold row — stepper reflects the store and writes back through
 * updateSettings. jsdom renders client-side, so the REAL zustand store applies.
 *
 * VRX-37 added the Accounts category (ChilloutVrAccountCard uses `useAuthStatus`,
 * a TanStack Query hook — SettingsView now needs a QueryClientProvider ancestor).
 */
import { act, fireEvent, within, render, screen, cleanup, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { PerformanceSnapshot } from '@shared/performance'
import { ISSUES_URL, releasesUrlFor } from '@shared/constants'
import type { UpdaterSnapshot } from '@shared/ipc'
import i18n from '../i18n'
import { useSettingsStore } from '../stores/settings'
import { useUiStore, SETTINGS_CATEGORIES, type SettingsCategory } from '../stores/ui'
import SettingsView from './SettingsView'

// jsdom has no ResizeObserver; the segmented controls' bubble hook needs one.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)

const msg = (key: string): string => i18n.t(key)

type MockFn = ReturnType<typeof vi.fn>

const updaterState: {
  state: UpdaterSnapshot
  check: MockFn
  download: MockFn
  install: MockFn
} = vi.hoisted(() => ({
  state: {
    state: 'idle',
    currentVersion: '0.14.0',
    availableVersion: null,
    progressPercent: 0,
    failure: null
  },
  // The hook's actions always answer with a promise.
  check: vi.fn(() => Promise.resolve()),
  download: vi.fn(),
  install: vi.fn()
}))
vi.mock('../hooks/useUpdater', () => ({
  useUpdater: () => updaterState
}))

type VrxBridge = {
  getAuthStatus: ReturnType<typeof vi.fn>
  login: ReturnType<typeof vi.fn>
  verify2fa: ReturnType<typeof vi.fn>
  logout: ReturnType<typeof vi.fn>
}

function setBridge(bridge: VrxBridge | undefined): void {
  ;(window as unknown as { vrx?: VrxBridge }).vrx = bridge
}

function renderSettings(): { queryClient: QueryClient } {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <SettingsView />
    </QueryClientProvider>
  )
  return { queryClient }
}

beforeEach(() => {
  updaterState.state = {
    state: 'idle',
    currentVersion: '0.14.0',
    availableVersion: null,
    progressPercent: 0,
    failure: null
  }
  updaterState.check.mockReset()
  updaterState.download.mockReset()
  updaterState.install.mockReset()
})

afterEach(() => {
  cleanup()
  setBridge(undefined)
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, dirty: false })
  useUiStore.setState({ settingsCategory: 'appearance' })
})

describe('SettingsView — category mini-pages (VRX-186)', () => {
  it('shows one category at a time, driven by the ui store (nav lives in the TopBar)', () => {
    renderSettings()
    // Appearance is the landing page: theme row visible, threshold row absent.
    expect(screen.getByText(msg('settings.theme.label'))).toBeTruthy()
    expect(screen.queryByText(msg('settings.hotThreshold.label'))).toBeNull()

    // The category nav renders in the TopBar (contextual slot — see
    // TopBar.test); the view reacts to the store it writes.
    act(() => useUiStore.setState({ settingsCategory: 'dashboard' }))
    expect(screen.getByText(msg('settings.hotThreshold.label'))).toBeTruthy()
    expect(screen.queryByText(msg('settings.theme.label'))).toBeNull()
  })

  it('the category list reads appearance/dashboard/behavior/notifications/accounts/about', () => {
    expect([...SETTINGS_CATEGORIES]).toEqual([
      'appearance',
      'dashboard',
      'behavior',
      'notifications',
      'accounts',
      'about'
    ])
  })

  it('keeps nested segmented controls and steppers on bare glass', () => {
    renderSettings()
    const theme = screen.getByRole('radiogroup', { name: msg('settings.theme.aria') })
    expect(theme.className.split(/\s+/)).toContain('glass')
    expect(theme.className.split(/\s+/)).not.toContain('glass-panel')

    act(() => useUiStore.setState({ settingsCategory: 'dashboard' }))
    const stepper = screen.getByRole('spinbutton', {
      name: msg('settings.hotThreshold.aria')
    }).parentElement
    expect(stepper?.className.split(/\s+/)).toContain('glass')
    expect(stepper?.className.split(/\s+/)).not.toContain('glass-panel')
  })

  it('Appearance no longer renders the rows moved to Behavior (VRX-231)', () => {
    renderSettings()
    expect(screen.queryByText(msg('settings.drawerOpener.label'))).toBeNull()
    expect(screen.queryByText(msg('settings.reconcileInterval.label'))).toBeNull()
    expect(screen.queryByText(msg('settings.hotThreshold.label'))).toBeNull()
    expect(screen.queryByText(msg('settings.confirmJoin.label'))).toBeNull()
    expect(screen.queryByText(msg('settings.joinMode.label'))).toBeNull()
    // Appearance keeps: theme, background glow, instance labels.
    expect(screen.getByText(msg('settings.theme.label'))).toBeTruthy()
    expect(screen.getByText(msg('settings.backgroundGlow.label'))).toBeTruthy()
    expect(screen.getByText(msg('settings.labelScheme.label'))).toBeTruthy()
  })

  it('renders the label-scheme options in VRChat | Per-platform | ChilloutVR order (center-neutral rule)', () => {
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.labelScheme.aria') })
    const labels = [...group.querySelectorAll('[role="radio"]')].map((b) => b.textContent)
    expect(labels).toEqual([
      msg('settings.labelScheme.vrchat'),
      msg('settings.labelScheme.platformNative'),
      msg('settings.labelScheme.chilloutvr')
    ])
  })

  it('renders the drawer-opener row in Whole card | Avatar only order and writes through updateSettings (VRX-228)', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.drawerOpener.aria') })
    const radios = [...group.querySelectorAll('[role="radio"]')]
    expect(radios.map((radio) => radio.textContent)).toEqual([
      msg('settings.drawerOpener.card'),
      msg('settings.drawerOpener.avatar')
    ])
    // Default: whole card (owner ruling 2026-07-27).
    expect(group.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.drawerOpener.card')
    )

    fireEvent.click(radios[1]!)
    expect(useSettingsStore.getState().settings.drawerOpener).toBe('avatar')
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('renders NO in-panel category selector — the TopBar slot is the only one (owner rule)', () => {
    renderSettings()
    expect(screen.queryByRole('radiogroup', { name: msg('settings.categories.aria') })).toBeNull()
  })

  it('renders the theme options in Dark | System | Light order (System center, VRX-186)', () => {
    renderSettings()
    const themeGroup = screen.getByRole('radiogroup', { name: msg('settings.theme.aria') })
    const labels = [...themeGroup.querySelectorAll('[role="radio"]')].map((b) => b.textContent)
    expect(labels).toEqual([
      msg('settings.theme.dark'),
      msg('settings.theme.system'),
      msg('settings.theme.light')
    ])
  })

  it('renders the background-glow options in Off | Muted | Standard | Vivid order (Standard default)', () => {
    renderSettings()
    const glowGroup = screen.getByRole('radiogroup', { name: msg('settings.backgroundGlow.aria') })
    const labels = [...glowGroup.querySelectorAll('[role="radio"]')].map((b) => b.textContent)
    expect(labels).toEqual([
      msg('settings.backgroundGlow.off'),
      msg('settings.backgroundGlow.muted'),
      msg('settings.backgroundGlow.standard'),
      msg('settings.backgroundGlow.vivid')
    ])
  })

  it('reflects the stored background-glow choice and writes changes through updateSettings', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, backgroundGlow: 'vivid' } })
    renderSettings()

    const glowGroup = screen.getByRole('radiogroup', { name: msg('settings.backgroundGlow.aria') })
    expect(glowGroup.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.backgroundGlow.vivid')
    )

    const muted = [...glowGroup.querySelectorAll('[role="radio"]')].find(
      (b) => b.textContent === msg('settings.backgroundGlow.muted')
    )
    expect(muted).toBeTruthy()
    fireEvent.click(muted!)
    expect(useSettingsStore.getState().settings.backgroundGlow).toBe('muted')
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('turns the background glow off through updateSettings', () => {
    renderSettings()
    const glowGroup = screen.getByRole('radiogroup', { name: msg('settings.backgroundGlow.aria') })
    fireEvent.click(within(glowGroup).getByText(msg('settings.backgroundGlow.off')))
    expect(useSettingsStore.getState().settings.backgroundGlow).toBe('off')
  })

  it('reads each switch row’s note with its switch', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()
    const group = screen.getByRole('radiogroup', {
      name: msg('settings.saveNotesToAccounts.aria')
    })
    const noteId = group.getAttribute('aria-describedby')
    expect(noteId).toBeTruthy()
    expect(document.getElementById(noteId ?? '')?.textContent).toBe(
      msg('settings.saveNotesToAccounts.description')
    )
  })

  it.each([
    ['dashboard', 'settings.dashboard.hideEmpty.label', 'settings.dashboard.hideEmpty.description'],
    [
      'dashboard',
      'settings.dashboard.playersOnline.label',
      'settings.dashboard.playersOnline.description'
    ],
    ['behavior', 'settings.allowJoinInstances.aria', 'settings.allowJoinInstances.description'],
    ['behavior', 'settings.confirmJoin.aria', 'settings.confirmJoin.description'],
    ['notifications', 'settings.vrAlerts.aria', 'settings.vrAlerts.description'],
    ['about', 'updater.settings.label', 'updater.settings.description']
  ] as const)('reads the %s switch “%s” with its note', (category, name, note) => {
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, allowJoinInstances: true }
    }))
    useUiStore.setState({ settingsCategory: category })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg(name) })
    const noteId = group.getAttribute('aria-describedby')
    expect(noteId).toBeTruthy()
    expect(document.getElementById(noteId ?? '')?.textContent).toBe(msg(note))
  })

  it('renders the friends background re-sync row with its note and five cadence options', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()

    expect(screen.getByText(msg('settings.reconcileInterval.label'))).toBeTruthy()
    expect(screen.getByText(msg('settings.reconcileInterval.note'))).toBeTruthy()
    const group = screen.getByRole('radiogroup', {
      name: msg('settings.reconcileInterval.aria')
    })
    const radios = [...group.querySelectorAll('[role="radio"]')]
    expect(radios.map((radio) => radio.textContent)).toEqual([
      msg('settings.reconcileInterval.5m'),
      msg('settings.reconcileInterval.10m'),
      msg('settings.reconcileInterval.30m'),
      msg('settings.reconcileInterval.1h'),
      msg('settings.reconcileInterval.manual')
    ])
    expect(radios.filter((radio) => radio.getAttribute('tabindex') === '0')).toHaveLength(1)
  })

  it('reflects and saves the stored friends background re-sync cadence', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, reconcileInterval: '30m' } })
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()

    const group = screen.getByRole('radiogroup', {
      name: msg('settings.reconcileInterval.aria')
    })
    expect(group.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.reconcileInterval.30m')
    )

    const manual = [...group.querySelectorAll('[role="radio"]')].find(
      (radio) => radio.textContent === msg('settings.reconcileInterval.manual')
    )
    expect(manual).toBeTruthy()
    fireEvent.click(manual!)
    expect(useSettingsStore.getState().settings.reconcileInterval).toBe('manual')
    expect(useSettingsStore.getState().dirty).toBe(true)
  })
})

describe('SettingsView updater failures (VRX-268)', () => {
  it.each([
    ['check-network', 'updater.settings.failure.checkNetwork'],
    ['download-write', 'updater.settings.failure.downloadWrite'],
    ['staged-install', 'updater.settings.failure.stagedInstall']
  ] as const)(
    'renders localized actionable copy for %s without raw diagnostics',
    (failure, key) => {
      updaterState.state = {
        state: failure === 'staged-install' ? 'update-available' : 'error',
        currentVersion: '0.14.0',
        availableVersion: failure === 'staged-install' ? '0.15.0' : null,
        progressPercent: 0,
        failure
      }

      useUiStore.setState({ settingsCategory: 'about' })
      renderSettings()

      expect(screen.getByText(msg(key))).toBeTruthy()
      expect(screen.queryByText(/EACCES|\/Users\/alice|ENOTFOUND/)).toBeNull()
    }
  )

  it('uses the same broad safe guidance for a network-like download rejection', () => {
    updaterState.state = {
      state: 'error',
      currentVersion: '0.14.0',
      availableVersion: null,
      progressPercent: 0,
      failure: 'download-write'
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    expect(
      screen.getByText(
        "Couldn't download the update. Check your connection and available storage, then try again. If it keeps failing, install the latest release manually."
      )
    ).toBeTruthy()
    expect(screen.queryByText(/ENOTFOUND|ECONNRESET|https:\/\//)).toBeNull()
  })
})

describe('SettingsView — Behavior section (VRX-78/231)', () => {
  it('renders the hot-threshold row with the store value', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, hotInstanceThreshold: 7 } })
    useUiStore.setState({ settingsCategory: 'dashboard' })
    renderSettings()
    expect(screen.getByText(msg('settings.hotThreshold.label'))).toBeTruthy()
    const spin = screen.getByRole('spinbutton', { name: msg('settings.hotThreshold.aria') })
    expect(spin.getAttribute('aria-valuenow')).toBe('7')
  })

  it('the stepper writes hotInstanceThreshold through updateSettings (marks dirty)', () => {
    useUiStore.setState({ settingsCategory: 'dashboard' })
    renderSettings()
    const [increase] = screen.getAllByRole('button', { name: msg('stepper.increase') })
    fireEvent.click(increase!)
    expect(useSettingsStore.getState().settings.hotInstanceThreshold).toBe(3)
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('renders joining enabled by default and persists the disabled choice (VRX-39)', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()
    const toggle = screen.getByRole('radiogroup', {
      name: msg('settings.allowJoinInstances.aria')
    })
    expect(toggle.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.boolean.on')
    )

    fireEvent.click(toggle.querySelector('[aria-checked="false"]')!)
    expect(useSettingsStore.getState().settings.allowJoinInstances).toBe(false)
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('keeps both open-game choices in one row and Off keeps the VRChat choice', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.openGameJoin.aria') })
    const option = (key: string): HTMLElement =>
      within(group).getByRole('radio', { name: msg(`settings.openGameJoin.${key}`) })
    expect(option('go').getAttribute('aria-checked')).toBe('true')

    fireEvent.click(option('invite'))
    expect(useSettingsStore.getState().settings).toMatchObject({
      joinOpenGame: true,
      vrchatOpenGameJoin: 'invite'
    })

    fireEvent.click(option('off'))
    expect(useSettingsStore.getState().settings).toMatchObject({
      joinOpenGame: false,
      vrchatOpenGameJoin: 'invite'
    })
    expect(option('off').getAttribute('aria-checked')).toBe('true')

    fireEvent.click(option('go'))
    expect(useSettingsStore.getState().settings).toMatchObject({
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go'
    })
  })

  it('renders the confirm-before-joining row (On default) and writes confirmJoin (VRX-210)', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.confirmJoin.aria') })
    const radios = [...group.querySelectorAll('[role="radio"]')]
    expect(radios.map((radio) => radio.textContent)).toEqual([
      msg('settings.confirmJoin.on'),
      msg('settings.confirmJoin.off')
    ])
    // Cautious-by-default (owner ruling): On.
    expect(group.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.confirmJoin.on')
    )

    fireEvent.click(radios[1]!)
    expect(useSettingsStore.getState().settings.confirmJoin).toBe(false)
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('renders the join-mode row in VR | Always ask | Desktop order (center-neutral) and writes joinMode (VRX-210)', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.joinMode.aria') })
    const radios = [...group.querySelectorAll('[role="radio"]')]
    // 'ask' DEFERS the choice to join time — the §8 center-neutral seat.
    expect(radios.map((radio) => radio.textContent)).toEqual([
      msg('settings.joinMode.vr'),
      msg('settings.joinMode.ask'),
      msg('settings.joinMode.desktop')
    ])
    expect(group.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.joinMode.ask')
    )

    fireEvent.click(radios[0]!)
    expect(useSettingsStore.getState().settings.joinMode).toBe('vr')
    expect(useSettingsStore.getState().dirty).toBe(true)
  })
})

describe('SettingsView — Notifications section (VRX-84/85)', () => {
  it('renders the friend and hot instance alert controls and writes changes to the settings store', () => {
    useUiStore.setState({ settingsCategory: 'notifications' })
    renderSettings()

    const online = screen.getByRole('radiogroup', {
      name: msg('settings.notifications.online.aria')
    })
    const inGame = screen.getByRole('radiogroup', {
      name: msg('settings.notifications.inGame.aria')
    })
    const offline = screen.getByRole('radiogroup', {
      name: msg('settings.notifications.offline.aria')
    })
    const hotAlert = screen.getByRole('radiogroup', {
      name: msg('settings.notifications.hotInstance.aria')
    })
    for (const group of [online, inGame, offline, hotAlert]) {
      expect(
        within(group)
          .getByRole('radio', { name: msg('settings.boolean.off') })
          .getAttribute('aria-checked')
      ).toBe('true')
    }
    fireEvent.click(within(online).getByRole('radio', { name: msg('settings.boolean.on') }))
    fireEvent.click(within(offline).getByRole('radio', { name: msg('settings.boolean.on') }))
    expect(useSettingsStore.getState().settings.notifyFriendOnline).toBe(true)
    expect(useSettingsStore.getState().settings.notifyFriendOffline).toBe(true)
    fireEvent.click(within(hotAlert).getByRole('radio', { name: msg('settings.boolean.on') }))
    expect(useSettingsStore.getState().settings.notifyHotInstance).toBe(true)
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('mutes every alert for a chosen duration and turns the optional switches on', () => {
    useUiStore.setState({ settingsCategory: 'notifications' })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.doNotDisturb.aria') })
    expect(
      within(group)
        .getByRole('radio', { name: msg('settings.doNotDisturb.off') })
        .getAttribute('aria-checked')
    ).toBe('true')
    const before = Date.now()
    fireEvent.click(
      within(group).getByRole('radio', { name: msg('settings.doNotDisturb.oneHour') })
    )
    const settings = useSettingsStore.getState().settings
    expect(settings.doNotDisturb).toBe('1h')
    expect(settings.doNotDisturbUntil).toBeGreaterThanOrEqual(before + 60 * 60 * 1000)
    expect(settings.doNotDisturbUntil).toBeLessThanOrEqual(Date.now() + 60 * 60 * 1000)
    fireEvent.click(
      within(
        screen.getByRole('radiogroup', { name: msg('settings.doNotDisturb.endOnGameStart.aria') })
      ).getByRole('radio', { name: msg('settings.boolean.on') })
    )
    fireEvent.click(
      within(
        screen.getByRole('radiogroup', { name: msg('settings.doNotDisturb.followStatus.aria') })
      ).getByRole('radio', { name: msg('settings.boolean.on') })
    )
    expect(useSettingsStore.getState().settings.doNotDisturbEndOnGameStart).toBe(true)
    expect(useSettingsStore.getState().settings.doNotDisturbFollowStatus).toBe(true)
  })
})

describe('SettingsView — Alerts in VR (owner, 2026-10-31)', () => {
  function bridgeWith(testVrAlert: MockFn): void {
    setBridge({
      getAuthStatus: vi.fn(),
      login: vi.fn(),
      verify2fa: vi.fn(),
      logout: vi.fn(),
      testVrAlert
    } as unknown as VrxBridge)
  }

  it('is off by default and keeps Time on screen folded away until turned on', () => {
    useUiStore.setState({ settingsCategory: 'notifications' })
    renderSettings()
    const vr = screen.getByRole('radiogroup', { name: msg('settings.vrAlerts.aria') })
    expect(
      within(vr)
        .getByRole('radio', { name: msg('settings.boolean.off') })
        .getAttribute('aria-checked')
    ).toBe('true')
    expect(
      screen.queryByRole('radiogroup', { name: msg('settings.vrAlerts.duration.aria') })
    ).toBeNull()

    fireEvent.click(within(vr).getByRole('radio', { name: msg('settings.boolean.on') }))
    expect(useSettingsStore.getState().settings.vrOverlayAlerts).toBe(true)
    const duration = screen.getByRole('radiogroup', {
      name: msg('settings.vrAlerts.duration.aria')
    })
    fireEvent.click(
      within(duration).getByRole('radio', { name: msg('settings.vrAlerts.duration.long') })
    )
    expect(useSettingsStore.getState().settings.vrOverlayAlertDuration).toBe('long')
  })

  it('sends a test with no input and says it was sent', async () => {
    const testVrAlert = vi.fn().mockResolvedValue({ ok: true })
    bridgeWith(testVrAlert)
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, vrOverlayAlerts: true } })
    useUiStore.setState({ settingsCategory: 'notifications' })
    renderSettings()
    const send = screen.getByRole('button', { name: msg('settings.vrAlerts.test.send') })
    send.focus()
    fireEvent.click(send)
    expect(testVrAlert).toHaveBeenCalledWith()
    expect((await screen.findByRole('status')).textContent).toBe(msg('settings.vrAlerts.test.sent'))
    // The button stays, so keyboard focus is not lost.
    expect(document.activeElement).toBe(send)
  })

  it('says when the test could not be sent', async () => {
    bridgeWith(vi.fn().mockResolvedValue({ ok: false, reason: 'failed' }))
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, vrOverlayAlerts: true } })
    useUiStore.setState({ settingsCategory: 'notifications' })
    renderSettings()
    fireEvent.click(screen.getByRole('button', { name: msg('settings.vrAlerts.test.send') }))
    expect(await screen.findByText(msg('settings.vrAlerts.test.failed'))).toBeTruthy()
  })
})

describe('SettingsView — Accounts section (VRX-191)', () => {
  function renderAccountsPage(): void {
    useUiStore.setState({ settingsCategory: 'accounts' })
    renderSettings()
  }

  it('renders both platform account cards when selected', async () => {
    setBridge({
      getAuthStatus: vi.fn(({ platform }: { platform: string }) =>
        Promise.resolve({ platform, state: 'unauthenticated', accountId: null, displayName: null })
      ),
      login: vi.fn(),
      verify2fa: vi.fn(),
      logout: vi.fn()
    })
    renderAccountsPage()

    expect(await screen.findByText(msg('settings.accounts.vrchat.label'))).toBeTruthy()
    expect(screen.getByText(msg('settings.accounts.chilloutvr.label'))).toBeTruthy()
    expect(screen.queryByText(msg('settings.theme.label'))).toBeNull()
    // Same readable dim treatment as the sign-in screen's copy (DESIGN.md §2).
    expect(screen.getByText(msg('shell.unofficialNotice')).className).toContain(
      'text-[var(--text-dim)]'
    )
  })
})

const performanceSnapshot: PerformanceSnapshot = {
  version: '1.5.0',
  channel: 'dev',
  platform: 'linux',
  arch: 'x64',
  osRelease: '6.12.113',
  packaged: false,
  totalWorkingSetKiB: 1536,
  processes: [],
  mainHeapUsedBytes: 1.5 * 1024 * 1024,
  windowReadyMs: 842,
  firstRenderMs: null,
  cpuIntervalMs: null,
  sockets: { vrchat: 'live', chilloutvr: 'down' }
}

describe('SettingsView — Performance on About', () => {
  it('starts closed, then shows the readings and stops asking while closed', async () => {
    const getPerformance = vi.fn(() => Promise.resolve(performanceSnapshot))
    setBridge({ getPerformance } as unknown as VrxBridge)
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const toggle = screen.getByRole('button', { name: msg('settings.performance.show') })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)
    expect(panel?.closest('[inert]')).toBeTruthy()
    expect(screen.queryByRole('button', { name: msg('settings.performance.copy') })).toBeNull()
    expect(getPerformance).not.toHaveBeenCalled()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toBe(msg('settings.performance.hide'))
    expect(panel?.closest('[inert]')).toBeNull()
    expect(await screen.findByText(/Window ready 842 ms/)).toBeTruthy()
    expect(getPerformance).toHaveBeenCalled()

    fireEvent.click(toggle)
    expect(
      screen
        .getByRole('button', { name: msg('settings.performance.show') })
        .getAttribute('aria-expanded')
    ).toBe('false')
    expect(screen.queryByRole('button', { name: msg('settings.performance.copy') })).toBeNull()
  })

  it('opens About when the stored category is the retired performance tab', () => {
    useUiStore.setState({
      settingsCategory: 'performance' as unknown as SettingsCategory
    })
    expect(useUiStore.getState().settingsCategory).toBe('about')
    renderSettings()
    expect(screen.getByRole('button', { name: msg('settings.setup.run') })).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: msg('settings.performance.show') })
        .getAttribute('aria-expanded')
    ).toBe('false')
    expect(screen.queryByRole('radio', { name: msg('settings.performance.heading') })).toBeNull()
  })
})

describe('SettingsView — Legal (About page)', () => {
  it('starts closed and opens the full legal text in place', () => {
    const openUrl = vi.fn(() => Promise.resolve())
    setBridge({ openUrl } as unknown as VrxBridge)
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const toggle = screen.getByRole('button', {
      name: (name) => name === msg('settings.legal.show')
    })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!)
    expect(panel?.closest('[inert]')).toBeTruthy()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toBe(msg('settings.legal.hide'))
    expect(panel?.closest('[inert]')).toBeNull()
    for (const key of ['independent', 'vrchat', 'chilloutvr', 'support', 'privacy', 'license']) {
      expect(within(panel!).getByText(msg(`settings.legal.${key}`))).toBeTruthy()
    }

    fireEvent.click(within(panel!).getByRole('button', { name: msg('settings.legal.report') }))
    expect(openUrl).toHaveBeenCalledWith({ url: ISSUES_URL })
  })
})

describe('SettingsView — Automatic updates row (VRX-113)', () => {
  it('renders on the About page and binds the toggle to autoUpdate', () => {
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    expect(screen.getByText(msg('updater.settings.label'))).toBeTruthy()
    expect(screen.getByText(msg('updater.settings.description'))).toBeTruthy()

    const toggle = screen.getByRole('radiogroup', { name: msg('updater.settings.label') })
    expect(toggle.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('settings.boolean.off')
    )

    fireEvent.click(toggle.querySelector('[aria-checked="false"]')!)
    expect(useSettingsStore.getState().settings.autoUpdate).toBe(true)
    expect(useSettingsStore.getState().dirty).toBe(true)
  })

  it('keeps the channel switch in the automatic updates card beside the toggle', () => {
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const channel = screen.getByRole('radiogroup', { name: msg('updater.settings.channel.aria') })
    const toggle = screen.getByRole('radiogroup', { name: msg('updater.settings.label') })
    const card = channel.closest('.setting-card')
    expect(card).toBeTruthy()
    expect(card).toBe(toggle.closest('.setting-card'))
    expect(card).toBe(
      screen.getByRole('button', { name: msg('updater.settings.check') }).closest('.setting-card')
    )
    expect(screen.getAllByText(msg('updater.settings.label'))).toHaveLength(1)

    expect(channel.querySelector('[aria-checked="true"]')?.textContent).toBe(
      msg('updater.settings.channel.stable')
    )
    fireEvent.click(
      within(channel).getByRole('radio', { name: msg('updater.settings.channel.beta') })
    )
    expect(useSettingsStore.getState().settings.updateChannel).toBe('beta')
  })

  it('idle/error state shows "Check for updates" and triggers a check', () => {
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const button = screen.getByRole('button', { name: msg('updater.settings.check') })
    fireEvent.click(button)
    expect(updaterState.check).toHaveBeenCalledOnce()
  })

  it('checking state shows "Checking…" and disables the button', () => {
    updaterState.state = {
      state: 'checking',
      currentVersion: '0.14.0',
      availableVersion: null,
      progressPercent: 0,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const button = screen.getByRole('button', { name: msg('updater.settings.checking') })
    // aria-disabled, so a focused button keeps focus while the check runs.
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(false)
    fireEvent.click(button)
    expect(updaterState.check).not.toHaveBeenCalled()
  })

  it('update-available state shows the target version and triggers download', () => {
    updaterState.state = {
      state: 'update-available',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 0,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const button = screen.getByRole('button', {
      name: i18n.t('updater.settings.updateTo', { version: '0.15.0' })
    })
    fireEvent.click(button)
    expect(updaterState.download).toHaveBeenCalledOnce()
  })

  it('downloading state shows progress and disables the button', () => {
    updaterState.state = {
      state: 'downloading',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 37,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const button = screen.getByRole('button', {
      name: i18n.t('updater.settings.downloading', { percent: 37 })
    })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(updaterState.download).not.toHaveBeenCalled()
    expect(updaterState.check).not.toHaveBeenCalled()
  })

  it('downloading at 0% shows the indeterminate label, not "Check for updates"', () => {
    updaterState.state = {
      state: 'downloading',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 0,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    expect(screen.queryByRole('button', { name: msg('updater.settings.check') })).toBeNull()
    expect(
      screen.getByRole('button', { name: msg('updater.settings.downloadingIndeterminate') })
    ).toBeTruthy()
  })

  it('error state renders the localized check retry guidance', () => {
    updaterState.state = {
      state: 'error',
      currentVersion: '0.14.0',
      availableVersion: null,
      progressPercent: 0,
      failure: 'check-network'
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    expect(screen.getByText(msg('updater.settings.failure.checkNetwork'))).toBeTruthy()
    // Announced like the other updater failure line.
    expect(screen.getByRole('alert').textContent).toBe(msg('updater.settings.failure.checkNetwork'))
  })

  it('says VRX is up to date after a check pressed here finds nothing new', async () => {
    updaterState.check.mockResolvedValue(undefined)
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()
    const upToDate = i18n.t('updater.settings.upToDate', { version: '0.14.0' })
    const plainVersion = i18n.t('updater.settings.currentVersion', { version: '0.14.0' })
    expect(screen.queryByText(upToDate)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: msg('updater.settings.check') }))

    const line = await screen.findByText(upToDate)
    expect(line.getAttribute('role')).toBe('status')
    expect(screen.queryByText(plainVersion)).toBeNull()

    // The next press starts over: the line goes until that check answers.
    updaterState.check.mockReturnValue(new Promise(() => undefined))
    fireEvent.click(screen.getByRole('button', { name: msg('updater.settings.check') }))
    expect(screen.queryByText(upToDate)).toBeNull()
    expect(screen.getByText(plainVersion)).toBeTruthy()
  })

  it('never says up to date when the check failed', async () => {
    updaterState.check.mockImplementation(() => {
      updaterState.state = { ...updaterState.state, state: 'error', failure: 'check-network' }
      return Promise.resolve()
    })
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    fireEvent.click(screen.getByRole('button', { name: msg('updater.settings.check') }))
    await act(async () => {
      await Promise.resolve()
    })

    expect(
      screen.queryByText(i18n.t('updater.settings.upToDate', { version: '0.14.0' }))
    ).toBeNull()
  })

  it('downloaded state shows "Restart to update" and triggers install', () => {
    updaterState.state = {
      state: 'downloaded',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 100,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const button = screen.getByRole('button', { name: msg('updater.settings.restart') })
    fireEvent.click(button)
    expect(updaterState.install).toHaveBeenCalledOnce()
  })

  it('unsupported state shows "Open releases page" and opens the allowlisted URL', () => {
    const openUrl = vi.fn()
    setBridge({
      getAuthStatus: vi.fn(),
      login: vi.fn(),
      verify2fa: vi.fn(),
      logout: vi.fn(),
      openUrl
    } as unknown as VrxBridge)
    updaterState.state = {
      state: 'unsupported',
      currentVersion: '0.14.0',
      availableVersion: null,
      progressPercent: 0,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    expect(screen.getByText(msg('updater.settings.unsupportedNote'))).toBeTruthy()
    const button = screen.getByRole('button', { name: msg('updater.settings.releases') })
    fireEvent.click(button)
    // The link follows this build's channel: every release for a test build,
    // the latest release for a full one (url-allowlist.test.ts pins both).
    expect(openUrl).toHaveBeenCalledWith({ url: releasesUrlFor(__APP_VERSION__) })
  })

  it('keeps the channel and Automatic updates still in a build that cannot update itself', () => {
    updaterState.state = {
      state: 'unsupported',
      currentVersion: '0.14.0',
      availableVersion: null,
      progressPercent: 0,
      failure: null
    }
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    const channel = screen.getByRole('radiogroup', { name: msg('updater.settings.channel.aria') })
    const toggle = screen.getByRole('radiogroup', { name: msg('updater.settings.label') })
    const beta = within(channel).getByRole('radio', { name: msg('updater.settings.channel.beta') })
    const on = within(toggle).getByRole('radio', { name: msg('settings.boolean.on') })
    expect(beta.getAttribute('aria-disabled')).toBe('true')
    expect(on.getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(beta)
    fireEvent.click(on)
    expect(useSettingsStore.getState().settings.updateChannel).toBe('stable')
    expect(useSettingsStore.getState().settings.autoUpdate).toBe(false)
    expect(useSettingsStore.getState().dirty).toBe(false)
  })
})

describe('Settings logs row', () => {
  it('asks main to open the logs folder and reports a failure', async () => {
    const openLogsFolder = vi.fn().mockRejectedValue(new Error('Could not open logs folder'))
    setBridge({
      getAuthStatus: vi.fn(),
      login: vi.fn(),
      verify2fa: vi.fn(),
      logout: vi.fn(),
      openLogsFolder
    } as unknown as VrxBridge)
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    fireEvent.click(screen.getByRole('button', { name: msg('settings.logs.open') }))
    expect(openLogsFolder).toHaveBeenCalledOnce()
    expect(openLogsFolder).toHaveBeenCalledWith()
    expect((await screen.findByRole('alert')).textContent).toBe(msg('settings.logs.error'))
  })
})

describe('Settings bug report row', () => {
  it('asks main to open the bug report form and reports a failure', async () => {
    const openBugReport = vi.fn().mockRejectedValue(new Error('no browser'))
    setBridge({
      getAuthStatus: vi.fn(),
      login: vi.fn(),
      verify2fa: vi.fn(),
      logout: vi.fn(),
      openBugReport
    } as unknown as VrxBridge)
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()

    fireEvent.click(screen.getByRole('button', { name: msg('settings.bugReport.open') }))
    // The renderer sends nothing; main builds the whole link.
    expect(openBugReport).toHaveBeenCalledOnce()
    expect(openBugReport).toHaveBeenCalledWith()
    expect((await screen.findByRole('alert')).textContent).toBe(msg('settings.bugReport.error'))
  })
})

describe('Settings dependency cards', () => {
  it('keeps the threshold visible and independent of the Dashboard Hot Instances switch', () => {
    useUiStore.setState({ settingsCategory: 'dashboard' })
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, hotInstanceThreshold: 7, notifyHotInstance: true }
    })
    renderSettings()
    const parent = screen.getByRole('radiogroup', {
      name: (accessibleName) => accessibleName === msg('settings.dashboard.hot.label')
    })
    fireEvent.click(within(parent).getByRole('radio', { name: msg('settings.boolean.off') }))
    expect(screen.getByRole('spinbutton').getAttribute('aria-valuenow')).toBe('7')
    expect(
      screen.queryByRole('radiogroup', { name: msg('settings.notifications.hotInstance.aria') })
    ).toBeNull()
    expect(useSettingsStore.getState().settings).toMatchObject({
      hotInstancesEnabled: false,
      hotInstanceThreshold: 7,
      notifyHotInstance: true,
      dashboardPopularNow: true
    })
  })
  it('turns a section off and sets Compact without moving the others', () => {
    useUiStore.setState({ settingsCategory: 'dashboard' })
    renderSettings()
    const list = screen.getByRole('list', { name: msg('settings.dashboard.sections.label') })
    const names = (): string[] =>
      within(list)
        .getAllByRole('listitem')
        .map((row) => row.querySelector('p')?.textContent ?? '')
    expect(names()).toEqual([
      msg('settings.dashboard.quickLaunch.label'),
      msg('settings.dashboard.wearingNow.label'),
      msg('settings.dashboard.invites.label'),
      msg('settings.dashboard.hot.label'),
      msg('settings.dashboard.popular.label')
    ])
    expect(screen.queryByRole('button', { name: /move/i })).toBeNull()
    const hot = msg('settings.dashboard.hot.label')
    const popular = msg('settings.dashboard.popular.label')
    expect(
      screen.queryByRole('radiogroup', {
        name: i18n.t('settings.dashboard.sections.compactAria', {
          name: msg('settings.dashboard.quickLaunch.label')
        })
      })
    ).toBeNull()
    const hotCompact = screen.getByRole('radiogroup', {
      name: i18n.t('settings.dashboard.sections.compactAria', { name: hot })
    })
    expect(
      within(hotCompact)
        .getByRole('radio', { name: msg('settings.boolean.off') })
        .getAttribute('aria-checked')
    ).toBe('true')
    fireEvent.click(within(hotCompact).getByRole('radio', { name: msg('settings.boolean.on') }))
    const popularCompact = screen.getByRole('radiogroup', {
      name: i18n.t('settings.dashboard.sections.compactAria', { name: popular })
    })
    fireEvent.click(
      within(popularCompact).getByRole('radio', { name: msg('settings.boolean.off') })
    )
    expect(useSettingsStore.getState().settings.dashboardCompact).toEqual({
      hot: true,
      popular: false
    })
    expect(useSettingsStore.getState().settings.dashboardSections).toEqual([
      'quick-launch',
      'wearing-now',
      'invites',
      'hot',
      'popular'
    ])
    expect(useSettingsStore.getState().settings.hotInstancesEnabled).toBe(true)
    const wearing = msg('settings.dashboard.wearingNow.label')
    const toggle = screen.getByRole('radiogroup', {
      name: (accessibleName) => accessibleName === wearing
    })
    fireEvent.click(within(toggle).getByRole('radio', { name: msg('settings.boolean.off') }))
    expect(useSettingsStore.getState().settings.dashboardWearingNow).toBe(false)
    expect(useSettingsStore.getState().settings.dashboardCompact).toEqual({
      hot: true,
      popular: false
    })
  })
  it('opens the Dashboard in reorder mode from the Sections heading', () => {
    useUiStore.setState({
      settingsCategory: 'dashboard',
      activeTab: 'settings',
      reorderMode: false
    })
    renderSettings()
    fireEvent.click(screen.getByRole('button', { name: msg('reorder.start') }))
    expect(useUiStore.getState()).toMatchObject({ activeTab: 'dashboard', reorderMode: true })
  })
  it('retains joining choices and returns child focus to the disabled parent', () => {
    useUiStore.setState({ settingsCategory: 'behavior' })
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, confirmJoin: false, joinMode: 'desktop' }
    })
    renderSettings()
    const confirmation = screen.getByRole('radiogroup', { name: msg('settings.confirmJoin.aria') })
    within(confirmation)
      .getByRole('radio', { name: msg('settings.boolean.off') })
      .focus()
    act(() => useSettingsStore.getState().updateSettings({ allowJoinInstances: false }))
    expect(screen.queryByRole('radiogroup', { name: msg('settings.confirmJoin.aria') })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: msg('settings.joinMode.aria') })).toBeNull()
    const parent = screen.getByRole('radiogroup', { name: msg('settings.allowJoinInstances.aria') })
    expect(document.activeElement).toBe(
      within(parent).getByRole('radio', { name: msg('settings.boolean.off') })
    )
    fireEvent.click(within(parent).getByRole('radio', { name: msg('settings.boolean.on') }))
    expect(useSettingsStore.getState().settings).toMatchObject({
      confirmJoin: false,
      joinMode: 'desktop'
    })
  })
})

describe('Accounts sign-in from this PC', () => {
  it('offers the same explicit button on both platform cards and no startup import choice', async () => {
    setBridge({
      getAuthStatus: vi.fn(({ platform }: { platform: string }) =>
        Promise.resolve({ platform, state: 'unauthenticated', accountId: null, displayName: null })
      ),
      login: vi.fn(),
      verify2fa: vi.fn(),
      logout: vi.fn()
    })
    useUiStore.setState({ settingsCategory: 'accounts' })
    renderSettings()
    expect(
      await screen.findByRole('button', { name: msg('settings.accounts.import.vrchat') })
    ).toBeTruthy()
    expect(
      await screen.findByRole('button', { name: msg('settings.accounts.import.chilloutvr') })
    ).toBeTruthy()
    // The old startup-import choice is gone. The only radios are the backup
    // switch, which stays off until someone turns it on.
    const groups = screen.queryAllByRole('radiogroup')
    expect(groups).toHaveLength(1)
    expect(groups[0]?.getAttribute('aria-label')).toBe(msg('settings.autoBackup.aria'))
    expect(
      within(groups[0]!)
        .getByRole('radio', { name: msg('settings.boolean.off') })
        .getAttribute('aria-checked')
    ).toBe('true')
  })
})

describe('SettingsView — optional pages and welcome setup (owner, 2026-10-20)', () => {
  it('puts every page switch in Appearance, in sidebar order, and setup in About', () => {
    renderSettings()
    const pages = ['hot', 'activity', 'inbox', 'explore', 'search', 'groups', 'doNotDisturb']
    const card = document.querySelector<HTMLElement>('[data-sidebar-pages]')!
    expect(
      within(card)
        .getAllByRole('radiogroup')
        .map((group) => group.getAttribute('aria-label'))
    ).toEqual(pages.map((page) => msg(`settings.pages.${page}.label`)))
    // Each switch carries its note for screen readers, not only as a tooltip.
    for (const page of pages) {
      const group = screen.getByRole('radiogroup', { name: msg(`settings.pages.${page}.label`) })
      const note = document.getElementById(group.getAttribute('aria-describedby')!)
      expect(note?.textContent).toBe(msg(`settings.pages.${page}.description`))
    }
    expect(screen.queryByRole('button', { name: msg('settings.setup.run') })).toBeNull()

    act(() => useUiStore.setState({ settingsCategory: 'behavior' }))
    expect(screen.queryByRole('radiogroup', { name: msg('settings.pages.hot.label') })).toBeNull()
    expect(
      screen.queryByRole('radiogroup', { name: msg('settings.pages.explore.label') })
    ).toBeNull()
    expect(screen.queryByRole('button', { name: msg('settings.setup.run') })).toBeNull()

    act(() => useUiStore.setState({ settingsCategory: 'notifications' }))
    expect(
      screen.queryByRole('radiogroup', { name: msg('settings.pages.activity.label') })
    ).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: msg('settings.pages.inbox.label') })).toBeNull()

    act(() => useUiStore.setState({ settingsCategory: 'about' }))
    expect(screen.getByRole('button', { name: msg('settings.setup.run') })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: msg('settings.pages.hot.label') })).toBeNull()
  })

  it('hides the sidebar Do not disturb button without changing the mute', () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        doNotDisturb: 'until-off',
        doNotDisturbUntil: 1_700_000_000_000
      },
      dirty: false
    })
    renderSettings()
    const group = screen.getByRole('radiogroup', { name: msg('settings.pages.doNotDisturb.label') })
    fireEvent.click(within(group).getByRole('radio', { name: msg('settings.boolean.off') }))
    const settings = useSettingsStore.getState().settings
    expect(settings.showSidebarDoNotDisturb).toBe(false)
    expect(settings.doNotDisturb).toBe('until-off')
    expect(settings.doNotDisturbUntil).toBe(1_700_000_000_000)
  })

  it('turns the Hot Instances and Explore pages off independently', () => {
    renderSettings()
    for (const [label, key] of [
      ['settings.pages.hot.label', 'showHotInstancesPage'],
      ['settings.pages.explore.label', 'showExplorePage']
    ] as const) {
      const group = screen.getByRole('radiogroup', { name: msg(label) })
      fireEvent.click(within(group).getByRole('radio', { name: msg('settings.boolean.off') }))
      expect(useSettingsStore.getState().settings[key]).toBe(false)
    }
    // Hiding a page leaves its Dashboard section alone.
    expect(useSettingsStore.getState().settings).toMatchObject({
      dashboardPopularNow: true,
      hotInstancesEnabled: true
    })
  })

  it('turns the Search and Groups pages off from Appearance and keeps the others', () => {
    renderSettings()
    for (const [label, key] of [
      ['settings.pages.search.label', 'showSearchPage'],
      ['settings.pages.groups.label', 'showGroupsPage']
    ] as const) {
      const group = screen.getByRole('radiogroup', { name: msg(label) })
      fireEvent.click(within(group).getByRole('radio', { name: msg('settings.boolean.off') }))
      expect(useSettingsStore.getState().settings[key]).toBe(false)
    }
    expect(useSettingsStore.getState().settings).toMatchObject({
      showActivityPage: true,
      showInboxPage: true
    })
  })

  it('Run setup again queues the welcome setup without changing other choices', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, theme: 'light' } })
    useUiStore.setState({ settingsCategory: 'about' })
    renderSettings()
    fireEvent.click(screen.getByRole('button', { name: msg('settings.setup.run') }))
    expect(useSettingsStore.getState().settings).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
      setupPending: true
    })
  })
})

describe('SettingsView — background picture', () => {
  const PICTURE = 'data:image/jpeg;base64,AAAA'

  function setPictureBridge(overrides: Record<string, unknown> = {}): Record<string, MockFn> {
    const bridge = {
      getAuthStatus: vi.fn().mockResolvedValue({ platform: 'vrchat', state: 'unauthenticated' }),
      getAppBackground: vi.fn().mockResolvedValue(null),
      chooseAppBackground: vi.fn().mockResolvedValue({ ok: true, dataUrl: PICTURE }),
      clearAppBackground: vi.fn().mockResolvedValue(undefined),
      ...overrides
    }
    ;(window as unknown as { vrx?: unknown }).vrx = bridge
    return bridge as Record<string, MockFn>
  }

  it('offers only Choose picture while no picture is set, with the fade choice hidden', async () => {
    setPictureBridge()
    renderSettings()
    expect(await screen.findByRole('button', { name: msg('settings.backgroundPicture.choose') }))
    expect(
      screen.queryByRole('button', { name: msg('settings.backgroundPicture.remove') })
    ).toBeNull()
    const fade = screen.getByRole('radiogroup', {
      name: msg('settings.backgroundPicture.fade.aria'),
      hidden: true
    })
    expect(fade.closest('[inert]')).toBeTruthy()
  })

  it('adopts the kept picture after choosing, then shows Change, Remove and the fade', async () => {
    const bridge = setPictureBridge()
    renderSettings()
    fireEvent.click(
      await screen.findByRole('button', { name: msg('settings.backgroundPicture.choose') })
    )
    expect(
      await screen.findByRole('button', { name: msg('settings.backgroundPicture.change') })
    ).toBeTruthy()
    expect(bridge.chooseAppBackground).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('background-picture-thumb').getAttribute('src')).toBe(PICTURE)
    const fade = screen.getByRole('radiogroup', {
      name: msg('settings.backgroundPicture.fade.aria')
    })
    fireEvent.click(within(fade).getByText(msg('settings.backgroundPicture.fade.high')))
    expect(useSettingsStore.getState().settings.backgroundPictureFade).toBe('high')
  })

  it('removes the picture and returns focus to Choose picture', async () => {
    const bridge = setPictureBridge({
      getAppBackground: vi.fn().mockResolvedValue({ dataUrl: PICTURE })
    })
    renderSettings()
    fireEvent.click(
      await screen.findByRole('button', { name: msg('settings.backgroundPicture.remove') })
    )
    const choose = await screen.findByRole('button', {
      name: msg('settings.backgroundPicture.choose')
    })
    expect(bridge.clearAppBackground).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(choose)
    expect(screen.queryByTestId('background-picture-thumb')).toBeNull()
  })

  it('explains a refused picture and stays quiet when the dialog is cancelled', async () => {
    const bridge = setPictureBridge({
      chooseAppBackground: vi.fn().mockResolvedValue({ ok: false, reason: 'unsupported' })
    })
    renderSettings()
    const choose = await screen.findByRole('button', {
      name: msg('settings.backgroundPicture.choose')
    })
    fireEvent.click(choose)
    expect((await screen.findByRole('alert')).textContent).toBe(
      msg('settings.backgroundPicture.error.unsupported')
    )

    bridge.chooseAppBackground!.mockResolvedValue({ ok: false, reason: 'cancelled' })
    fireEvent.click(choose)
    await act(async () => {})
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['too-small', 'settings.backgroundPicture.error.tooSmall'],
    ['too-tall', 'settings.backgroundPicture.error.tooTall'],
    ['too-wide', 'settings.backgroundPicture.error.tooWide']
  ])('explains a picture refused as %s', async (reason, key) => {
    setPictureBridge({
      chooseAppBackground: vi.fn().mockResolvedValue({ ok: false, reason })
    })
    renderSettings()
    fireEvent.click(
      await screen.findByRole('button', { name: msg('settings.backgroundPicture.choose') })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(msg(key))
  })

  function loadThumb(width: number, height: number): void {
    const thumb = screen.getByTestId('background-picture-thumb')
    Object.defineProperty(thumb, 'naturalWidth', { configurable: true, value: width })
    Object.defineProperty(thumb, 'naturalHeight', { configurable: true, value: height })
    fireEvent.load(thumb)
  }

  it('warns about a tall picture and says nothing about a wide, sharp one', async () => {
    setPictureBridge({ getAppBackground: vi.fn().mockResolvedValue({ dataUrl: PICTURE }) })
    renderSettings()
    await screen.findByTestId('background-picture-thumb')
    expect(screen.queryByTestId('background-picture-warning')).toBeNull()

    loadThumb(1080, 1600)
    expect(screen.getByTestId('background-picture-warning').textContent).toBe(
      msg('settings.backgroundPicture.warning.tall')
    )
    loadThumb(1920, 1080)
    expect(screen.queryByTestId('background-picture-warning')).toBeNull()
  })

  it('warns about a small picture and drops the warning once the picture changes', async () => {
    const SECOND = 'data:image/jpeg;base64,BBBB'
    setPictureBridge({
      getAppBackground: vi.fn().mockResolvedValue({ dataUrl: PICTURE }),
      chooseAppBackground: vi.fn().mockResolvedValue({ ok: true, dataUrl: SECOND })
    })
    renderSettings()
    await screen.findByTestId('background-picture-thumb')
    loadThumb(800, 600)
    expect(screen.getByTestId('background-picture-warning').textContent).toBe(
      msg('settings.backgroundPicture.warning.lowRes')
    )

    fireEvent.click(screen.getByRole('button', { name: msg('settings.backgroundPicture.change') }))
    await waitFor(() =>
      expect(screen.getByTestId('background-picture-thumb').getAttribute('src')).toBe(SECOND)
    )
    expect(screen.queryByTestId('background-picture-warning')).toBeNull()
  })
})
