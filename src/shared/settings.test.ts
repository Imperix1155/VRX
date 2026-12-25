import { describe, expect, it } from 'vitest'
import { defaultDashboardLayout, type DashboardCell } from './dashboardLayout'
import {
  DEFAULT_SETTINGS,
  parseSettings,
  SETTINGS_VERSION,
  shouldPersistSettings,
  type Settings
} from './settings'
import { DASHBOARD_SECTIONS, SIDEBAR_PAGES } from './types'

describe('defaults', () => {
  it('are these', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      version: SETTINGS_VERSION,
      platformFilter: 'all',
      exploreWorldsShown: 4,
      dashboardPopularNow: true,
      dashboardLayout: defaultDashboardLayout(),
      dashboardCompact: { hot: false, popular: true },
      dashboardQuickLaunch: true,
      dashboardWearingNow: true,
      dashboardInvites: true,
      dashboardHideEmpty: true,
      dashboardPlayersOnline: true,
      hotInstancesEnabled: true,
      hotInstanceThreshold: 2,
      showHotInstancesPage: true,
      showExplorePage: true,
      showActivityPage: true,
      showInboxPage: true,
      showSearchPage: true,
      showGroupsPage: true,
      activityFilter: 'all',
      activityKeepFor: '90d',
      saveNotesToAccounts: true,
      useGameFavorites: true,
      // Only a brand-new install starts the welcome setup.
      setupPending: false,
      theme: 'system',
      labelScheme: 'vrchat',
      collapsedFriendSections: ['offline'],
      friendSort: 'name',
      startWithComputer: 'off',
      sidebarOrder: [...SIDEBAR_PAGES],
      quickReorder: true,
      // Every alert is off until the user turns it on.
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

  it.each([null, undefined, 'nope', 42, ['a'], {}])('stand in for a file that holds %j', (raw) => {
    expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS)
  })
})

type Values = { keeps: readonly unknown[]; refuses: readonly unknown[] }
const SWITCH: Values = { keeps: [true, false], refuses: ['yes', 1, null] }

/** What each setting accepts, and values that get its default instead. */
const FIELDS: Record<Exclude<keyof Settings, 'version'>, Values> = {
  platformFilter: { keeps: ['all', 'vrchat', 'chilloutvr'], refuses: ['steam', null] },
  exploreWorldsShown: { keeps: [2, 4, 6], refuses: [0, 1, 3, 5, 7, '6', null] },
  dashboardPopularNow: SWITCH,
  dashboardLayout: {
    keeps: [defaultDashboardLayout().map((cell) => ({ ...cell, span: 3, alone: 'keep' }))],
    refuses: ['popular', null, new Array(17).fill({ section: 'hot' })]
  },
  dashboardCompact: { keeps: [{ hot: true, popular: false }], refuses: [{ hot: 'yes' }, true] },
  dashboardQuickLaunch: SWITCH,
  dashboardWearingNow: SWITCH,
  dashboardInvites: SWITCH,
  dashboardHideEmpty: SWITCH,
  dashboardPlayersOnline: SWITCH,
  hotInstancesEnabled: SWITCH,
  hotInstanceThreshold: { keeps: [1, 2, 10], refuses: [0, 11, 3.5, '5'] },
  showHotInstancesPage: SWITCH,
  showExplorePage: SWITCH,
  showActivityPage: SWITCH,
  showInboxPage: SWITCH,
  showSearchPage: SWITCH,
  showGroupsPage: SWITCH,
  activityFilter: { keeps: ['all', 'online', 'world', 'offline', 'friends'], refuses: ['renamed'] },
  activityKeepFor: { keeps: ['session', '30d', '90d', '1y', 'forever'], refuses: ['7d', 90, null] },
  saveNotesToAccounts: SWITCH,
  useGameFavorites: SWITCH,
  setupPending: SWITCH,
  theme: { keeps: ['dark', 'light', 'system'], refuses: ['neon', null] },
  labelScheme: { keeps: ['vrchat', 'platform-native', 'chilloutvr'], refuses: ['klingon'] },
  collapsedFriendSections: {
    keeps: [[], ['in-game', 'online'], ['favorites']],
    refuses: [['bogus'], 'offline']
  },
  friendSort: { keeps: ['name', 'recent', 'world', 'joinable'], refuses: ['loudest'] },
  startWithComputer: { keeps: ['off', 'window', 'tray'], refuses: [true, 'always', null] },
  sidebarOrder: {
    keeps: [['friends', ...SIDEBAR_PAGES.filter((page) => page !== 'friends')]],
    refuses: ['friends', 7, null, { 0: 'friends' }, new Array(33).fill('friends')]
  },
  quickReorder: SWITCH,
  notifyFriendOnline: SWITCH,
  notifyFriendInGame: SWITCH,
  notifyFriendOffline: SWITCH,
  notifyHotInstance: SWITCH,
  friendAlertScope: { keeps: ['everyone', 'picked'], refuses: ['some'] },
  notifyInvites: SWITCH,
  notifyFriendRequests: SWITCH,
  vrOverlayAlerts: SWITCH,
  vrOverlayAlertDuration: { keeps: ['short', 'medium', 'long'], refuses: ['endless', 5] },
  doNotDisturb: { keeps: ['off', '1h', '3h', 'until-off'], refuses: ['forever', true] },
  doNotDisturbUntil: { keeps: [1_700_000_000_000, null], refuses: ['later', Infinity] },
  doNotDisturbEndOnGameStart: SWITCH,
  doNotDisturbFollowStatus: SWITCH,
  showSidebarDoNotDisturb: SWITCH,
  backgroundGlow: { keeps: ['off', 'muted', 'standard', 'vivid'], refuses: ['neon', 1] },
  backgroundPictureFade: { keeps: ['low', 'medium', 'high'], refuses: ['max', 2] },
  reconcileInterval: { keeps: ['5m', '10m', '30m', '1h', 'manual'], refuses: ['1m', 5] },
  drawerOpener: { keeps: ['card', 'avatar'], refuses: ['whole-row', 1] },
  allowJoinInstances: SWITCH,
  confirmJoin: SWITCH,
  joinMode: { keeps: ['ask', 'vr', 'desktop'], refuses: ['roomscale', 1] },
  joinOpenGame: SWITCH,
  vrchatOpenGameJoin: { keeps: ['go', 'invite'], refuses: ['launch', '', null] },
  autoUpdate: SWITCH,
  // A bad value never opts anyone in to a prerelease feed.
  updateChannel: { keeps: ['stable', 'beta', 'dev'], refuses: ['latest', 'nightly', '', null] },
  autoBackup: SWITCH,
  autoBackupInterval: { keeps: ['daily', '3d', 'weekly'], refuses: ['hourly'] },
  autoBackupKeep: { keeps: [1, 5, 20], refuses: [0, 21, -1, 1.5, '5', null] }
}

