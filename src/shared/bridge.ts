import type { IpcEvents, IpcInvoke } from './ipc'

/** `window.vrx` methods that ask main and get an answer, each on its own channel. */
export const BRIDGE_CALLS = {
  setExploreActive: 'set-explore-active',
  getExplore: 'get-explore',
  getExploreWorld: 'get-explore-world',
  cancelExploreWorld: 'cancel-explore-world',
  getExploreImage: 'get-explore-image',
  joinExploreRoom: 'join-explore-room',
  /** World references only; main resolves them to the platform's world ID. */
  setHomeWorld: 'set-home-world',
  /** The signed-in user's own rating of a world main already showed. */
  getWorldRating: 'get-world-rating',
  /** Set or clear that rating. `value: null` clears it. */
  setWorldRating: 'set-world-rating',
  getFriends: 'get-friends',
  getAvatarLibrary: 'get-avatar-library',
  getCurrentAvatar: 'get-current-avatar',
  getAvatarDetails: 'get-avatar-details',
  /** Avatar IDs only; main switches only to an avatar it listed. */
  switchAvatar: 'switch-avatar',
  getProfile: 'get-profile',
  getProfileWorlds: 'get-profile-worlds',
  getProfileGroups: 'get-profile-groups',
  searchCommunity: 'search-community',
  getWorldList: 'get-world-list',
  getPlayersOnline: 'get-players-online',
  getMyGroups: 'get-my-groups',
  getOwnProfile: 'get-own-profile',
  saveOwnProfile: 'save-own-profile',
  getRelationship: 'get-relationship',
  socialAction: 'social-action',
  getLinkedProfiles: 'get-linked-profiles',
  changeLinkedProfile: 'change-linked-profile',
  getAuthStatus: 'get-auth-status',
  login: 'login',
  verify2fa: 'verify-2fa',
  importSession: 'import-session',
  logout: 'logout',
  /** Friend IDs only; instance identifiers never cross from the renderer. */
  joinInstance: 'join-instance',
  /** What Join would do now: start the game, or use the copy that is already open. */
  getJoinHandoff: 'get-join-handoff',
  launchGame: 'launch-game',
  getAppStatus: 'get-app-status',
  getPerformance: 'get-performance',
  getLoginItem: 'get-login-item',
  /** The newest activity per platform; reading it makes no platform request. */
  getActivity: 'get-activity',
  /** One page of older saved activity, or of one friend's. Local only. */
  getActivityPage: 'get-activity-page',
  /** What VRX has saved about a friendship: friends since, earlier names. */
  getFriendHistory: 'get-friend-history',
  /** One page of the instance log: the rooms the user was in. Local only. */
  getInstanceVisits: 'get-instance-visits',
  /** Who was there during one visit. Local only. */
  getInstanceVisitPeople: 'get-instance-visit-people',
  /** Forget these platforms' instance log. */
  clearInstanceLog: 'clear-instance-log',
  /** Forget only what the Activity page shows: its platforms and kind, saved
   *  entries included. */
  clearActivity: 'clear-activity',
  openUrl: 'open-url',
  openLogsFolder: 'open-logs-folder',
  openBugReport: 'open-bug-report',
  /** One test alert to XSOverlay; main sends it to this computer only. */
  testVrAlert: 'test-vr-alert',
  /** The user's background picture; main owns the file and the picking dialog. */
  getAppBackground: 'get-app-background',
  chooseAppBackground: 'choose-app-background',
  clearAppBackground: 'clear-app-background',
  exportData: 'export-data',
  importVrcxHistory: 'import-vrcx-history',
  backupHistory: 'backup-history',
  restoreHistory: 'restore-history',
  /** Scheduled local backups. The answers carry a folder name, never a path. */
  getAutoBackup: 'get-auto-backup',
  chooseAutoBackupFolder: 'choose-auto-backup-folder',
  resetAutoBackupFolder: 'reset-auto-backup-folder',
  restoreAutoBackup: 'restore-auto-backup',
  /** The inbox: rows the sockets delivered while VRX was open. */
  getInbox: 'get-inbox',
  joinInvite: 'join-invite',
  /** Hide a row in VRX only; nothing reaches the platform. */
  dismissInboxItem: 'dismiss-inbox-item',
  clearInbox: 'clear-inbox',
  /** Accept or decline one friend request row; main looks the row up itself. */
  answerFriendRequest: 'answer-friend-request',
  /** Send a friend request to someone a search listed this session. */
  sendFriendRequest: 'send-friend-request',
  getSettings: 'get-settings',
  saveSettings: 'save-settings',
  getUpdaterState: 'updater:get-state',
  checkForUpdates: 'updater:check',
  downloadUpdate: 'updater:download',
  installUpdate: 'updater:install',
  getFriendNote: 'get-friend-note',
  setFriendNote: 'set-friend-note',
  syncFriendNote: 'sync-friend-note',
  /** Local friend picks for alerts (per signed-in account). */
  getAlertPicks: 'get-alert-picks',
  setAlertPick: 'set-alert-pick',
  setFriendAlert: 'set-friend-alert',
  /** Favorite friends and worlds, kept only in VRX (per signed-in account). */
  getFavoriteFriends: 'get-favorite-friends',
  setFavoriteFriend: 'set-favorite-friend',
  getFavoriteWorlds: 'get-favorite-worlds',
  setFavoriteWorld: 'set-favorite-world',
  /** Favorites in the user's own VRChat or ChilloutVR account. */
  getGameFavorites: 'get-game-favorites',
  setGameFavorite: 'set-game-favorite'
} as const satisfies Record<string, keyof IpcInvoke>

