import { describe, it, expect } from 'vitest'
import { RECONCILE_INTERVAL_MS } from './constants'
import { defaultDashboardLayout } from './dashboardLayout'
import {
  DASHBOARD_SECTIONS,
  dashboardSectionOrderOf,
  withDashboardSectionOrder,
  mergeShownOrder,
  normalizeSidebarOrder,
  SIDEBAR_PAGES,
  type DashboardSection
} from './types'
import {
  SETTINGS_VERSION,
  DEFAULT_SETTINGS,
  parseSettings,
  runMigrations,
  shouldPersistSettings,
  freshInstallSettings,
  type Settings,
  type SettingsMigration
} from './settings'

describe('settings schema', () => {
  it('DEFAULT_SETTINGS materializes every field with sane defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      setupPending: false,
      theme: 'system',
      language: 'en',
      density: 'comfortable',
      firstRunDisclaimerAcknowledged: false,
      telemetryEnabled: false,
      labelScheme: 'vrchat',
      hotInstanceThreshold: 2,
      collapsedFriendSections: ['offline'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: false,
      notifyHotInstance: false,
      friendAlertScope: 'everyone',
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      backgroundGlow: 'standard',
      backgroundPictureFade: 'medium',
      reconcileInterval: '1h',
      drawerOpener: 'card',
      allowJoinInstances: true,
      confirmJoin: true,
      joinMode: 'ask',
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('fills missing fields with defaults (safe merge)', () => {
    const s = parseSettings({ theme: 'dark' })
    expect(s.theme).toBe('dark')
    expect(s.language).toBe('en')
    expect(s.density).toBe('comfortable')
    expect(s.telemetryEnabled).toBe(false)
  })

  it('strips unknown keys instead of throwing', () => {
    const s = parseSettings({ theme: 'light', bogus: 123, nested: { x: 1 } }) as Settings &
      Record<string, unknown>
    expect(s.theme).toBe('light')
    expect('bogus' in s).toBe(false)
    expect('nested' in s).toBe(false)
  })

  it('falls back to defaults on invalid values (degrades, never throws)', () => {
    const s = parseSettings({ theme: 'neon', density: 'spacious', telemetryEnabled: 'yes' })
    expect(s.theme).toBe('system')
    expect(s.density).toBe('comfortable')
    expect(s.telemetryEnabled).toBe(false)
  })

  it('hotInstanceThreshold: accepts 1–10, defaults missing/out-of-range/non-integer to 2', () => {
    expect(parseSettings({ hotInstanceThreshold: 1 }).hotInstanceThreshold).toBe(1)
    expect(parseSettings({ hotInstanceThreshold: 10 }).hotInstanceThreshold).toBe(10)
    expect(parseSettings({ theme: 'dark' }).hotInstanceThreshold).toBe(2)
    expect(parseSettings({ hotInstanceThreshold: 0 }).hotInstanceThreshold).toBe(2)
    expect(parseSettings({ hotInstanceThreshold: 11 }).hotInstanceThreshold).toBe(2)
    expect(parseSettings({ hotInstanceThreshold: 3.5 }).hotInstanceThreshold).toBe(2)
    expect(parseSettings({ hotInstanceThreshold: '5' }).hotInstanceThreshold).toBe(2)
  })

  it('labelScheme: accepts every scheme, defaults pre-VRX-183 objects and garbage to vrchat', () => {
    expect(parseSettings({ labelScheme: 'chilloutvr' }).labelScheme).toBe('chilloutvr')
    expect(parseSettings({ labelScheme: 'platform-native' }).labelScheme).toBe('platform-native')
    expect(parseSettings({ theme: 'dark' }).labelScheme).toBe('vrchat')
    expect(parseSettings({ labelScheme: 'klingon' }).labelScheme).toBe('vrchat')
  })

  it('backgroundGlow: accepts every level, defaults missing/invalid to standard', () => {
    expect(parseSettings({ backgroundGlow: 'off' }).backgroundGlow).toBe('off')
    expect(parseSettings({ backgroundGlow: 'muted' }).backgroundGlow).toBe('muted')
    expect(parseSettings({ backgroundGlow: 'standard' }).backgroundGlow).toBe('standard')
    expect(parseSettings({ backgroundGlow: 'vivid' }).backgroundGlow).toBe('vivid')
    expect(parseSettings({ theme: 'dark' }).backgroundGlow).toBe('standard')
    expect(parseSettings({ backgroundGlow: 'neon' }).backgroundGlow).toBe('standard')
    expect(parseSettings({ backgroundGlow: 1 }).backgroundGlow).toBe('standard')
  })

  it('backgroundPictureFade: accepts every level, defaults missing/invalid to medium', () => {
    for (const fade of ['low', 'medium', 'high'] as const) {
      expect(parseSettings({ backgroundPictureFade: fade }).backgroundPictureFade).toBe(fade)
    }
    expect(parseSettings({}).backgroundPictureFade).toBe('medium')
    expect(parseSettings({ backgroundPictureFade: 'max' }).backgroundPictureFade).toBe('medium')
    expect(parseSettings({ backgroundPictureFade: 2 }).backgroundPictureFade).toBe('medium')
  })

  it('reconcileInterval: accepts every cadence, defaults missing/invalid to 1h', () => {
    expect(parseSettings({ reconcileInterval: '5m' }).reconcileInterval).toBe('5m')
    expect(parseSettings({ reconcileInterval: '10m' }).reconcileInterval).toBe('10m')
    expect(parseSettings({ reconcileInterval: '30m' }).reconcileInterval).toBe('30m')
    expect(parseSettings({ reconcileInterval: '1h' }).reconcileInterval).toBe('1h')
    expect(parseSettings({ reconcileInterval: 'manual' }).reconcileInterval).toBe('manual')
    expect(parseSettings({ theme: 'dark' }).reconcileInterval).toBe('1h')
    expect(parseSettings({ reconcileInterval: '1m' }).reconcileInterval).toBe('1h')
    expect(parseSettings({ reconcileInterval: 5 }).reconcileInterval).toBe('1h')
  })

  it('drawerOpener: accepts both surfaces, defaults missing/invalid to card (VRX-228)', () => {
    expect(parseSettings({ drawerOpener: 'card' }).drawerOpener).toBe('card')
    expect(parseSettings({ drawerOpener: 'avatar' }).drawerOpener).toBe('avatar')
    expect(parseSettings({ theme: 'dark' }).drawerOpener).toBe('card')
    expect(parseSettings({ drawerOpener: 'whole-row' }).drawerOpener).toBe('card')
    expect(parseSettings({ drawerOpener: 1 }).drawerOpener).toBe('card')
  })

  it('confirmJoin: defaults missing/invalid to true', () => {
    expect(parseSettings({ confirmJoin: true }).confirmJoin).toBe(true)
    expect(parseSettings({ confirmJoin: false }).confirmJoin).toBe(false)
    expect(parseSettings({ theme: 'dark' }).confirmJoin).toBe(true)
    expect(parseSettings({ confirmJoin: 'yes' }).confirmJoin).toBe(true)
  })

  it('allowJoinInstances: defaults missing/invalid to true and preserves explicit choices', () => {
    expect(parseSettings({ allowJoinInstances: true }).allowJoinInstances).toBe(true)
    expect(parseSettings({ allowJoinInstances: false }).allowJoinInstances).toBe(false)
    expect(parseSettings({ theme: 'dark' }).allowJoinInstances).toBe(true)
    expect(parseSettings({ allowJoinInstances: 'no' }).allowJoinInstances).toBe(true)
  })

  it('joinMode: accepts every mode and degrades missing/invalid disk values to ask', () => {
    expect(parseSettings({ joinMode: 'ask' }).joinMode).toBe('ask')
    expect(parseSettings({ joinMode: 'vr' }).joinMode).toBe('vr')
    expect(parseSettings({ joinMode: 'desktop' }).joinMode).toBe('desktop')
    expect(parseSettings({ theme: 'dark' }).joinMode).toBe('ask')
    expect(parseSettings({ version: 6, joinMode: 'roomscale' }).joinMode).toBe('ask')
    expect(parseSettings({ joinMode: 1 }).joinMode).toBe('ask')
  })

  it('autoUpdate: defaults missing/invalid to false (VRX-113)', () => {
    expect(parseSettings({ autoUpdate: true }).autoUpdate).toBe(true)
    expect(parseSettings({ autoUpdate: false }).autoUpdate).toBe(false)
    expect(parseSettings({ theme: 'dark' }).autoUpdate).toBe(false)
    expect(parseSettings({ autoUpdate: 'yes' }).autoUpdate).toBe(false)
  })

  it('maps every reconcile cadence to its background interval', () => {
    expect(RECONCILE_INTERVAL_MS).toEqual({
      '5m': 300_000,
      '10m': 600_000,
      '30m': 1_800_000,
      '1h': 3_600_000,
      manual: false
    })
  })

  it('collapsedFriendSections: accepts valid sections, defaults missing/invalid to ["offline"]', () => {
    expect(parseSettings({ collapsedFriendSections: [] }).collapsedFriendSections).toEqual([])
    expect(
      parseSettings({ collapsedFriendSections: ['in-game', 'online'] }).collapsedFriendSections
    ).toEqual(['in-game', 'online'])
    expect(parseSettings({ theme: 'dark' }).collapsedFriendSections).toEqual(['offline'])
    expect(parseSettings({ collapsedFriendSections: ['bogus'] }).collapsedFriendSections).toEqual([
      'offline'
    ])
    expect(parseSettings({ collapsedFriendSections: 'offline' }).collapsedFriendSections).toEqual([
      'offline'
    ])
  })

  it('friend notifications: quiet defaults — every alert type ships OFF (VRX-205)', () => {
    const legacy = parseSettings({ theme: 'dark' })
    expect(legacy.notifyFriendOnline).toBe(false)
    expect(legacy.notifyFriendInGame).toBe(false)
    expect(legacy.notifyFriendOffline).toBe(false)

    // Persisted explicit values always win — existing users keep their choices.
    const customized = parseSettings({
      notifyFriendOnline: true,
      notifyFriendInGame: true,
      notifyFriendOffline: true
    })
    expect(customized.notifyFriendOnline).toBe(true)
    expect(customized.notifyFriendInGame).toBe(true)
    expect(customized.notifyFriendOffline).toBe(true)

    const invalid = parseSettings({
      notifyFriendOnline: 'yes',
      notifyFriendInGame: null,
      notifyFriendOffline: 1
    })
    expect(invalid.notifyFriendOnline).toBe(false)
    expect(invalid.notifyFriendInGame).toBe(false)
    expect(invalid.notifyFriendOffline).toBe(false)
  })

  it('do not disturb ships off, and a bad value falls back to off', () => {
    expect(parseSettings({}).doNotDisturb).toBe('off')
    expect(parseSettings({}).doNotDisturbUntil).toBeNull()
    expect(parseSettings({}).doNotDisturbEndOnGameStart).toBe(false)
    expect(parseSettings({}).doNotDisturbFollowStatus).toBe(false)
    expect(parseSettings({ doNotDisturb: 'forever' }).doNotDisturb).toBe('off')
    expect(parseSettings({ doNotDisturbUntil: 'later' }).doNotDisturbUntil).toBeNull()
    expect(parseSettings({}).showSidebarDoNotDisturb).toBe(true)
    expect(parseSettings({ showSidebarDoNotDisturb: false }).showSidebarDoNotDisturb).toBe(false)
    expect(parseSettings({ showSidebarDoNotDisturb: 'no' }).showSidebarDoNotDisturb).toBe(true)
    const until = 1_700_000_000_000
    expect(
      parseSettings({
        version: 31,
        doNotDisturb: 'until-off',
        doNotDisturbUntil: until,
        doNotDisturbEndOnGameStart: true,
        doNotDisturbFollowStatus: true
      })
    ).toMatchObject({
      version: SETTINGS_VERSION,
      doNotDisturb: 'until-off',
      doNotDisturbUntil: until,
      doNotDisturbEndOnGameStart: true,
      doNotDisturbFollowStatus: true,
      showSidebarDoNotDisturb: true
    })
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 34,
      doNotDisturb: '1h',
      doNotDisturbUntil: until,
      showSidebarDoNotDisturb: false
    }
    const oldNormalized = { ...disk, version: 33 }
    Reflect.deleteProperty(oldNormalized, 'showSidebarDoNotDisturb')
    if (shouldPersistSettings(disk, 33)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({
      doNotDisturb: '1h',
      doNotDisturbUntil: until,
      showSidebarDoNotDisturb: false
    })
  })

  it('hot-instance notifications: quiet default — ships OFF, invalid falls back off (VRX-205)', () => {
    expect(parseSettings({ theme: 'dark' }).notifyHotInstance).toBe(false)
    expect(parseSettings({ notifyHotInstance: true }).notifyHotInstance).toBe(true)
    expect(parseSettings({ notifyHotInstance: 'no' }).notifyHotInstance).toBe(false)
  })

  it('coerces non-object input to defaults', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('nope')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(42)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(['a'])).toEqual(DEFAULT_SETTINGS)
  })
})