describe('reading saved settings', () => {
  it.each(Object.entries(FIELDS))('%s keeps a good value and drops a bad one', (field, values) => {
    const read = (value: unknown): unknown =>
      parseSettings({ version: SETTINGS_VERSION, [field]: value })[field as keyof Settings]
    for (const value of values.keeps) expect(read(value)).toEqual(value)
    for (const value of values.refuses) {
      expect(read(value)).toEqual(DEFAULT_SETTINGS[field as keyof Settings])
    }
  })

  it('drops what it does not know and changes nothing in the file it was given', () => {
    const file = Object.freeze({ version: 1, theme: 'light', bogus: 123, language: 'ja' })
    const settings = parseSettings(file)
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'light' })
  })

  it('takes a file without a version as it is', () => {
    expect(parseSettings({ reconcileInterval: '5m' })).toEqual({
      ...DEFAULT_SETTINGS,
      reconcileInterval: '5m'
    })
    expect(parseSettings({ version: 'x', theme: 'dark' }).version).toBe(SETTINGS_VERSION)
  })

  it('reads a file from a newer VRX, keeps its version and refuses to save over it', () => {
    const newer = { version: SETTINGS_VERSION + 1, theme: 'light', futureSetting: 'x' }
    expect(parseSettings(newer)).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
      version: SETTINGS_VERSION + 1
    })
    expect(shouldPersistSettings(newer)).toBe(false)
  })

  it.each([{ version: SETTINGS_VERSION }, { version: 1 }, {}, 'garbage'])(
    'may save over %j',
    (raw) => {
      expect(shouldPersistSettings(raw)).toBe(true)
    }
  )
})

