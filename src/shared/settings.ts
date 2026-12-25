/**
 * VRX settings: what is saved, the defaults, and how an older file is read.
 *
 * Every field falls back to its own default (`.catch` covers a missing key and
 * a bad value), so one damaged value never costs the rest of the file.
 *
 * Bundled into the sandboxed renderer too: no `electron` or `node` imports.
 * Main keeps the file; see `src/main/services/settings.ts`.
 */
import { z } from 'zod'
import {
  HOT_INSTANCE_THRESHOLD,
  HOT_INSTANCE_THRESHOLD_MAX,
  HOT_INSTANCE_THRESHOLD_MIN
} from './constants'
import {
  BACKGROUND_GLOWS,
  BACKGROUND_PICTURE_FADES,
  normalizeSidebarOrder,
  SIDEBAR_PAGES,
  DRAWER_OPENERS,
  FRIEND_ALERT_SCOPES,
  FRIEND_LIST_SECTIONS,
  FRIEND_SORTS,
  JOIN_MODE_PREFERENCES,
  LABEL_SCHEMES,
  RECONCILE_INTERVALS,
  START_WITH_COMPUTER,
  THEMES,
  UPDATE_CHANNELS,
  VR_ALERT_DURATIONS,
  VRCHAT_OPEN_GAME_JOINS
} from './types'
import { ACTIVITY_FILTERS, ACTIVITY_KEEP_FOR } from './activity'
import {
  AUTO_BACKUP_INTERVALS,
  AUTO_BACKUP_KEEP_DEFAULT,
  AUTO_BACKUP_KEEP_MAX,
  AUTO_BACKUP_KEEP_MIN
} from './autoBackup'
import { DO_NOT_DISTURB_CHOICES } from './doNotDisturb'
import { defaultDashboardLayout, normalizeDashboardLayout } from './dashboardLayout'
import { isRecord } from './isRecord'

/** Goes up with every new field, so an older VRX that opens the file leaves it
 *  alone (`shouldPersistSettings`) instead of saving it without that field. */
export const SETTINGS_VERSION = 37 as const