describe('migration runner', () => {
  it('loads a legacy versionless (v0.10-style) file without crashing, stamping the current version', () => {
    const legacy = { theme: 'dark', someRemovedSetting: true } // no version field
    const s = parseSettings(legacy)
    expect(s.version).toBe(SETTINGS_VERSION)
    expect(s.theme).toBe('dark')
    expect('someRemovedSetting' in (s as Record<string, unknown>)).toBe(false)
  })

  it('applies registered migrations in order on a version mismatch', () => {
    // A synthetic registry proves the runner mechanism independently of the
    // production identity migrations.
    const migrations: Record<number, SettingsMigration> = {
      0: (prev) => ({ ...prev, theme: 'dark', version: 1 }),
      1: (prev) => ({ ...prev, density: 'compact', version: 2 })
    }
    const out = runMigrations({ version: 0, theme: 'light' }, migrations, 2)
    expect(out.version).toBe(2)
    expect(out.theme).toBe('dark')
    expect(out.density).toBe('compact')
  })

  it('treats a pre-versioning (v0) file as a no-op step and stamps the current version', () => {
    const out = runMigrations({ version: 0 }, {}, SETTINGS_VERSION)
    expect(out.version).toBe(SETTINGS_VERSION)
  })

  it('throws on a missing migration BETWEEN released versions (never silently stamps)', () => {
    expect(() => runMigrations({ version: 1 }, {}, 2)).toThrow(/no migration/i)
  })

  it('migrates a v1 file to current without losing or changing any existing field', () => {
    const v1 = {
      version: 1,
      theme: 'dark',
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      telemetryEnabled: true,
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['in-game', 'online'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: true,
      notifyHotInstance: false
    }

    expect(parseSettings(v1)).toEqual({
      ...v1,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false,
      backgroundGlow: 'standard',
      backgroundPictureFade: 'medium',
      friendAlertScope: 'everyone',
      reconcileInterval: '1h',
      drawerOpener: 'card',
      confirmJoin: true,
      joinMode: 'ask',
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      allowJoinInstances: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('migrates v2 → v3 without losing or changing any existing field', () => {
    const v2 = {
      version: 2,
      theme: 'dark',
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      telemetryEnabled: true,
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['in-game', 'online'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: true,
      notifyHotInstance: false
    }

    expect(parseSettings(v2)).toEqual({
      ...v2,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false,
      backgroundGlow: 'standard',
      backgroundPictureFade: 'medium',
      friendAlertScope: 'everyone',
      reconcileInterval: '1h',
      drawerOpener: 'card',
      confirmJoin: true,
      joinMode: 'ask',
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      allowJoinInstances: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('migrates v3 → v4 without losing or changing any existing field', () => {
    const v3 = {
      version: 3,
      theme: 'dark',
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      telemetryEnabled: true,
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['in-game', 'online'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: true,
      notifyHotInstance: false,
      backgroundGlow: 'vivid'
    }

    expect(parseSettings(v3)).toEqual({
      ...v3,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false,
      backgroundPictureFade: 'medium',
      friendAlertScope: 'everyone',
      reconcileInterval: '1h',
      drawerOpener: 'card',
      confirmJoin: true,
      joinMode: 'ask',
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      allowJoinInstances: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('migrates v4 → v5 without losing or changing any existing field', () => {
    const v4 = {
      version: 4,
      theme: 'dark',
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      telemetryEnabled: true,
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['in-game', 'online'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: true,
      notifyHotInstance: false,
      backgroundGlow: 'vivid',
      backgroundPictureFade: 'medium',
      friendAlertScope: 'everyone',
      reconcileInterval: 'manual'
    }

    expect(parseSettings(v4)).toEqual({
      ...v4,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false,
      drawerOpener: 'card',
      confirmJoin: true,
      joinMode: 'ask',
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      allowJoinInstances: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('migrates v5 → v6 without losing or changing any existing field', () => {
    const v5 = {
      version: 5,
      theme: 'dark',
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      telemetryEnabled: true,
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['in-game', 'online'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: true,
      notifyHotInstance: false,
      backgroundGlow: 'vivid',
      backgroundPictureFade: 'medium',
      friendAlertScope: 'everyone',
      reconcileInterval: 'manual',
      drawerOpener: 'avatar'
    }

    expect(parseSettings(v5)).toEqual({
      ...v5,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false,
      confirmJoin: true,
      joinMode: 'ask',
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      allowJoinInstances: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('migrates v6 → v7 without losing or changing any existing field (VRX-113)', () => {
    const v6 = {
      version: 6,
      theme: 'dark',
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      telemetryEnabled: true,
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['in-game', 'online'],
      friendSort: 'name',
      startWithComputer: 'off',
      activityKeepFor: '90d',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      notifyFriendOnline: false,
      notifyFriendInGame: false,
      notifyFriendOffline: true,
      notifyHotInstance: false,
      backgroundGlow: 'vivid',
      backgroundPictureFade: 'medium',
      friendAlertScope: 'everyone',
      reconcileInterval: 'manual',
      drawerOpener: 'avatar',
      confirmJoin: false,
      joinMode: 'vr'
    }

    expect(parseSettings(v6)).toEqual({
      ...v6,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardSectionOrder: 'hot-first',
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      hotInstancesEnabled: true,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      saveNotesToAccounts: true,
      useGameFavorites: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false,
      joinOpenGame: true,
      vrchatOpenGameJoin: 'go',
      autoUpdate: false,
      updateChannel: 'stable',
      allowJoinInstances: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
  })

  it('migrates v7 → v8 with joining enabled by default (VRX-39)', () => {
    const v7 = { ...DEFAULT_SETTINGS, version: 7 }
    Reflect.deleteProperty(v7, 'allowJoinInstances')

    expect(parseSettings(v7)).toEqual({
      ...v7,
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      hotInstancesEnabled: true,
      allowJoinInstances: true
    })
  })

  it.each([
    [true, false, false],
    [true, true, true],
    [false, false, false],
    [false, true, false]
  ])(
    'migrates v11 → v12 hot alerts (alert %s, Hot Instances %s → alert %s)',
    (notifyHotInstance, hotInstancesEnabled, expected) => {
      const v11 = { ...DEFAULT_SETTINGS, version: 11, notifyHotInstance, hotInstancesEnabled }
      expect(parseSettings(v11)).toMatchObject({
        version: SETTINGS_VERSION,
        notifyHotInstance: expected,
        hotInstancesEnabled
      })
    }
  )

  it('carries a muted hot alert from v10 (0.23.0) through to current', () => {
    const v10 = { version: 10, notifyHotInstance: true, hotInstancesEnabled: false }
    expect(parseSettings(v10).notifyHotInstance).toBe(false)
  })

  it.each([
    ['5m', '1h'],
    ['10m', '10m'],
    ['30m', '30m'],
    ['manual', 'manual']
  ] as const)('migrates v13 → v14 background re-sync (%s → %s)', (stored, expected) => {
    const v13 = { ...DEFAULT_SETTINGS, version: 13, reconcileInterval: stored }
    expect(parseSettings(v13)).toMatchObject({
      version: SETTINGS_VERSION,
      reconcileInterval: expected
    })
  })

  it('keeps a 5-minute re-sync chosen after the v14 default change', () => {
    const v14 = { ...DEFAULT_SETTINGS, version: 14, reconcileInterval: '5m' }
    expect(parseSettings(v14).reconcileInterval).toBe('5m')
  })

  it('preserves a newer-version file in memory without down-leveling (rollback-safe)', () => {
    const fromFuture = { version: 99, theme: 'light', futureSetting: 'x' }
    const s = parseSettings(fromFuture)
    expect(s.version).toBe(99) // NOT down-leveled to current
    expect(s.theme).toBe('light')
    expect('futureSetting' in (s as Record<string, unknown>)).toBe(false) // sanitized in-memory view
  })

  it('does not mutate the input object', () => {
    const input = { version: 0, theme: 'light' }
    const snapshot = { ...input }
    runMigrations(input, { 0: (p) => ({ ...p, version: 1 }) }, 1)
    expect(input).toEqual(snapshot)
  })
})

describe('shouldPersistSettings (rollback safety)', () => {
  it('allows persisting current and legacy/versionless files', () => {
    expect(shouldPersistSettings({ version: SETTINGS_VERSION })).toBe(true)
    expect(shouldPersistSettings({})).toBe(true)
    expect(shouldPersistSettings('garbage')).toBe(true)
  })

  it('refuses to persist a file written by a newer build', () => {
    expect(shouldPersistSettings({ version: SETTINGS_VERSION + 1 })).toBe(false)
    expect(shouldPersistSettings({ version: 99 })).toBe(false)
  })

  it('makes an older v1 build refuse a v2 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 2 }, 1)).toBe(false)
  })

  it('makes an older v2 build refuse a v3 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 3 }, 2)).toBe(false)
  })

  it('makes an older v3 build refuse a v4 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 4 }, 3)).toBe(false)
  })

  it('makes an older v4 build refuse a v5 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 5 }, 4)).toBe(false)
  })

  it('makes an older v5 build refuse a v6 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 6 }, 5)).toBe(false)
  })

  it('makes an older v6 build refuse a v7 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 7 }, 6)).toBe(false)
  })

  it('makes an older v7 build refuse a v8 file', () => {
    expect(shouldPersistSettings({ ...DEFAULT_SETTINGS, version: 8 }, 7)).toBe(false)
  })

  it('prevents the reviewer strip-and-rewrite downgrade round-trip from losing the choice', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 2,
      notifyHotInstance: false
    }
    const oldV1Normalized = { ...disk, version: 1 }
    Reflect.deleteProperty(oldV1Normalized, 'notifyHotInstance')

    // This is the old build's load-and-tidy write. The v2 boundary must block
    // the write that would otherwise strip notifyHotInstance from disk.
    if (shouldPersistSettings(disk, 1)) disk = oldV1Normalized

    expect(disk.notifyHotInstance).toBe(false)
    expect(parseSettings(disk).notifyHotInstance).toBe(false)
  })

  it('prevents a v2 build from stripping backgroundGlow during a downgrade round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 3,
      backgroundGlow: 'vivid'
    }
    const oldV2Normalized = { ...disk, version: 2 }
    Reflect.deleteProperty(oldV2Normalized, 'backgroundGlow')

    // This is the v2 build's load-and-tidy write. The v3 boundary must block
    // the write that would otherwise strip backgroundGlow from disk.
    if (shouldPersistSettings(disk, 2)) disk = oldV2Normalized

    expect(disk.backgroundGlow).toBe('vivid')
    expect(parseSettings(disk).backgroundGlow).toBe('vivid')
  })

  it('prevents a v3 build from stripping reconcileInterval during a downgrade round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 4,
      reconcileInterval: 'manual'
    }
    const oldV3Normalized = { ...disk, version: 3 }
    Reflect.deleteProperty(oldV3Normalized, 'reconcileInterval')

    // This is the v3 build's load-and-tidy write. The v4 boundary must block
    // the write that would otherwise strip reconcileInterval from disk.
    if (shouldPersistSettings(disk, 3)) disk = oldV3Normalized

    expect(disk.reconcileInterval).toBe('manual')
    expect(parseSettings(disk).reconcileInterval).toBe('manual')
  })

  it('prevents a v4 build from stripping drawerOpener during a downgrade round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 5,
      drawerOpener: 'avatar'
    }
    const oldV4Normalized = { ...disk, version: 4 }
    Reflect.deleteProperty(oldV4Normalized, 'drawerOpener')

    // This is the v4 build's load-and-tidy write. The v5 boundary must block
    // the write that would otherwise strip drawerOpener from disk.
    if (shouldPersistSettings(disk, 4)) disk = oldV4Normalized

    expect(disk.drawerOpener).toBe('avatar')
    expect(parseSettings(disk).drawerOpener).toBe('avatar')
  })

  it('prevents a v5 build from stripping join settings during a downgrade round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 6,
      confirmJoin: false,
      joinMode: 'vr'
    }
    const oldV5Normalized = { ...disk, version: 5 }
    Reflect.deleteProperty(oldV5Normalized, 'confirmJoin')
    Reflect.deleteProperty(oldV5Normalized, 'joinMode')

    // This is the v5 build's load-and-tidy write. The v6 boundary must block
    // the write that would otherwise strip both join settings from disk.
    if (shouldPersistSettings(disk, 5)) disk = oldV5Normalized

    expect(disk.confirmJoin).toBe(false)
    expect(disk.joinMode).toBe('vr')
    expect(parseSettings(disk).confirmJoin).toBe(false)
    expect(parseSettings(disk).joinMode).toBe('vr')
  })

  it('prevents a v6 build from stripping autoUpdate during a downgrade round-trip (VRX-113)', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 7,
      autoUpdate: true
    }
    const oldV6Normalized = { ...disk, version: 6 }
    Reflect.deleteProperty(oldV6Normalized, 'autoUpdate')

    // This is the v6 build's load-and-tidy write. The v7 boundary must block
    // the write that would otherwise strip autoUpdate from disk.
    if (shouldPersistSettings(disk, 6)) disk = oldV6Normalized

    expect(disk.autoUpdate).toBe(true)
    expect(parseSettings(disk).autoUpdate).toBe(true)
  })

  it('prevents a v7 build from stripping the join permission during downgrade (VRX-39)', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 8,
      allowJoinInstances: false
    }
    const oldV7Normalized = { ...disk, version: 7 }
    Reflect.deleteProperty(oldV7Normalized, 'allowJoinInstances')

    if (shouldPersistSettings(disk, 7)) disk = oldV7Normalized

    expect(disk.allowJoinInstances).toBe(false)
    expect(parseSettings(disk).allowJoinInstances).toBe(false)
  })

  it('accepts stable, beta, and dev and keeps anything else on stable', () => {
    for (const updateChannel of ['stable', 'beta', 'dev'] as const) {
      expect(parseSettings({ updateChannel }).updateChannel).toBe(updateChannel)
    }
    for (const updateChannel of ['latest', 'rc', 'nightly', '', null, 1]) {
      expect(parseSettings({ updateChannel }).updateChannel).toBe('stable')
    }
    expect(parseSettings({}).updateChannel).toBe('stable')
  })

  it('prevents a v14 build from stripping updateChannel during a downgrade round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 15,
      updateChannel: 'dev'
    }
    const oldNormalized = { ...disk, version: 14 }
    Reflect.deleteProperty(oldNormalized, 'updateChannel')

    if (shouldPersistSettings(disk, 14)) disk = oldNormalized

    expect(disk.updateChannel).toBe('dev')
    expect(parseSettings(disk).updateChannel).toBe('dev')
  })

  it('prevents a v15 build from undoing glow off or the picture fade during a round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 16,
      backgroundGlow: 'off',
      backgroundPictureFade: 'high'
    }
    // A v15 build reads `off` as invalid (standard) and drops the fade key.
    const oldNormalized = { ...disk, version: 15, backgroundGlow: 'standard' }
    Reflect.deleteProperty(oldNormalized, 'backgroundPictureFade')

    if (shouldPersistSettings(disk, 15)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({
      backgroundGlow: 'off',
      backgroundPictureFade: 'high'
    })
  })

  it('defaults friend alerts to everyone and keeps a picked scope through a v17 round-trip', () => {
    expect(parseSettings({ version: 17 }).friendAlertScope).toBe('everyone')
    expect(parseSettings({ friendAlertScope: 'some' }).friendAlertScope).toBe('everyone')

    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 18,
      friendAlertScope: 'picked'
    }
    // A v17 build does not know the key and would strip it.
    const oldNormalized = { ...disk, version: 17 }
    Reflect.deleteProperty(oldNormalized, 'friendAlertScope')

    if (shouldPersistSettings(disk, 17)) disk = oldNormalized

    expect(parseSettings(disk).friendAlertScope).toBe('picked')
  })

  it('keeps the Activity page switch and its filters across a v16 round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 17,
      showActivityPage: false,
      activityFilter: 'offline'
    }
    const oldNormalized = { ...disk, version: 16 }
    Reflect.deleteProperty(oldNormalized, 'showActivityPage')
    Reflect.deleteProperty(oldNormalized, 'activityFilter')

    if (shouldPersistSettings(disk, 16)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({
      showActivityPage: false,
      activityFilter: 'offline'
    })
  })

  it('migrates a v16 file with the Activity page on and every kind shown', () => {
    const migrated = parseSettings({ ...DEFAULT_SETTINGS, version: 16 })
    expect(migrated).toMatchObject({
      version: SETTINGS_VERSION,
      showActivityPage: true,
      activityFilter: 'all'
    })
    expect(
      parseSettings({ version: 16, showActivityPage: 'no', activityFilter: 'renamed' })
    ).toMatchObject({ showActivityPage: true, activityFilter: 'all' })
  })

  it('defaults Join in the open game on, and keeps a valid stored choice', () => {
    expect(parseSettings({})).toMatchObject({ joinOpenGame: true, vrchatOpenGameJoin: 'go' })
    expect(parseSettings({ joinOpenGame: false, vrchatOpenGameJoin: 'invite' })).toMatchObject({
      joinOpenGame: false,
      vrchatOpenGameJoin: 'invite'
    })
    for (const vrchatOpenGameJoin of ['launch', '', null, 1]) {
      expect(parseSettings({ vrchatOpenGameJoin }).vrchatOpenGameJoin).toBe('go')
    }
    expect(parseSettings({ joinOpenGame: 'no' }).joinOpenGame).toBe(true)
  })

  it('prevents a v18 build from undoing the open-game Join choices during a round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 19,
      joinOpenGame: false,
      vrchatOpenGameJoin: 'invite'
    }
    // A v18 build does not know either key and strips both.
    const oldNormalized = { ...disk, version: 18 }
    Reflect.deleteProperty(oldNormalized, 'joinOpenGame')
    Reflect.deleteProperty(oldNormalized, 'vrchatOpenGameJoin')

    if (shouldPersistSettings(disk, 18)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({
      joinOpenGame: false,
      vrchatOpenGameJoin: 'invite'
    })
  })
})

describe('Inbox settings', () => {
  it('defaults the page on and both alerts off, and keeps explicit choices', () => {
    expect(parseSettings({ version: 18 })).toMatchObject({
      version: SETTINGS_VERSION,
      showInboxPage: true,
      notifyInvites: false,
      notifyFriendRequests: false
    })
    expect(
      parseSettings({ showInboxPage: false, notifyInvites: true, notifyFriendRequests: 'yes' })
    ).toMatchObject({ showInboxPage: false, notifyInvites: true, notifyFriendRequests: false })
  })

  it('prevents a v19 build from stripping the inbox choices during a round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 20,
      showInboxPage: false,
      notifyInvites: true
    }
    const oldNormalized = { ...disk, version: 19 }
    Reflect.deleteProperty(oldNormalized, 'showInboxPage')
    Reflect.deleteProperty(oldNormalized, 'notifyInvites')

    if (shouldPersistSettings(disk, 19)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({ showInboxPage: false, notifyInvites: true })
  })
})