/** `window.vrx` methods that listen to a push from main. Each returns an unsubscribe. */
export const BRIDGE_EVENTS = {
  onExploreChanged: 'explore-changed',
  onLinkedProfilesChanged: 'linked-profiles-changed',
  /** The activity list or the instance log changed (coalesced). */
  onActivityChanged: 'activity-changed',
  /** A scheduled backup, its folder, or a restore changed. */
  onAutoBackupChanged: 'auto-backup-changed',
  /** The inbox changed; read it again. */
  onInboxChanged: 'inbox-changed',
  /** Live adapter events pushed from main (VRX-146). */
  onFriendEvent: 'friend-event',
  /** Per-platform identity changes clear renderer-owned account data (VRX-24). */
  onIdentityBoundary: 'identity-boundary',
  /** Main ended Do not disturb because a game started. */
  onDoNotDisturbChanged: 'do-not-disturb-changed',
  /** Live updater state pushes from main (VRX-113). */
  onUpdaterStateChanged: 'updater:state-changed'
} as const satisfies Record<string, keyof IpcEvents>

type Calls = typeof BRIDGE_CALLS
type Events = typeof BRIDGE_EVENTS
type Rendition = 'avatar' | 'picture'

export type VrxBridge = {
  -readonly [Name in keyof Calls]: (
    req: IpcInvoke[Calls[Name]]['req']
  ) => Promise<IpcInvoke[Calls[Name]]['res']>
} & {
  -readonly [Name in keyof Events]: (
    callback: (event: IpcEvents[Events[Name]]) => void
  ) => () => void
} & {
  getAvatar: (url: string, rendition?: Rendition) => Promise<IpcInvoke['get-avatar']['res']>
  /** A picture main already keeps in memory or on disk; never a download. */
  getKeptAvatar: (url: string, rendition?: Rendition) => Promise<IpcInvoke['get-avatar']['res']>
  /** The settings-backed document attributes are ready for the first reveal. */
  notifyRendererHydrated: () => void
  /** Native hot-instance toast click → Dashboard (VRX-85). */
  onNavigateToDashboard: (
    callback: (event: IpcEvents['navigate-to-dashboard']) => void
  ) => () => void
}
