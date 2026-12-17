/**
 * VRX settings schema + migration runner (VRX-23)
 *
 * Single source of truth for persisted user settings: a Zod schema with
 * per-field resilient fallbacks (`.catch` covers BOTH a missing key and an
 * invalid value — degrade to the default, never throw), a versioned migration
 * runner, and `parseSettings` — the safe load path that migrates, strips
 * unknown keys, and fills missing ones with defaults.
 *
 * ⚠️ Bundled into the RENDERER (sandboxed). Keep PURE: no `electron`/`node`
 * imports. Persistence (electron-store) lives in the main process —
 * see `src/main/services/settings.ts`.
 *
 * Catalog scope (intentionally minimal, designed to grow): each field is sourced
 * from an existing decision, not invented —
 *   theme, density        → docs/DESIGN.md (dark default + light parity; density modes)
 *   language              → i18next (src/renderer/src/i18n)
 *   firstRunDisclaimerAcknowledged → M2 architecture decision #5 (unofficial-API disclaimer)
 *   telemetryEnabled      → privacy-first default OFF (cf. VRX-96 opt-in telemetry)
 *   labelScheme           → DESIGN.md §6 label rule (VRX-183; VRChat-scheme default per VRX-182)
 *   hotInstanceThreshold  → §9 dashboard hot grid (VRX-78; default from HOT_INSTANCE_THRESHOLD)
 *   collapsedFriendSections → friends-list presence-section grouping (VRX-67; Offline collapsed by default)
 *   notifyFriend*          → native friend transition alerts (VRX-84; ALL opt-in, VRX-205)
 *   notifyHotInstance      → hot-instance threshold crossings (VRX-85; opt-in, VRX-205)
 *   friendAlertScope       → everyone, or only picked friends, for friend alerts (owner, 2026-10-27;
 *                            default everyone; the picks are per account in SocialStore)
 *   reconcileInterval      → friends-list background safety-net cadence (VRX-77; WS remains live path;
 *                            1h default matches VRCX, v14)
 *   drawerOpener           → friend-drawer pointer opener surface (VRX-228; whole-card default, owner ruling 2026-07-27)
 *   allowJoinInstances     → whether VRX may launch a friend's instance (VRX-39; default ON)
 *   confirmJoin            → whether joining requires confirmation (VRX-210; confirmation default ON)
 *   joinMode               → preferred launch mode (VRX-210; ask every time by default)
 *   joinOpenGame           → Join uses a game that is already open instead of starting it
 *                            again, as VRCX and CVRX do (owner, 2026-10-27; default ON)
 *   vrchatOpenGameJoin     → how VRChat joins when open: go there, or a self-invite
 *                            (owner, 2026-10-27; default go there)
 *   autoUpdate             → opt-in automatic download of updates (VRX-113; default OFF)
 *   updateChannel          → stable, beta, or dev feed (default stable; invalid values stay stable)
 *   dashboardSectionOrder  → which of Popular now and Hot Instances comes first. The card
 *                            style is `dashboardCompact`. This field stays so an older build
 *                            keeps that order.
 *   dashboardCompact       → short cards for Hot Instances and Popular now, each on its own
 *                            (owner, 2026-12-17; v37). A file from v36 keeps the look it had:
 *                            the earlier of those two stays on picture cards.
 *   dashboardWearingNow, dashboardInvites → the Dashboard's worn-avatar and latest-invite
 *                            sections (owner, 2026-10-27; default shown, v21)
 *   dashboardSections      → the order of every Dashboard section below the numbers (owner,
 *                            2026-10-27; v21). `dashboardLayout` owns that order. This list is
 *                            the same order without widths, kept for older builds.
 *   dashboardQuickLaunch   → the Dashboard's Quick launch row: one button per platform that
 *                            starts the game without joining anyone (owner, 2026-11-18;
 *                            default shown, v31)
 *   autoBackup             → a local copy while VRX is open (owner, 2026-11-25; default off, v32)
 *   autoBackupInterval     → daily, every 3 days, or weekly (default daily)
 *   autoBackupKeep         → how many of those copies to keep, 1 to 20 (default 5)
 *   dashboardHideEmpty     → Dashboard sections with nothing to show step aside so the rest
 *                            use the space (owner, 2026-10-27; default on, v21)
 *   showHotInstancesPage, showExplorePage → optional sidebar pages (owner, 2026-10-20; default shown)
 *   sidebarOrder           → the order of the sidebar pages; Settings always stays last
 *                            (owner, 2026-11-15; v29)
 *   quickReorder           → right-click the sidebar or the Dashboard to drag things into
 *                            place (owner, 2026-11-15; default on, v29)
 *   showActivityPage       → the Activity page and its in-memory record (owner, 2026-10-27; default on)
 *   activityFilter         → which kind the Activity page lists (owner, 2026-10-27; all)
 *   activityKeepFor        → how long activity stays saved on this computer (owner,
 *                            2026-11-15; default 90 days, v30). `session` saves nothing.
 *   showInboxPage          → optional Inbox page (owner, 2026-10-27; default shown, v20)
 *   notifyInvites, notifyFriendRequests → inbox alerts (owner, 2026-10-27; opt-in like every alert, v20)
 *   vrOverlayAlerts, vrOverlayAlertDuration → the same alerts in the VR headset through
 *                            XSOverlay, which VRCX and CVRX both support (owner, 2026-10-31;
 *                            default off, v22)
 *   doNotDisturb, doNotDisturbUntil, doNotDisturbEndOnGameStart,
 *   doNotDisturbFollowStatus → mute every alert (owner, 2026-11-25; default off, v33)
 *   showSidebarDoNotDisturb → the sidebar mute button (owner, 2026-11-25; default shown, v34).
 *                            Hiding it changes no mute.
 *   backgroundPictureFade  → how much the user's own background picture fades (owner, 2026-10-26)
 *   saveNotesToAccounts    → friend notes also go to the user's own account, as in VRCX and
 *                            CVRX (owner, 2026-11-01; default on, v24)
 *   useGameFavorites       → stars also use the favorites in the user's own accounts, as in
 *                            VRCX and CVRX (owner, 2026-11-01; default on, v26)
 *   friendSort             → the order inside each friends-list group: Name, Recent, World
 *                            or Joinable (owner, 2026-11-02; default name, v27)
 *   setupPending           → first-run welcome setup is waiting (owner, 2026-10-20; main sets it
 *                            only for a brand-new settings file or "Run setup again")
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
  DASHBOARD_SECTION_ORDERS,
  DASHBOARD_SECTIONS,
  dashboardSectionOrderOf,
  dashboardSectionsFromOrder,
  normalizeDashboardSections,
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
import {
  defaultDashboardLayout,
  layoutFromUnknownSections,
  migrateV35Layout,
  normalizeDashboardLayout,
  dashboardSectionsFromLayout
} from './dashboardLayout'

/** Additive-at-the-same-version fields can be silently stripped and rewritten by
 *  an older build during a downgrade round-trip. Versioning the addition makes
 *  that older build refuse persistence via shouldPersistSettings, preserving the
 *  user's newer choice even though the migration itself is identity-only. */