describe('Dashboard glance settings', () => {
  it('defaults both sections on and keeps explicit choices', () => {
    expect(parseSettings({ version: 20 })).toMatchObject({
      version: SETTINGS_VERSION,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true
    })
    expect(parseSettings({ dashboardWearingNow: false, dashboardInvites: 'no' })).toMatchObject({
      dashboardWearingNow: false,
      dashboardInvites: true
    })
  })

  it('prevents a v20 build from stripping the section choices during a round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 21,
      dashboardWearingNow: false,
      dashboardInvites: false,
      dashboardHideEmpty: false
    }
    const oldNormalized = { ...disk, version: 20 }
    Reflect.deleteProperty(oldNormalized, 'dashboardWearingNow')
    Reflect.deleteProperty(oldNormalized, 'dashboardInvites')
    Reflect.deleteProperty(oldNormalized, 'dashboardHideEmpty')

    if (shouldPersistSettings(disk, 20)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({
      dashboardWearingNow: false,
      dashboardInvites: false,
      dashboardHideEmpty: false
    })
  })
})

describe('Dashboard sections', () => {
  it('takes the order from the older Popular now / Hot Instances choice', () => {
    expect(parseSettings({ version: 20, dashboardSectionOrder: 'hot-first' })).toMatchObject({
      dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
      dashboardSectionOrder: 'hot-first'
    })
    expect(parseSettings({ version: 20 }).dashboardSections).toEqual([...DASHBOARD_SECTIONS])
  })

  it('keeps a saved list and makes the older field follow it', () => {
    const parsed = parseSettings({
      dashboardSections: ['hot', 'invites', 'popular', 'wearing-now'],
      dashboardSectionOrder: 'popular-first'
    })
    expect(parsed.dashboardSections).toEqual([
      'hot',
      'invites',
      'popular',
      'wearing-now',
      'quick-launch'
    ])
    expect(parsed.dashboardSectionOrder).toBe('hot-first')
  })

  it('puts Quick launch on top of an order saved before it existed (v30 → v31)', () => {
    const saved = parseSettings({
      version: 30,
      dashboardSections: ['hot', 'invites', 'popular', 'wearing-now']
    })
    expect(saved.version).toBe(SETTINGS_VERSION)
    expect(saved.dashboardSections).toEqual([
      'quick-launch',
      'hot',
      'invites',
      'popular',
      'wearing-now'
    ])
    expect(saved.dashboardSectionOrder).toBe('hot-first')
    expect(saved.dashboardQuickLaunch).toBe(true)
    // A list that already has it keeps the user's place for it.
    expect(
      parseSettings({
        version: 30,
        dashboardSections: ['popular', 'quick-launch', 'hot', 'invites', 'wearing-now']
      }).dashboardSections
    ).toEqual(['popular', 'quick-launch', 'hot', 'invites', 'wearing-now'])
    // A damaged list still falls back to the default order.
    expect(parseSettings({ version: 30, dashboardSections: 'popular' }).dashboardSections).toEqual([
      ...DASHBOARD_SECTIONS
    ])
  })

  it('keeps Quick launch off, and its place, when an older build opens the file', () => {
    let disk: Record<string, unknown> = {
      version: SETTINGS_VERSION,
      dashboardQuickLaunch: false,
      dashboardSections: ['wearing-now', 'quick-launch', 'invites', 'popular', 'hot']
    }
    const oldNormalized = { ...disk, version: 30 }
    Reflect.deleteProperty(oldNormalized, 'dashboardQuickLaunch')
    if (shouldPersistSettings(disk, 30)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({
      dashboardQuickLaunch: false,
      dashboardSections: ['wearing-now', 'quick-launch', 'invites', 'popular', 'hot']
    })
  })

  it('drops unknown and repeated entries and appends missing ones', () => {
    expect(
      parseSettings({ dashboardSections: ['popular', 'nope', 7, 'popular', 'invites'] })
        .dashboardSections
    ).toEqual(['popular', 'invites', 'quick-launch', 'wearing-now', 'hot'])
    expect(parseSettings({ dashboardSections: 'popular' }).dashboardSections).toEqual([
      ...DASHBOARD_SECTIONS
    ])
  })

  it('swaps only Popular now and Hot Instances to match an order', () => {
    const sections: DashboardSection[] = ['popular', 'wearing-now', 'hot', 'invites']
    expect(withDashboardSectionOrder(sections, 'hot-first')).toEqual([
      'hot',
      'wearing-now',
      'popular',
      'invites'
    ])
    expect(withDashboardSectionOrder(sections, 'popular-first')).toEqual(sections)
    expect(dashboardSectionOrderOf(sections)).toBe('popular-first')
  })

  it('keeps a saved section list on the same rows when it gains column spans', () => {
    const parsed = parseSettings({
      version: 34,
      dashboardSections: ['hot', 'invites', 'wearing-now', 'popular']
    })
    expect(parsed.dashboardSections).toEqual([
      'hot',
      'invites',
      'wearing-now',
      'popular',
      'quick-launch'
    ])
    expect(parsed.dashboardLayout.map((cell) => [cell.section, cell.span, cell.alone])).toEqual([
      ['stats', 6, 'fill'],
      ['hot', 6, 'fill'],
      ['invites', 6, 'fill'],
      ['wearing-now', 6, 'fill'],
      ['popular', 6, 'fill'],
      ['quick-launch', 6, 'fill']
    ])
  })

  it('turns a saved three-column layout into sixths and keeps the order', () => {
    const parsed = parseSettings({
      version: 35,
      dashboardSections: ['hot', 'invites', 'wearing-now', 'popular', 'quick-launch'],
      dashboardLayout: [
        { section: 'hot', span: 1 },
        { section: 'invites', span: 2 },
        { section: 'wearing-now', span: 3 },
        { section: 'popular', span: 1 },
        { section: 'quick-launch', span: 3 }
      ]
    })
    expect(parsed.dashboardSections).toEqual([
      'hot',
      'invites',
      'wearing-now',
      'popular',
      'quick-launch'
    ])
    expect(parsed.dashboardLayout.map((cell) => [cell.section, cell.span, cell.alone])).toEqual([
      ['stats', 6, 'fill'],
      ['hot', 2, 'fill'],
      ['invites', 4, 'fill'],
      ['wearing-now', 6, 'fill'],
      ['popular', 2, 'fill'],
      ['quick-launch', 6, 'fill']
    ])
    expect(parsed.dashboardCompact).toEqual({ hot: false, popular: true })
  })

  it('keeps the picture cards on whichever of Hot Instances and Popular now came first', () => {
    expect(
      parseSettings({
        version: 36,
        dashboardSectionOrder: 'popular-first',
        dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'popular', 'hot'],
        dashboardLayout: [
          { section: 'stats', span: 6, alone: 'fill' },
          { section: 'quick-launch', span: 6, alone: 'fill' },
          { section: 'popular', span: 4, alone: 'keep' },
          { section: 'hot', span: 2, alone: 'fill' }
        ]
      }).dashboardCompact
    ).toEqual({ hot: true, popular: false })
    expect(
      parseSettings({
        version: 36,
        dashboardSections: ['hot', 'popular']
      }).dashboardCompact
    ).toEqual({ hot: false, popular: true })
    expect(
      parseSettings({
        version: 36,
        dashboardSectionOrder: 'popular-first'
      }).dashboardCompact
    ).toEqual({ hot: true, popular: false })
  })

  it('gives the picture cards to the one of Hot Instances and Popular now that was still on', () => {
    expect(
      parseSettings({
        version: 36,
        hotInstancesEnabled: false,
        dashboardSectionOrder: 'hot-first',
        dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'hot', 'popular'],
        dashboardLayout: [
          { section: 'stats', span: 6, alone: 'fill' },
          { section: 'hot', span: 6, alone: 'fill' },
          { section: 'popular', span: 6, alone: 'fill' }
        ]
      }).dashboardCompact
    ).toEqual({ hot: true, popular: false })
    expect(
      parseSettings({
        version: 36,
        dashboardPopularNow: false,
        dashboardSectionOrder: 'popular-first',
        dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'popular', 'hot'],
        dashboardLayout: [
          { section: 'stats', span: 6, alone: 'fill' },
          { section: 'popular', span: 6, alone: 'fill' },
          { section: 'hot', span: 6, alone: 'fill' }
        ]
      }).dashboardCompact
    ).toEqual({ hot: false, popular: true })
  })

  it('keeps a saved compact choice and falls back when the value is unusable', () => {
    expect(
      parseSettings({
        version: 37,
        dashboardCompact: { hot: true, popular: false }
      }).dashboardCompact
    ).toEqual({ hot: true, popular: false })
    expect(
      parseSettings({ version: 37, dashboardCompact: { hot: 'yes' } }).dashboardCompact
    ).toEqual({ hot: false, popular: true })
    expect(parseSettings({ version: 37 }).dashboardCompact).toEqual({ hot: false, popular: true })
  })

  it('follows the layout when the saved section list disagrees with it', () => {
    const parsed = parseSettings({
      version: 37,
      dashboardSections: ['popular', 'hot', 'invites', 'wearing-now', 'quick-launch'],
      dashboardLayout: [
        { section: 'stats', span: 6, alone: 'fill' },
        { section: 'hot', span: 2, alone: 'keep' },
        { section: 'popular', span: 4, alone: 'fill' }
      ],
      dashboardCompact: { hot: true, popular: false }
    })
    expect(parsed.dashboardSections).toEqual([
      'hot',
      'popular',
      'quick-launch',
      'wearing-now',
      'invites'
    ])
    expect(parsed.dashboardLayout.find((cell) => cell.section === 'hot')).toMatchObject({
      span: 2,
      alone: 'keep'
    })
    expect(parsed.dashboardCompact).toEqual({ hot: true, popular: false })
  })
})

