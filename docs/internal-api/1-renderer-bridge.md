# 1. Renderer bridge: `window.vrx`

Part of the [internal API catalog](../INTERNAL-API.md). The code is the source of truth: read the file a row names before relying on it.

The sandboxed renderer reaches the main process only through `window.vrx`. [`src/shared/bridge.ts`](../../src/shared/bridge.ts) lists every method with its channel and types the object as `VrxBridge`; [`src/preload/index.ts`](../../src/preload/index.ts) builds it from that list and exposes it with `contextBridge`. Every invoke method is a typed projection of one `IpcInvoke` channel, and [IPC channels](2-ipc-channels.md#2-ipc-channels) names the method for each channel. Every `on…` method subscribes to one push channel and returns an unsubscribe function.

Rule: the bridge is always there, with every method, and main's typed answers are used as they are. Callers do not check for a missing bridge or parse an answer again. A unit test gets a whole one before each test ([`test-utils/setup.ts`](../../src/renderer/src/test-utils/setup.ts)) and gives the answers it needs with `stubBridge({…})`; the design guide installs its fixture bridge. The bridge forwards requests and push payloads unchanged. It adds no authority or policy; its only transformation is the rate-limit error below.

| Symbol | File | Purpose |
| --- | --- | --- |
| `BRIDGE_CALLS` / `BRIDGE_EVENTS` / `VrxBridge` | [`bridge.ts`](../../src/shared/bridge.ts) | Method name to channel, and the bridge type made from it: the invoke methods (both `getAvatar` and `getKeptAvatar` call `get-avatar`), one notify method and the subscriptions, all derived from `@shared/ipc`. The design guide's fixture bridge implements the same type with synthetic data ([design guide fixtures](8-design-guide.md#8-design-guide-fixtures-docsguide)). |
| `window.vrx` | [`index.ts`](../../src/preload/index.ts) | Exposed with `contextBridge.exposeInMainWorld` when context isolation is on. If exposure throws, preload writes to the devtools console, a documented exception to the electron-log rule. A non-isolated window is dev-only. |
| `rate_limited` errors | [`index.ts`](../../src/preload/index.ts) | The private `invoke` wrapper turns Electron's `Error invoking remote method '<channel>': Error: rate_limited` into `Error('rate_limited')`. Other rejections pass through. The renderer query client never retries this error. |
| `notifyRendererHydrated()` | [`index.ts`](../../src/preload/index.ts) | Sends `renderer-hydrated` once settings-backed document attributes are applied. Main shows the window when this and `ready-to-show` have both arrived, or 3 s after `ready-to-show`. |
| `onNavigateToDashboard(cb)` | [`index.ts`](../../src/preload/index.ts) | Preload buffers one `navigate-to-dashboard` push that arrives before the renderer subscribes, replays it on the first subscription, then delivers later pushes directly. |

Reuse the existing renderer owner before adding a direct bridge call:

| Bridge methods | Renderer owner |
| --- | --- |
| `getFriends`, `onFriendEvent`, `onIdentityBoundary` | [`queries/friends.ts`](../../src/renderer/src/queries/friends.ts) and [`hooks/useLiveFriendEvents.ts`](../../src/renderer/src/hooks/useLiveFriendEvents.ts) (mounted once in `App`). Dialogs and hooks also subscribe to fence their own state. |
| `getAvatar`, `getKeptAvatar` | [`hooks/useAvatar.ts`](../../src/renderer/src/hooks/useAvatar.ts) |
| `getAuthStatus`, `login`, `verify2fa`, `importSession`, `logout` | [`queries/auth.ts`](../../src/renderer/src/queries/auth.ts), [`hooks/useAuthFlow.ts`](../../src/renderer/src/hooks/useAuthFlow.ts), and `logout` in [`AccountCard.tsx`](../../src/renderer/src/components/AccountCard.tsx) |
| `getFriendNote`, `setFriendNote`, `syncFriendNote` | [`queries/friendNote.ts`](../../src/renderer/src/queries/friendNote.ts), [`hooks/useFriendNote.ts`](../../src/renderer/src/hooks/useFriendNote.ts) |
| `getAlertPicks`, `setAlertPick` | [`queries/alertPicks.ts`](../../src/renderer/src/queries/alertPicks.ts) |
| `getLinkedProfiles`, `changeLinkedProfile`, `onLinkedProfilesChanged` | [`queries/linkedProfiles.ts`](../../src/renderer/src/queries/linkedProfiles.ts) |
| `getActivity`, `getFriendHistory`, `getInstanceVisits`, `getInstanceVisitPeople`, `onHistoryChanged` | [`queries/history.ts`](../../src/renderer/src/queries/history.ts) |
| `clearActivity`, `clearInstanceLog` | [`components/ActivityView.tsx`](../../src/renderer/src/components/ActivityView.tsx) |
| `importVrcxHistory`, `backupHistory`, `restoreHistory` | [`components/HistoryTransfer.tsx`](../../src/renderer/src/components/HistoryTransfer.tsx) (Activity → Kept) |
| `getAutoBackup`, `onAutoBackupChanged` | [`queries/autoBackup.ts`](../../src/renderer/src/queries/autoBackup.ts) |
| `chooseAutoBackupFolder`, `resetAutoBackupFolder`, `restoreAutoBackup` | [`components/AutoBackupCard.tsx`](../../src/renderer/src/components/AutoBackupCard.tsx) (Settings → Accounts) |
| `joinInstance`, `joinExploreRoom`, `joinInvite` | [`hooks/useJoinInstance.ts`](../../src/renderer/src/hooks/useJoinInstance.ts) |
| `getJoinHandoff` | [`hooks/useJoinHandoff.ts`](../../src/renderer/src/hooks/useJoinHandoff.ts), once per join dialog open |
| `launchGame` | [`components/DashboardQuickLaunch.tsx`](../../src/renderer/src/components/DashboardQuickLaunch.tsx), once per press on a Quick launch button |
| `setExploreActive`, `getExplore`, `getExploreImage`, `getExploreWorld`, `cancelExploreWorld`, `onExploreChanged` | [`hooks/useExploreCoordinator.ts`](../../src/renderer/src/hooks/useExploreCoordinator.ts), [`queries/explore.ts`](../../src/renderer/src/queries/explore.ts), [`hooks/useExploreWorldSelection.ts`](../../src/renderer/src/hooks/useExploreWorldSelection.ts) |
| `getAppStatus` | [`queries/appStatus.ts`](../../src/renderer/src/queries/appStatus.ts) (`useConnectionHealth`, read by `TopBarCounts`), every 7.5 s while the window shows; `useLiveFriendEvents` writes pushed `connection` events into it in between. It reads main's local snapshot and makes no platform request. |
| `getPerformance` | [`PerformanceSettings.tsx`](../../src/renderer/src/components/PerformanceSettings.tsx), every 2 s while Settings → About → Performance is open. Local only. |
| `getLoginItem` | [`queries/loginItem.ts`](../../src/renderer/src/queries/loginItem.ts) (`useLoginItemProblem`, read by Settings → About once the choice is saved) |
| `getSettings`, `saveSettings` | [`hooks/useSettingsPersistence.ts`](../../src/renderer/src/hooks/useSettingsPersistence.ts) |
| `getUpdaterState`, `checkForUpdates`, `downloadUpdate`, `installUpdate`, `onUpdaterStateChanged` | [`hooks/useUpdater.ts`](../../src/renderer/src/hooks/useUpdater.ts) |
| `onDoNotDisturbChanged` | [`hooks/useDoNotDisturbSync.ts`](../../src/renderer/src/hooks/useDoNotDisturbSync.ts) |
| `openUrl`, `openLogsFolder` | [`SettingsView.tsx`](../../src/renderer/src/components/SettingsView.tsx) |
| `exportData` | [`components/ExportDataRow.tsx`](../../src/renderer/src/components/ExportDataRow.tsx) (Settings → Accounts) |
| `getAppBackground`, `chooseAppBackground`, `clearAppBackground` | [`queries/appBackground.ts`](../../src/renderer/src/queries/appBackground.ts), through [`hooks/useBackgroundPicturePicker.ts`](../../src/renderer/src/hooks/useBackgroundPicturePicker.ts) |
| `setHomeWorld` | [`queries/homeWorld.ts`](../../src/renderer/src/queries/homeWorld.ts), from [`HomeWorldControl.tsx`](../../src/renderer/src/components/HomeWorldControl.tsx) on a world sheet |
| `getWorldRating`, `setWorldRating` | [`queries/worldRating.ts`](../../src/renderer/src/queries/worldRating.ts), from [`WorldRatingControl.tsx`](../../src/renderer/src/components/WorldRatingControl.tsx) on a VRChat world sheet |
| `getAvatarLibrary`, `getAvatarDetails`, `switchAvatar` | [`queries/avatarLibrary.ts`](../../src/renderer/src/queries/avatarLibrary.ts) |
| `getProfile`, `getProfileWorlds`, `getProfileGroups`, `searchCommunity`, `getWorldList`, `getPlayersOnline`, `getMyGroups`, `getBlocked` | [`queries/community.ts`](../../src/renderer/src/queries/community.ts) |
| `getOwnProfile`, `saveOwnProfile` | [`queries/ownProfile.ts`](../../src/renderer/src/queries/ownProfile.ts), through [`OwnProfileDialog.tsx`](../../src/renderer/src/components/OwnProfileDialog.tsx) |
| `personAction` | [`queries/personActions.ts`](../../src/renderer/src/queries/personActions.ts), from [`InboxView.tsx`](../../src/renderer/src/components/InboxView.tsx), [`ProfileDetails.tsx`](../../src/renderer/src/components/ProfileDetails.tsx) and [`ProfileActions.tsx`](../../src/renderer/src/components/ProfileActions.tsx) |
| `notifyRendererHydrated`, `onNavigateToDashboard` | [`App.tsx`](../../src/renderer/src/App.tsx) |
| `getInbox`, `dismissInboxItem`, `clearInbox`, `onInboxChanged` | [`queries/inbox.ts`](../../src/renderer/src/queries/inbox.ts) (`useInboxEvents` is mounted once in `App`) |
| `getFavoriteFriends`, `setFavoriteFriend`, `getFavoriteWorlds`, `setFavoriteWorld` | [`queries/favorites.ts`](../../src/renderer/src/queries/favorites.ts) |
| `getGameFavorites`, `setGameFavorite` | [`queries/gameFavorites.ts`](../../src/renderer/src/queries/gameFavorites.ts) |
| `getCurrentAvatar` | [`queries/currentAvatar.ts`](../../src/renderer/src/queries/currentAvatar.ts) |
| `openBugReport`, `testVrAlert` | [`SettingsView.tsx`](../../src/renderer/src/components/SettingsView.tsx) |