const SettingsSchema = z.object({
  /** Global platform selection and the approved discovery world total. */
  platformFilter: z.enum(['all', 'vrchat', 'chilloutvr']).catch('all'),
  exploreWorldsShown: z.union([z.literal(2), z.literal(4), z.literal(6)]).catch(4),
  /** Dashboard features default on; child preferences survive disabling. */
  dashboardPopularNow: z.boolean().catch(true),
  hotInstancesEnabled: z.boolean().catch(true),
  /** The worn avatar per platform, and the latest invite per platform, under the
   *  Dashboard numbers. Hiding either keeps the Avatars and Inbox pages. */
  dashboardWearingNow: z.boolean().catch(true),
  dashboardInvites: z.boolean().catch(true),
  /** The Quick launch row: one button per platform that starts the game. */
  dashboardQuickLaunch: z.boolean().catch(true),
  /** Where each Dashboard block sits, the number row included: the order, and
   *  each block's width in sixths of the row (2, 3, 4 or 6). */
  dashboardLayout: z
    .array(z.unknown())
    .max(16)
    .transform(normalizeDashboardLayout)
    .catch(defaultDashboardLayout()),
  /** Short cards for Hot Instances and Popular now. Each one is its own.
   *  Off is the picture card. A missing value keeps the look a new install
   *  shows: Hot Instances full, Popular now compact. */
  dashboardCompact: z
    .object({
      hot: z.boolean().catch(false),
      popular: z.boolean().catch(true)
    })
    .catch({ hot: false, popular: true }),
  /** Sections with nothing to show (no invites, no hot instances) step aside.
   *  Off shows their empty states. It does not change anyone's card style. */
  dashboardHideEmpty: z.boolean().catch(true),
  /** The order of the sidebar pages. Settings is not in it and always sits last.
   *  Unknown or repeated entries drop and missing ones are appended. */
  sidebarOrder: z
    .array(z.unknown())
    .max(32)
    .transform(normalizeSidebarOrder)
    .catch([...SIDEBAR_PAGES]),
  /** A right-click on the sidebar or the Dashboard offers to reorder them by
   *  dragging. Off leaves that to Settings. */
  quickReorder: z.boolean().catch(true),
  /** Optional sidebar pages. Hiding a page keeps its Dashboard section and alerts. */
  showHotInstancesPage: z.boolean().catch(true),
  showExplorePage: z.boolean().catch(true),
  /** The Activity page. Off also stops VRX keeping activity and forgets what it kept. */
  showActivityPage: z.boolean().catch(true),
  /** Which kind the Activity page lists. Filters the view only; nothing is lost. */
  activityFilter: z.enum(ACTIVITY_FILTERS).catch('all'),
  /** How long activity stays saved on this computer. `session` saves nothing
   *  and removes what was saved; a shorter choice removes what is older. */
  activityKeepFor: z.enum(ACTIVITY_KEEP_FOR).catch('90d'),
  /** The Inbox page. Hiding it keeps its alerts, which have their own switches. */
  showInboxPage: z.boolean().catch(true),
  /** The Search page (people and worlds on both platforms). */
  showSearchPage: z.boolean().catch(true),
  /** The Groups page (the user's own groups, read only). */
  showGroupsPage: z.boolean().catch(true),
  /** The "playing now" line under the Dashboard numbers: everyone on each platform. */
  dashboardPlayersOnline: z.boolean().catch(true),
  /** First-run welcome setup is waiting. Missing or invalid data never starts it:
   *  main marks only a brand-new install. */
  setupPending: z.boolean().catch(false),
  /** The version the file was saved with (`SETTINGS_VERSION`). */
  version: z.number().int().nonnegative().catch(SETTINGS_VERSION),
  /** UI theme; `system` follows the OS. Values sourced from `@shared/types` THEMES. */
  theme: z.enum(THEMES).catch('system'),
  /** Instance-pill naming scheme (DESIGN.md §6 label rule). Values from `@shared/types` LABEL_SCHEMES. */
  labelScheme: z.enum(LABEL_SCHEMES).catch('vrchat'),
  /** Min friends in one instance for the dashboard hot grid (VRX-78). Out-of-range/invalid → the default. */
  hotInstanceThreshold: z
    .number()
    .int()
    .min(HOT_INSTANCE_THRESHOLD_MIN)
    .max(HOT_INSTANCE_THRESHOLD_MAX)
    .catch(HOT_INSTANCE_THRESHOLD),
  /** Friends-list presence sections the user collapsed (VRX-67). Offline is collapsed by default. */
  collapsedFriendSections: z.array(z.enum(FRIEND_LIST_SECTIONS)).catch(['offline']),
  /** The order inside each friends-list group. Groups stay; the name breaks ties. */
  friendSort: z.enum(FRIEND_SORTS).catch('name'),
  /** Native friend-transition alert toggles (VRX-84). */
  // VRX-205 (owner, 2026-07-11): QUIET DEFAULTS — every alert ships OFF; the
  // user opts in.
  notifyFriendOnline: z.boolean().catch(false),
  notifyFriendInGame: z.boolean().catch(false),
  notifyFriendOffline: z.boolean().catch(false),
  /** Native hot-instance crossing alert (VRX-85). Ships OFF like every alert (VRX-205). */
  notifyHotInstance: z.boolean().catch(false),
  /** Who the three friend alerts above cover (owner, 2026-10-27). `picked` limits
   *  them to the friends chosen in the details panel; hot-instance alerts are
   *  about groups and stay unaffected. Default everyone keeps today's behavior. */
  friendAlertScope: z.enum(FRIEND_ALERT_SCOPES).catch('everyone'),
  /** Native alerts for a new invite or invite request, and a new friend request. Off by default. */
  notifyInvites: z.boolean().catch(false),
  notifyFriendRequests: z.boolean().catch(false),
  /** Also show every alert switched on above in the VR headset through XSOverlay,
   *  over this computer only. Off by default; the switches above still pick which alerts fire. */
  vrOverlayAlerts: z.boolean().catch(false),
  /** How long each VR alert stays in view. */
  vrOverlayAlertDuration: z.enum(VR_ALERT_DURATIONS).catch('medium'),
  /** Mute every desktop and VR alert. `1h` and `3h` also store a deadline. */
  doNotDisturb: z.enum(DO_NOT_DISTURB_CHOICES).catch('off'),
  /** Epoch milliseconds when a timed mute ends. Null for off and until-off.
   *  A past number is off at read time and is not rewritten here. */
  doNotDisturbUntil: z.number().finite().nullable().catch(null),
  /** Turn the mute off when VRChat or ChilloutVR starts on this computer. */
  doNotDisturbEndOnGameStart: z.boolean().catch(false),
  /** Also mute while the signed-in VRChat status is Ask Me or Do Not Disturb.
   *  Read only. ChilloutVR has no status, so it never mutes through this. */
  doNotDisturbFollowStatus: z.boolean().catch(false),
  /** The sidebar mute button. Off only hides it. Do not disturb itself is unchanged. */
  showSidebarDoNotDisturb: z.boolean().catch(true),
  /** Background aurora intensity (owner-ratified 2026-07-17). `standard` is the new default;
   *  `off` hides the glow (owner, 2026-10-26). */
  backgroundGlow: z.enum(BACKGROUND_GLOWS).catch('standard'),
  /** Fade over the user's own background picture. The picture itself is a file
   *  main keeps in app storage, never a setting. */
  backgroundPictureFade: z.enum(BACKGROUND_PICTURE_FADES).catch('medium'),
  /** Friends-list background reconcile cadence (VRX-77). The WebSocket remains the
   *  live path; an hour matches VRCX. */
  reconcileInterval: z.enum(RECONCILE_INTERVALS).catch('1h'),
  /** Friend-drawer POINTER opener surface (VRX-228): `card` = the whole row opens
   *  (default, owner ruling 2026-07-27 — Join pill still wins), `avatar` = the
   *  VRX-225 avatar-only behavior. Values from `@shared/types` DRAWER_OPENERS. */
  drawerOpener: z.enum(DRAWER_OPENERS).catch('card'),
  /** Whether Join actions may launch the game (VRX-39). Default ON for existing behavior. */
  allowJoinInstances: z.boolean().catch(true),
  /** Whether a Join action asks for confirmation before launching (VRX-210). */
  confirmJoin: z.boolean().catch(true),
  /** Preferred Join launch mode (VRX-210). `ask` defers the choice to each Join action. */
  joinMode: z.enum(JOIN_MODE_PREFERENCES).catch('ask'),
  /** Join sends you into VRChat or ChilloutVR when it is already open on this
   *  computer, instead of starting a second copy. Off always starts the game. */
  joinOpenGame: z.boolean().catch(true),
  /** How VRChat joins when it is already open. Main falls back to `invite`
   *  wherever the game cannot take the join directly. */
  vrchatOpenGameJoin: z.enum(VRCHAT_OPEN_GAME_JOINS).catch('go'),
  /** Friend notes are also saved to the user's own VRChat or ChilloutVR account,
   *  as VRCX and CVRX do. Off keeps notes on this computer only. */
  saveNotesToAccounts: z.boolean().catch(true),
  /** Stars also show and change the favorites in the user's own VRChat and
   *  ChilloutVR accounts, as VRCX and CVRX do. Off keeps stars in VRX only
   *  and reads nothing. */
  useGameFavorites: z.boolean().catch(true),
  /** VRX opens when the user signs in to this computer: with its window, or
   *  waiting in the tray. Off by default; main mirrors it to the operating
   *  system's own startup list and nothing else reads it. */
  startWithComputer: z.enum(START_WITH_COMPUTER).catch('off'),
  /** Opt-in automatic update download (VRX-113). Default OFF — consent-first. */
  autoUpdate: z.boolean().catch(false),
  /**
   * Update feed. `stable` reads only public releases. Anything else, including
   * a missing or unknown value, stays on stable so a bad patch cannot opt in
   * to a prerelease feed.
   */
  updateChannel: z.enum(UPDATE_CHANNELS).catch('stable'),
  /** A local copy of this computer's VRX data while VRX is open. Off until
   *  the user turns it on. Nothing is uploaded. */
  autoBackup: z.boolean().catch(false),
  /** How far apart those copies are. */
  autoBackupInterval: z.enum(AUTO_BACKUP_INTERVALS).catch('daily'),
  /** How many copies to keep. Missing values and anything outside 1 to 20 become 5. */
  autoBackupKeep: z
    .number()
    .int()
    .min(AUTO_BACKUP_KEEP_MIN)
    .max(AUTO_BACKUP_KEEP_MAX)
    .catch(AUTO_BACKUP_KEEP_DEFAULT)
})