describe('Explore settings migration', () => {
  it('migrates v8 and preserves explicit filter/count while defaulting invalid values', () => {
    expect(parseSettings({ version: 8 })).toMatchObject({
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'all',
      exploreWorldsShown: 4
    })
    expect(
      parseSettings({ version: 8, platformFilter: 'chilloutvr', exploreWorldsShown: 6 })
    ).toMatchObject({
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      platformFilter: 'chilloutvr',
      exploreWorldsShown: 6
    })
    for (const exploreWorldsShown of [0, 1, 3, 5, 7, '6', null]) {
      expect(parseSettings({ exploreWorldsShown }).exploreWorldsShown).toBe(4)
    }
    expect(parseSettings({ platformFilter: 'steam' }).platformFilter).toBe('all')
  })
  it('makes an older v8 build refuse the newer choices without rewriting its file', () => {
    const disk = { version: 9, platformFilter: 'vrchat', exploreWorldsShown: 2 }
    expect(shouldPersistSettings(disk, 8)).toBe(false)
    expect(parseSettings(disk)).toMatchObject({ ...disk, version: SETTINGS_VERSION })
  })
})

describe('Dashboard feature settings', () => {
  it('migrates v9 with existing behavior and retains explicit child preferences', () => {
    expect(
      parseSettings({ version: 9, notifyHotInstance: true, hotInstanceThreshold: 8 })
    ).toMatchObject({
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask',
      dashboardPopularNow: true,
      hotInstancesEnabled: true,
      notifyHotInstance: true,
      hotInstanceThreshold: 8
    })
    for (const invalid of [undefined, null, 'false', 0]) {
      expect(
        parseSettings({ dashboardPopularNow: invalid, hotInstancesEnabled: invalid })
      ).toMatchObject({ dashboardPopularNow: true, hotInstancesEnabled: true })
    }
  })
  it('persists independent off choices and protects them through a v9 downgrade', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      dashboardPopularNow: false,
      hotInstancesEnabled: false,
      notifyHotInstance: true,
      hotInstanceThreshold: 8
    }
    const oldNormalized = { ...disk }
    delete oldNormalized.dashboardPopularNow
    delete oldNormalized.hotInstancesEnabled
    if (shouldPersistSettings(disk, 9)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({
      dashboardPopularNow: false,
      hotInstancesEnabled: false,
      notifyHotInstance: true,
      hotInstanceThreshold: 8
    })
  })
})