describe('files from an older VRX', () => {
  /** The Dashboard order and any width that is not full. */
  const blocks = (layout: readonly DashboardCell[]): string[] =>
    layout.map(({ section, span }) => (span === 6 ? section : `${section} ${span}`))

  it('brings every choice of the last stable version (1.5.2, v31) along', () => {
    // Every setting that version saves, each on something other than its default.
    const chosen = {
      platformFilter: 'chilloutvr',
      exploreWorldsShown: 6,
      dashboardPopularNow: false,
      hotInstancesEnabled: true,
      dashboardWearingNow: false,
      dashboardInvites: false,
      dashboardQuickLaunch: false,
      dashboardHideEmpty: false,
      sidebarOrder: [...SIDEBAR_PAGES].reverse(),
      quickReorder: false,
      showHotInstancesPage: false,
      showExplorePage: false,
      showActivityPage: false,
      activityFilter: 'world',
      activityKeepFor: 'session',
      showInboxPage: false,
      showSearchPage: false,
      showGroupsPage: false,
      dashboardPlayersOnline: false,
      setupPending: true,
      theme: 'light',
      labelScheme: 'chilloutvr',
      hotInstanceThreshold: 7,
      collapsedFriendSections: ['favorites', 'online'],
      friendSort: 'recent',
      notifyFriendOnline: true,
      notifyFriendInGame: true,
      notifyFriendOffline: true,
      notifyHotInstance: true,
      friendAlertScope: 'picked',
      notifyInvites: true,
      notifyFriendRequests: true,
      vrOverlayAlerts: true,
      vrOverlayAlertDuration: 'long',
      backgroundGlow: 'off',
      backgroundPictureFade: 'high',
      reconcileInterval: '5m',
      drawerOpener: 'avatar',
      allowJoinInstances: false,
      confirmJoin: false,
      joinMode: 'vr',
      joinOpenGame: false,
      vrchatOpenGameJoin: 'invite',
      saveNotesToAccounts: false,
      useGameFavorites: false,
      startWithComputer: 'tray',
      autoUpdate: true,
      updateChannel: 'beta'
    }
    const { dashboardLayout, ...settings } = parseSettings({
      ...chosen,
      version: 31,
      dashboardSectionOrder: 'popular-first',
      dashboardSections: ['popular', 'quick-launch', 'invites', 'hot', 'wearing-now'],
      // Saved by that version and never read by any.
      language: 'ja',
      density: 'compact',
      firstRunDisclaimerAcknowledged: true,
      cvrSessionImportChoice: 'import',
      telemetryEnabled: true
    })
    expect(settings).toEqual({
      ...chosen,
      version: SETTINGS_VERSION,
      dashboardCompact: { hot: false, popular: true },
      doNotDisturb: 'off',
      doNotDisturbUntil: null,
      doNotDisturbEndOnGameStart: false,
      doNotDisturbFollowStatus: false,
      showSidebarDoNotDisturb: true,
      autoBackup: false,
      autoBackupInterval: 'daily',
      autoBackupKeep: 5
    })
    expect(blocks(dashboardLayout)).toEqual([
      'stats',
      'popular',
      'quick-launch',
      'invites',
      'hot',
      'wearing-now'
    ])
  })

  it.each([
    [10, true, false, false],
    [11, true, false, false],
    [11, true, true, true],
    [11, false, true, false],
    [12, true, false, true]
  ])(
    'v%i: a hot-instance alert that is %s with Hot Instances %s becomes %s',
    (version, notifyHotInstance, hotInstancesEnabled, expected) => {
      const read = parseSettings({ version, notifyHotInstance, hotInstancesEnabled })
      expect(read).toMatchObject({ notifyHotInstance: expected, hotInstancesEnabled })
    }
  )

  it.each([
    [13, '5m', '1h'],
    [13, '10m', '10m'],
    [13, 'manual', 'manual'],
    [14, '5m', '5m']
  ])('v%i: a re-sync every %s becomes %s', (version, reconcileInterval, expected) => {
    expect(parseSettings({ version, reconcileInterval }).reconcileInterval).toBe(expected)
  })

  it.each([
    ['which of the two came first', { dashboardSectionOrder: 'popular-first' }, 20],
    [
      'a list without Quick launch, which goes to the top',
      { dashboardSections: ['wearing-now', 'invites', 'popular', 'hot'] },
      30
    ],
    [
      'a list that has it',
      { dashboardSections: ['quick-launch', 'wearing-now', 'invites', 'popular', 'hot'] },
      34
    ]
  ])('takes the Dashboard order from %s', (_from, saved, version) => {
    const read = parseSettings({ version, ...saved })
    expect(blocks(read.dashboardLayout)).toEqual([
      'stats',
      'quick-launch',
      'wearing-now',
      'invites',
      'popular',
      'hot'
    ])
    // Popular now came first, so it is the one that keeps the picture cards.
    expect(read.dashboardCompact).toEqual({ hot: true, popular: false })
  })

  it('gives a file without a usable Dashboard order the one a new install has', () => {
    for (const saved of [{}, { dashboardSections: 'popular' }]) {
      expect(blocks(parseSettings({ version: 30, ...saved }).dashboardLayout)).toEqual([
        'stats',
        ...DASHBOARD_SECTIONS
      ])
    }
  })

  it('turns widths in thirds (v35) into sixths and keeps the order', () => {
    const read = parseSettings({
      version: 35,
      dashboardLayout: [
        { section: 'hot', span: 1 },
        { section: 'invites', span: 2 },
        { section: 'wearing-now', span: 3 },
        { section: 'popular', span: 1 },
        { section: 'quick-launch', span: 3 }
      ]
    })
    expect(blocks(read.dashboardLayout)).toEqual([
      'stats',
      'hot 2',
      'invites 4',
      'wearing-now',
      'popular 2',
      'quick-launch'
    ])
    for (const dashboardLayout of ['hot', [{ section: 'hot', span: { valueOf: null } }]]) {
      expect(
        blocks(parseSettings({ version: 35, dashboardLayout }).dashboardLayout).sort()
      ).toEqual(blocks(defaultDashboardLayout()).sort())
    }
  })

  it.each([
    ['the first of the two', {}, { hot: true, popular: false }],
    ['the one still on', { dashboardPopularNow: false }, { hot: false, popular: true }],
    [
      'the first, with both off',
      { dashboardPopularNow: false, hotInstancesEnabled: false },
      { hot: true, popular: false }
    ]
  ])('v36: the picture cards stay on %s', (_which, switches, compact) => {
    const dashboardLayout = [{ section: 'popular', span: 4 }, { section: 'hot' }]
    const read = parseSettings({ version: 36, dashboardLayout, ...switches })
    expect(read.dashboardCompact).toEqual(compact)
  })
})