export const SETTINGS_VERSION = 37 as const

const SettingsSchema = z.object({
  /** Global platform selection and the approved discovery world total. */
  platformFilter: z.enum(['all', 'vrchat', 'chilloutvr']).catch('all'),
  exploreWorldsShown: z.union([z.literal(2), z.literal(4), z.literal(6)]).catch(4),
  /** Dashboard features default on; child preferences survive disabling. */
  dashboardPopularNow: z.boolean().catch(true),
  hotInstancesEnabled: z.boolean().catch(true),
  /** Which of Popular now and Hot Instances comes first. Card style is
   *  `dashboardCompact`. Kept so an older build still shows that order. */
  dashboardSectionOrder: z.enum(DASHBOARD_SECTION_ORDERS).catch('hot-first'),
  /** The worn avatar per platform, and the latest invite per platform, under the
   *  Dashboard numbers. Hiding either keeps the Avatars and Inbox pages. */
  dashboardWearingNow: z.boolean().catch(true),
  dashboardInvites: z.boolean().catch(true),
  /** The Quick launch row: one button per platform that starts the game. */
  dashboardQuickLaunch: z.boolean().catch(true),
  /** The order of every section below the Dashboard numbers. Unknown or repeated
   *  entries drop and missing ones are appended; a file without it takes the order
   *  from `dashboardSectionOrder` (see `parseSettings`). */
  dashboardSections: z
    .array(z.unknown())
    .max(16)
    .transform(normalizeDashboardSections)
    .catch([...DASHBOARD_SECTIONS]),
  /**
   * Where each Dashboard block sits. `dashboardSections` is the same order
   * without the number row or the widths, kept so an older build still shows
   * that order. A file without this field is built from that list (see
   * `parseSettings`). A span is a count of sixths (2, 3, 4 or 6).
   */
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
   *  main marks only a brand-new install (see `freshInstallSettings`). */
  setupPending: z.boolean().catch(false),
  /** Schema version of the persisted object; drives {@link runMigrations}. */
  version: z.number().int().nonnegative().catch(SETTINGS_VERSION),
  /** UI theme; `system` follows the OS. Values sourced from `@shared/types` THEMES. */
  theme: z.enum(THEMES).catch('system'),
  /** UI language as an i18next code (e.g. `en`). Unknown locales fall back in the i18n layer. */
  language: z.string().min(2).max(35).catch('en'),
  /** Layout density. */
  density: z.enum(['comfortable', 'compact']).catch('comfortable'),
  /** Whether the user acknowledged the unofficial-API first-run disclaimer. */
  firstRunDisclaimerAcknowledged: z.boolean().catch(false),
  /** Remembered permission for external CVR session discovery at startup. */
  cvrSessionImportChoice: z.enum(['ask', 'skip', 'import']).catch('ask'),
  /** Opt-in crash/usage telemetry; OFF by default. */
  telemetryEnabled: z.boolean().catch(false),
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
  // user opts in (and VRX-203's follow-a-friend becomes the natural opt-in
  // path). Default-value change only: no shape change, no SETTINGS_VERSION
  // bump; persisted files keep their explicit values.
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
  /** Friends-list background reconcile cadence (VRX-77). The WebSocket remains the live path. */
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

/** Canonical defaults — every field's fallback, materialized from an empty object. */
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({})

/** A migration transforms the persisted shape from version N to N+1. */
export type SettingsMigration = (prev: Record<string, unknown>) => Record<string, unknown>

/** The short-card choice that matches the old "first shown section shows pictures" rule.
 *  A section switched off was not shown, so only the ones still on compete. */
function compactFromLegacyOrder(prev: Record<string, unknown>): {
  hot: boolean
  popular: boolean
} {
  const indexes = legacySectionIndexes(prev)
  const showing = (['hot', 'popular'] as const).filter((section) => sectionIsOn(prev, section))
  const order = showing.length > 0 ? showing : (['hot', 'popular'] as const)
  const earlier = earlierSection(order, indexes, prev.dashboardSectionOrder)
  return { hot: earlier !== 'hot', popular: earlier !== 'popular' }
}

function sectionIsOn(prev: Record<string, unknown>, section: 'hot' | 'popular'): boolean {
  const key = section === 'hot' ? 'hotInstancesEnabled' : 'dashboardPopularNow'
  return prev[key] !== false
}

function earlierSection(
  sections: readonly ('hot' | 'popular')[],
  indexes: { hot: number; popular: number },
  orderField: unknown
): 'hot' | 'popular' {
  const ranked = sections.filter((section) => indexes[section] >= 0)
  if (ranked.length >= 2) {
    return indexes.hot < indexes.popular ? 'hot' : 'popular'
  }
  if (ranked.length === 1) return ranked[0] ?? 'hot'
  if (orderField === 'popular-first') return sections.includes('popular') ? 'popular' : 'hot'
  return sections.includes('hot') ? 'hot' : 'popular'
}

function legacySectionIndexes(prev: Record<string, unknown>): { hot: number; popular: number } {
  const layout = prev.dashboardLayout
  if (Array.isArray(layout)) {
    let hot = -1
    let popular = -1
    layout.forEach((item, index) => {
      if (typeof item !== 'object' || item === null) return
      const section = (item as { section?: unknown }).section
      if (section === 'hot') hot = index
      if (section === 'popular') popular = index
    })
    if (hot >= 0 && popular >= 0) return { hot, popular }
  }
  const sections = prev.dashboardSections
  if (Array.isArray(sections)) {
    return { hot: sections.indexOf('hot'), popular: sections.indexOf('popular') }
  }
  return { hot: -1, popular: -1 }
}

/**
 * version N → function producing the version N+1 shape.
 *
 * v1 → v2 through v10 → v11, v12 → v13, v14 → v29, and v31 → v32 are
 * deliberately identity-only: the shape remains schema-compatible, while the
 * version boundary protects newer fields from older-build key stripping during
 * rollback.
 */
const SETTINGS_MIGRATIONS: Readonly<Record<number, SettingsMigration>> = {
  1: (prev) => ({ ...prev }),
  2: (prev) => ({ ...prev }),
  3: (prev) => ({ ...prev }),
  4: (prev) => ({ ...prev }),
  5: (prev) => ({ ...prev }),
  6: (prev) => ({ ...prev }),
  7: (prev) => ({ ...prev }),
  8: (prev) => ({ ...prev }),
  9: (prev) => ({ ...prev }),
  10: (prev) => ({ ...prev }),
  // v11 → v12: up to v11 the hot-instance alert also needed the Dashboard's Hot
  // Instances switch. Since v12 only the alert's own switch gates it, so fold
  // the old gate in: an alert the user had muted that way stays off.
  11: (prev) => ({
    ...prev,
    notifyHotInstance: prev.notifyHotInstance === true && prev.hotInstancesEnabled !== false
  }),
  12: (prev) => ({ ...prev }),
  // v13 → v14: the background re-sync default moved from 5 minutes to 1 hour
  // to match VRCX's friend-list cadence. Settings save every field, so a stored
  // `5m` is almost always the old default rather than a choice; move it too.
  // The user can still pick 5 minutes again.
  13: (prev) => ({
    ...prev,
    reconcileInterval: prev.reconcileInterval === '5m' ? '1h' : prev.reconcileInterval
  }),
  // v14 → v15: `updateChannel` is additive. The version boundary keeps a stored
  // beta or dev choice if an older build loads the file and would otherwise
  // strip the key. Missing values still parse as stable.
  14: (prev) => ({ ...prev }),
  // v15 → v16: `backgroundGlow: 'off'` and `backgroundPictureFade` are
  // additive. The version boundary stops an older build from turning a stored
  // `off` back into standard or stripping the fade.
  15: (prev) => ({ ...prev }),
  // v16 → v17: the Activity page switch and its filters are additive. The
  // version boundary stops an older build from stripping a user's Off.
  16: (prev) => ({ ...prev }),
  // v17 → v18: `friendAlertScope` is additive. The version boundary stops an
  // older build from stripping a stored `picked` and alerting for everyone.
  17: (prev) => ({ ...prev }),
  // v18 → v19: `joinOpenGame` and `vrchatOpenGameJoin` are additive. The
  // version boundary keeps a stored choice if an older build loads the file.
  18: (prev) => ({ ...prev }),
  // v19 → v20: `showInboxPage`, `notifyInvites` and `notifyFriendRequests` are
  // additive. The version boundary stops an older build from stripping them.
  19: (prev) => ({ ...prev }),
  // v20 → v21: `dashboardWearingNow`, `dashboardInvites`, `dashboardSections`
  // and `dashboardHideEmpty` are additive. The
  // version boundary stops an older build from stripping a user's Off.
  20: (prev) => ({ ...prev }),
  // v21 → v22: `vrOverlayAlerts` and `vrOverlayAlertDuration` are additive. The
  // version boundary stops an older build from stripping a user's choice.
  21: (prev) => ({ ...prev }),
  // v22 → v23: `showSearchPage`, `showGroupsPage` and `dashboardPlayersOnline`
  // are additive. The version boundary stops an older build from stripping them.
  22: (prev) => ({ ...prev }),
  // v23 → v24: `collapsedFriendSections` may hold the new `favorites` section.
  // An older build would throw the whole list away (the array falls back to
  // its default), so the version boundary stops it from saving that loss.
  23: (prev) => ({ ...prev }),
  // v24 → v25: `saveNotesToAccounts` is additive. The version boundary stops an
  // older build from stripping a user's Off.
  24: (prev) => ({ ...prev }),
  // v25 → v26: `useGameFavorites` is additive. The version boundary stops an
  // older build from stripping a user's Off.
  25: (prev) => ({ ...prev }),
  // v26 → v27: `friendSort` is additive. The version boundary stops an older
  // build from stripping a user's chosen order.
  26: (prev) => ({ ...prev }),
  // v27 → v28: `startWithComputer` is additive. The version boundary stops an
  // older build from stripping the choice while the computer still starts VRX.
  27: (prev) => ({ ...prev }),
  // v28 → v29: `sidebarOrder` and `quickReorder` are additive. The version
  // boundary stops an older build from stripping the user's order or their Off.
  28: (prev) => ({ ...prev }),
  // v29 → v30: `activityKeepFor` is additive. The version boundary stops an
  // older build from stripping a user's "until VRX closes" or a longer choice.
  29: (prev) => ({ ...prev }),
  // v30 → v31: `dashboardQuickLaunch` and the `quick-launch` Dashboard section.
  // A saved section order gets Quick launch at the top (under the numbers),
  // where a new install shows it; without this it would land at the bottom.
  30: (prev) => {
    const sections: unknown = prev.dashboardSections
    if (!Array.isArray(sections) || sections.includes('quick-launch')) return { ...prev }
    const saved: unknown[] = sections
    return { ...prev, dashboardSections: ['quick-launch', ...saved.slice(0, 15)] }
  },
  // v31 → v32: `autoBackup`, `autoBackupInterval` and `autoBackupKeep` are
  // additive. The version boundary stops an older build from stripping a user's On.
  31: (prev) => ({ ...prev }),
  // v32 → v33: Do not disturb is additive. The version boundary stops an
  // older build from stripping a mute that is still on.
  32: (prev) => ({ ...prev }),
  // v33 → v34: `showSidebarDoNotDisturb` is additive. The version boundary
  // stops an older build from stripping a user's Off and showing the button again.
  33: (prev) => ({ ...prev }),
  // v34 → v35: `dashboardLayout` is the section order plus a column span.
  // Built from the saved list so the dashboard a person already has does not move.
  34: (prev) => {
    if (Array.isArray(prev.dashboardLayout) || !Array.isArray(prev.dashboardSections)) {
      return { ...prev }
    }
    return { ...prev, dashboardLayout: layoutFromUnknownSections(prev.dashboardSections) }
  },
  // v35 → v36: spans are sixths of the row, and each cell says whether a
  // short row expands. A saved 1, 2 or 3 of the old three columns becomes a
  // third, two thirds or full. The order is unchanged. The version boundary
  // stops an older build from rewriting those sixths as the old spans.
  35: (prev) => ({ ...prev, dashboardLayout: migrateV35Layout(prev.dashboardLayout) }),
  // v36 → v37: `dashboardCompact` records the short-card choice for Hot
  // Instances and Popular now. The earlier of those two kept the picture
  // cards, so that one starts with compact off and the later one on. The
  // version boundary stops an older build from dropping a choice and putting
  // the pictures back on whichever section comes first.
  36: (prev) => ({ ...prev, dashboardCompact: compactFromLegacyOrder(prev) })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readVersion(raw: Record<string, unknown>): number {
  const v = raw.version
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0
}

/**
 * Apply registered migrations in order from the raw object's version up to
 * `targetVersion`. `migrations` is injectable for tests.
 *
 * - A file at/above `targetVersion` (written by a newer build) is returned
 *   AS-IS — never down-leveled here — so a rollback stays non-destructive.
 * - version 0 (a pre-versioning file) needs no migration: the schema's defaults
 *   reconcile additive fields; the version is stamped to the target.
 * - A missing migration BETWEEN released versions means one was forgotten —
 *   throw rather than silently stamp old-shaped data as current.
 */
export function runMigrations(
  raw: Record<string, unknown>,
  migrations: Readonly<Record<number, SettingsMigration>> = SETTINGS_MIGRATIONS,
  targetVersion: number = SETTINGS_VERSION
): Record<string, unknown> {
  const fromVersion = readVersion(raw)
  if (fromVersion >= targetVersion) return { ...raw }

  let data: Record<string, unknown> = { ...raw }
  let version = fromVersion
  while (version < targetVersion) {
    const migrate = migrations[version]
    if (!migrate) {
      if (version > 0) {
        throw new Error(`settings: no migration registered for v${version} -> v${version + 1}`)
      }
      // version 0 = a pre-versioning file: adopt via the schema's defaults and stamp
      // the target. NOTE (first real-migration author): this stamps straight to target
      // without running intermediate migrations — correct for genuinely pre-versioned
      // data; revisit only if a v0 file ever needs a real transform.
      break
    }
    data = migrate(data)
    version += 1
  }
  return { ...data, version: targetVersion }
}

/**
 * Load path: migrate raw persisted data, then validate. Resilient to bad DATA —
 * unknown keys are stripped, missing/invalid fields fall back to defaults, and
 * non-object input becomes the defaults. A newer-than-current file yields a
 * sanitized in-memory view with its original version preserved (not down-leveled).
 * Throws only on a developer error — a missing migration between released schema
 * versions (see {@link runMigrations}); callers that must not fail catch and fall back.
 */
export function parseSettings(raw: unknown): Settings {
  const migrated = runMigrations(isRecord(raw) ? raw : {})
  const parsed = SettingsSchema.parse(migrated)
  // The layout owns the Dashboard order. A file from before it existed keeps
  // its section list. The flat list and the older two-section field are written
  // back from the layout so an older build still shows the same order.
  const sections = Array.isArray(migrated.dashboardSections)
    ? parsed.dashboardSections
    : dashboardSectionsFromOrder(parsed.dashboardSectionOrder)
  // The layout owns the order once it has been saved. A file from before it
  // existed (or a migration that could not see a section list) takes its spans
  // from the list, which is how that list was shown.
  const layout = Array.isArray(migrated.dashboardLayout)
    ? parsed.dashboardLayout
    : layoutFromUnknownSections(sections)
  const ordered = dashboardSectionsFromLayout(layout)
  return {
    ...parsed,
    dashboardLayout: layout,
    dashboardSections: ordered,
    dashboardSectionOrder: dashboardSectionOrderOf(ordered)
  }
}

/**
 * Settings for a brand-new install: the defaults with the welcome setup queued.
 * Main uses this only when no settings file exists yet (an empty store), so
 * every existing install, including one with only default choices, skips setup.
 */
export function freshInstallSettings(): Settings {
  return { ...DEFAULT_SETTINGS, setupPending: true }
}

/**
 * Whether a freshly-loaded raw object is safe to write back to disk. False when
 * the on-disk file came from a NEWER build — persisting the parsed (down-leveled)
 * form would strip its forward-compatible fields and lose data on a rollback.
 */
export function shouldPersistSettings(
  raw: unknown,
  currentVersion: number = SETTINGS_VERSION
): boolean {
  return readVersion(isRecord(raw) ? raw : {}) <= currentVersion
}