describe('CVR external session consent', () => {
  it('migrates v10 without granting permission and protects the choice on downgrade', () => {
    expect(parseSettings({ version: 10 })).toMatchObject({
      version: SETTINGS_VERSION,
      cvrSessionImportChoice: 'ask'
    })
    expect(shouldPersistSettings({ version: 11, cvrSessionImportChoice: 'skip' }, 10)).toBe(false)
  })
  it('retains explicit choices and fails closed on invalid values', () => {
    for (const choice of ['ask', 'skip', 'import']) {
      expect(parseSettings({ cvrSessionImportChoice: choice }).cvrSessionImportChoice).toBe(choice)
    }
    for (const choice of [true, 'yes', null, undefined]) {
      expect(parseSettings({ cvrSessionImportChoice: choice }).cvrSessionImportChoice).toBe('ask')
    }
  })
})

describe('Dashboard section order', () => {
  it('gives a v11 file the current Hot Instances first default', () => {
    expect(parseSettings({ version: 11 })).toMatchObject({
      version: SETTINGS_VERSION,
      dashboardSectionOrder: 'hot-first'
    })
    expect(shouldPersistSettings({ version: 12, dashboardSectionOrder: 'hot-first' }, 11)).toBe(
      false
    )
  })
  it('retains explicit choices and falls back on invalid values', () => {
    for (const order of ['popular-first', 'hot-first']) {
      expect(parseSettings({ dashboardSectionOrder: order }).dashboardSectionOrder).toBe(order)
    }
    for (const order of [true, 'hot', null, undefined]) {
      expect(parseSettings({ dashboardSectionOrder: order }).dashboardSectionOrder).toBe(
        'hot-first'
      )
    }
  })
})