export type Settings = z.infer<typeof SettingsSchema>

/** Every field's default. */
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({})

type SettingsFile = Record<string, unknown>

/** The Dashboard order up to v34: a list of sections, and before v21 only which
 *  of Popular now and Hot Instances came first. */
function sectionsBeforeLayout(file: SettingsFile): unknown[] {
  if (Array.isArray(file.dashboardSections)) return file.dashboardSections
  return file.dashboardSectionOrder === 'popular-first'
    ? ['quick-launch', 'wearing-now', 'invites', 'popular', 'hot']
    : []
}

/**
 * What a file saved at version N needs on its way up. A version that is not
 * here only added fields, and those start at their defaults.
 */
const MIGRATIONS: Readonly<Record<number, (file: SettingsFile) => SettingsFile>> = {
  // Up to v11 the hot-instance alert also needed the Dashboard's Hot Instances
  // switch. An alert that was muted that way stays off.
  11: (file) => ({
    ...file,
    notifyHotInstance: file.notifyHotInstance === true && file.hotInstancesEnabled !== false
  }),
  // The background re-sync default went from 5 minutes to 1 hour. A file holds
  // every field, so a saved `5m` is almost always that old default and not a
  // choice. The user can still pick 5 minutes again.
  13: (file) => ({
    ...file,
    reconcileInterval: file.reconcileInterval === '5m' ? '1h' : file.reconcileInterval
  }),
  // Quick launch goes to the top of a saved Dashboard order, where a new
  // install shows it. Missing sections are added at the bottom.
  30: (file) =>
    Array.isArray(file.dashboardSections) && !file.dashboardSections.includes('quick-launch')
      ? { ...file, dashboardSections: ['quick-launch', ...(file.dashboardSections as unknown[])] }
      : file,
  // The Dashboard order becomes a layout, with every section full width.
  34: (file) => ({
    ...file,
    dashboardLayout: sectionsBeforeLayout(file).map((section) => ({ section }))
  }),
  // Widths count sixths of the row and no longer thirds.
  35: (file) => ({
    ...file,
    dashboardLayout:
      Array.isArray(file.dashboardLayout) &&
      file.dashboardLayout.map((cell: unknown) =>
        isRecord(cell) && typeof cell.span === 'number' ? { ...cell, span: cell.span * 2 } : cell
      )
  }),
  // Hot Instances and Popular now each get a short-cards switch. Until then the
  // first one on screen had the picture cards, so that one keeps them.
  36: (file) => {
    const layout = Array.isArray(file.dashboardLayout) ? file.dashboardLayout : []
    const both = normalizeDashboardLayout(layout)
      .map((cell) => cell.section)
      .filter((section) => section === 'hot' || section === 'popular')
    const shown = both.filter(
      (section) => file[section === 'hot' ? 'hotInstancesEnabled' : 'dashboardPopularNow'] !== false
    )
    const pictures = shown[0] ?? both[0]
    return {
      ...file,
      dashboardCompact: { hot: pictures !== 'hot', popular: pictures !== 'popular' }
    }
  }
}

/** The version a file was saved with. One without a usable version is taken as it is. */
function versionOf(file: SettingsFile): number {
  const { version } = file
  return typeof version === 'number' && Number.isInteger(version) && version >= 0
    ? version
    : SETTINGS_VERSION
}

/**
 * Settings from whatever was saved, brought up to this version. Never throws:
 * unknown keys go, and anything missing or unusable gets its default. A file
 * from a newer VRX keeps its version, which is how the app knows not to save.
 */
export function parseSettings(raw: unknown): Settings {
  let file = isRecord(raw) ? raw : {}
  const saved = versionOf(file)
  for (let version = saved; version < SETTINGS_VERSION; version += 1) {
    file = MIGRATIONS[version]?.(file) ?? file
  }
  return SettingsSchema.parse({ ...file, version: Math.max(saved, SETTINGS_VERSION) })
}

/** Whether this VRX may save over a file: not one from a newer VRX, whose
 *  extra fields would be lost for good. */
export function shouldPersistSettings(raw: unknown): boolean {
  return versionOf(isRecord(raw) ? raw : {}) <= SETTINGS_VERSION
}