describe('Optional pages and first-run setup', () => {
  it('migrates v12 with every page shown and no setup queued', () => {
    expect(parseSettings({ version: 12 })).toMatchObject({
      version: SETTINGS_VERSION,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      activityFilter: 'all',
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true,
      notifyInvites: false,
      notifyFriendRequests: false,
      vrOverlayAlerts: false,
      vrOverlayAlertDuration: 'medium',
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      setupPending: false
    })
    expect(shouldPersistSettings({ version: 13, showExplorePage: false }, 12)).toBe(false)
  })
  it('retains explicit choices and never starts setup from missing or invalid data', () => {
    expect(
      parseSettings({ showHotInstancesPage: false, showExplorePage: false, setupPending: true })
    ).toMatchObject({ showHotInstancesPage: false, showExplorePage: false, setupPending: true })
    for (const invalid of [undefined, null, 'true', 1]) {
      expect(
        parseSettings({
          showHotInstancesPage: invalid,
          showExplorePage: invalid,
          setupPending: invalid
        })
      ).toMatchObject({ showHotInstancesPage: true, showExplorePage: true, setupPending: false })
    }
  })
  it('queues setup only in the fresh-install defaults', () => {
    expect(freshInstallSettings()).toEqual({ ...DEFAULT_SETTINGS, setupPending: true })
    expect(DEFAULT_SETTINGS.setupPending).toBe(false)
  })
})

describe('Search, Groups and players-online settings', () => {
  it('defaults all three on and keeps explicit choices', () => {
    expect(parseSettings({ version: 22 })).toMatchObject({
      version: SETTINGS_VERSION,
      showSearchPage: true,
      showGroupsPage: true,
      dashboardPlayersOnline: true
    })
    expect(
      parseSettings({ showSearchPage: false, showGroupsPage: 'no', dashboardPlayersOnline: false })
    ).toMatchObject({ showSearchPage: false, showGroupsPage: true, dashboardPlayersOnline: false })
  })

  it('prevents a v22 build from stripping them during a round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 23,
      showSearchPage: false,
      showGroupsPage: false,
      dashboardPlayersOnline: false
    }
    const oldNormalized = { ...disk, version: 22 }
    Reflect.deleteProperty(oldNormalized, 'showSearchPage')
    Reflect.deleteProperty(oldNormalized, 'showGroupsPage')
    Reflect.deleteProperty(oldNormalized, 'dashboardPlayersOnline')

    if (shouldPersistSettings(disk, 22)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({
      showSearchPage: false,
      showGroupsPage: false,
      dashboardPlayersOnline: false
    })
  })
})

describe('Account notes setting', () => {
  it('defaults on and keeps an explicit Off', () => {
    expect(parseSettings({ version: 24 })).toMatchObject({
      version: SETTINGS_VERSION,
      saveNotesToAccounts: true
    })
    expect(parseSettings({ saveNotesToAccounts: false })).toMatchObject({
      saveNotesToAccounts: false
    })
    expect(parseSettings({ saveNotesToAccounts: 'no' })).toMatchObject({
      saveNotesToAccounts: true
    })
  })

  it('prevents a v24 build from stripping an Off during a round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 25,
      saveNotesToAccounts: false
    }
    const oldNormalized = { ...disk, version: 24 }
    Reflect.deleteProperty(oldNormalized, 'saveNotesToAccounts')

    if (shouldPersistSettings(disk, 24)) disk = oldNormalized

    expect(parseSettings(disk)).toMatchObject({ saveNotesToAccounts: false })
  })

  it('reads Use my game favorites (default on) and keeps an Off across a v25 round-trip', () => {
    expect(parseSettings({ version: 25 })).toMatchObject({
      version: SETTINGS_VERSION,
      useGameFavorites: true
    })
    expect(parseSettings({ useGameFavorites: 'no' })).toMatchObject({ useGameFavorites: true })
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 26,
      useGameFavorites: false
    }
    const oldNormalized = { ...disk, version: 25 }
    Reflect.deleteProperty(oldNormalized, 'useGameFavorites')
    if (shouldPersistSettings(disk, 25)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({ useGameFavorites: false })
  })
})

describe('Friends order setting', () => {
  it('reads the friends order (default Name) and keeps a choice across a v26 round-trip', () => {
    expect(parseSettings({ version: 26 })).toMatchObject({
      version: SETTINGS_VERSION,
      friendSort: 'name'
    })
    expect(parseSettings({ friendSort: 'joinable' })).toMatchObject({ friendSort: 'joinable' })
    expect(parseSettings({ friendSort: 'loudest' })).toMatchObject({ friendSort: 'name' })
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 27,
      friendSort: 'world'
    }
    const oldNormalized = { ...disk, version: 26 }
    Reflect.deleteProperty(oldNormalized, 'friendSort')
    if (shouldPersistSettings(disk, 26)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({ friendSort: 'world' })
  })
})

describe('Start with your computer setting', () => {
  it('is off by default, reads each choice, and falls back to off', () => {
    expect(DEFAULT_SETTINGS.startWithComputer).toBe('off')
    expect(parseSettings({ version: 27 })).toMatchObject({
      version: SETTINGS_VERSION,
      startWithComputer: 'off'
    })
    expect(parseSettings({ startWithComputer: 'window' })).toMatchObject({
      startWithComputer: 'window'
    })
    expect(parseSettings({ startWithComputer: 'tray' })).toMatchObject({
      startWithComputer: 'tray'
    })
    for (const bad of [true, 'always', 1, null]) {
      expect(parseSettings({ startWithComputer: bad })).toMatchObject({ startWithComputer: 'off' })
    }
  })

  it('keeps the choice across a v27 round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 28,
      startWithComputer: 'tray'
    }
    const oldNormalized = { ...disk, version: 27 }
    Reflect.deleteProperty(oldNormalized, 'startWithComputer')
    if (shouldPersistSettings(disk, 27)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({ startWithComputer: 'tray' })
  })
})

describe('Sidebar order and quick reorder settings', () => {
  it('defaults to the original order with quick reorder on', () => {
    expect(DEFAULT_SETTINGS.sidebarOrder).toEqual([...SIDEBAR_PAGES])
    expect(DEFAULT_SETTINGS.quickReorder).toBe(true)
    expect(parseSettings({ version: 28 })).toMatchObject({
      version: SETTINGS_VERSION,
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true
    })
  })

  it('never holds Settings: it always sits last, outside the list', () => {
    expect(SIDEBAR_PAGES).not.toContain('settings')
    expect(parseSettings({ sidebarOrder: ['settings', 'friends'] }).sidebarOrder).toEqual([
      'friends',
      ...SIDEBAR_PAGES.filter((page) => page !== 'friends')
    ])
  })

  it('keeps a saved order, drops unknown and repeated pages, and appends missing ones', () => {
    expect(normalizeSidebarOrder(['avatars', 'friends', 'avatars', 'nope', 7, null])).toEqual([
      'avatars',
      'friends',
      'dashboard',
      'hot',
      'activity',
      'inbox',
      'explore',
      'search',
      'groups'
    ])
    for (const bad of ['friends', 7, null, { 0: 'friends' }, new Array(33).fill('friends')]) {
      expect(parseSettings({ sidebarOrder: bad }).sidebarOrder).toEqual([...SIDEBAR_PAGES])
    }
    for (const bad of ['off', 0, null]) {
      expect(parseSettings({ quickReorder: bad }).quickReorder).toBe(true)
    }
    expect(parseSettings({ quickReorder: false }).quickReorder).toBe(false)
  })

  it('keeps the order and the switch across a v28 round-trip', () => {
    const order = ['friends', ...SIDEBAR_PAGES.filter((page) => page !== 'friends')]
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 29,
      sidebarOrder: order,
      quickReorder: false
    }
    const oldNormalized = { ...disk, version: 28 }
    Reflect.deleteProperty(oldNormalized, 'sidebarOrder')
    Reflect.deleteProperty(oldNormalized, 'quickReorder')
    if (shouldPersistSettings(disk, 28)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({ sidebarOrder: order, quickReorder: false })
  })

  it('reorders only the entries on screen and leaves hidden ones in their slots', () => {
    // b and d are hidden; the shown a, c, e were dragged into e, a, c.
    expect(mergeShownOrder(['a', 'b', 'c', 'd', 'e'], ['e', 'a', 'c'])).toEqual([
      'e',
      'b',
      'a',
      'd',
      'c'
    ])
    expect(mergeShownOrder(['a', 'b'], ['b', 'a'])).toEqual(['b', 'a'])
    // Anything that is not a reorder of real entries changes nothing.
    expect(mergeShownOrder(['a', 'b'], ['a', 'a'])).toEqual(['a', 'b'])
    expect(mergeShownOrder(['a', 'b'], ['a', 'x'])).toEqual(['a', 'b'])
  })
})

describe('Keep activity for setting', () => {
  it('keeps 90 days by default, reads each choice, and falls back to 90 days', () => {
    expect(DEFAULT_SETTINGS.activityKeepFor).toBe('90d')
    expect(parseSettings({ version: 29 })).toMatchObject({
      version: SETTINGS_VERSION,
      activityKeepFor: '90d'
    })
    for (const choice of ['session', '30d', '90d', '1y', 'forever'] as const) {
      expect(parseSettings({ activityKeepFor: choice })).toMatchObject({ activityKeepFor: choice })
    }
    for (const bad of [true, '7d', 90, null]) {
      expect(parseSettings({ activityKeepFor: bad })).toMatchObject({ activityKeepFor: '90d' })
    }
  })

  it('keeps the choice across a v29 round-trip', () => {
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 30,
      activityKeepFor: 'session'
    }
    const oldNormalized = { ...disk, version: 29 }
    Reflect.deleteProperty(oldNormalized, 'activityKeepFor')
    if (shouldPersistSettings(disk, 29)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({ activityKeepFor: 'session' })
  })
})

describe('automatic backup settings', () => {
  it('stays off, daily, and keeps 5 when the values are missing or invalid', () => {
    expect(parseSettings({})).toMatchObject({
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
    expect(
      parseSettings({
        autoBackup: 'yes',
        autoBackupInterval: 'hourly',
        autoBackupKeep: 0
      })
    ).toMatchObject({
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
    for (const bad of [true, 21, -1, 1.5, '5', null]) {
      expect(parseSettings({ autoBackupKeep: bad }).autoBackupKeep).toBe(5)
    }
    expect(parseSettings({ autoBackupKeep: 1 }).autoBackupKeep).toBe(1)
    expect(parseSettings({ autoBackupKeep: 20 }).autoBackupKeep).toBe(20)
  })

  it('keeps an explicit On, every 3 days, and 2 copies', () => {
    expect(
      parseSettings({
        version: 31,
        autoBackup: true,
        autoBackupInterval: '3d',
        autoBackupKeep: 2
      })
    ).toMatchObject({
      version: SETTINGS_VERSION,
      autoBackup: true,
      autoBackupInterval: '3d',
      autoBackupKeep: 2
    })
    let disk: Record<string, unknown> = {
      ...DEFAULT_SETTINGS,
      version: 32,
      autoBackup: true,
      autoBackupInterval: '3d',
      autoBackupKeep: 2
    }
    const oldNormalized = { ...disk, version: 31 }
    Reflect.deleteProperty(oldNormalized, 'autoBackup')
    Reflect.deleteProperty(oldNormalized, 'autoBackupInterval')
    Reflect.deleteProperty(oldNormalized, 'autoBackupKeep')
    if (shouldPersistSettings(disk, 31)) disk = oldNormalized
    expect(parseSettings(disk)).toMatchObject({
      autoBackup: true,
      autoBackupInterval: '3d',
      autoBackupKeep: 2
    })
  })
})
