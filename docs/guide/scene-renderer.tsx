import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { PLATFORMS, type BackgroundGlow, type AuthStatus } from '@shared/types'
import { isFriendJoinable } from '@shared/joinability'
import AppShell from '@renderer/components/AppShell'
import LoginScreen from '@renderer/components/LoginScreen'
import SetupWizard from '@renderer/components/setup/SetupWizard'
import FriendDrawer from '@renderer/components/FriendDrawer'
import DashboardView from '@renderer/components/DashboardView'
import JoinConfirmDialog from '@renderer/components/JoinConfirmDialog'
import ErrorBoundary from '@renderer/components/ErrorBoundary'
import AppBackdrop from '@renderer/components/AppBackdrop'
import { appBackgroundKey } from '@renderer/queries/appBackground'
import { queryClient } from '@renderer/queries/queryClient'
import { authStatusQueryKey } from '@renderer/queries/auth'
import { friendsQueryKey } from '@renderer/queries/friends'
import { exploreQueryKey } from '@renderer/queries/explore'
import { linkedProfilesKey } from '@renderer/queries/linkedProfiles'
import { useSettingsStore } from '@renderer/stores/settings'
import { useUiStore } from '@renderer/stores/ui'
import { useApplyTheme } from '@renderer/hooks/useApplyTheme'
import { useApplyGlow } from '@renderer/hooks/useApplyGlow'
import { useJoinInstance } from '@renderer/hooks/useJoinInstance'
import { resolveLinkedProfile, type ProfileTarget } from '@renderer/utils/projectLinkedFriends'
import { fixtureAuth } from './fixture-bridge'
import { backgroundPicture, friends, getPlatformSnapshot, linkedSnapshot } from './fixtures'
import CatalogScene from './catalog-scenes'
import { alertScopeFor, friendsFailureFor, guideDashboardLayout } from './scenarios'

function DrawerScene({
  platform,
  variant
}: {
  platform: 'vrchat' | 'chilloutvr'
  variant: string
}): React.JSX.Element {
  const [target, setTarget] = useState<ProfileTarget | null>(null)
  const selection = resolveLinkedProfile(target, {
    friends: [...friends.vrchat, ...friends.chilloutvr],
    ...linkedSnapshot
  })
  const friendId = friends[platform][0]!.platformUserId
  return (
    <main className="fixture-canvas" tabIndex={-1}>
      <div className="fixture-controls">
        <button
          type="button"
          onClick={() =>
            setTarget({ kind: 'account', account: { platform, friendId }, personId: null })
          }
        >
          Open {platform === 'vrchat' ? 'VRChat' : 'ChilloutVR'} drawer
        </button>
        {variant === 'note-load-error' && (
          <span>Open the drawer, then use Retry to recover the local note.</span>
        )}
        {variant === 'note-save-error' && (
          <span>
            Edit the synthetic note and leave its field. The first save fails; Retry saves the
            retained draft locally.
          </span>
        )}
      </div>
      <DashboardView />
      <FriendDrawer selection={selection} onNavigate={setTarget} onClose={() => setTarget(null)} />
      <JoinConfirmDialog />
    </main>
  )
}

function JoinScene(): React.JSX.Element {
  const { join } = useJoinInstance()
  return (
    <main className="fixture-canvas" tabIndex={-1}>
      <div className="fixture-controls">
        <button
          type="button"
          onClick={() => {
            const friend = friends.vrchat.find(isFriendJoinable)
            if (friend) void join(friend)
          }}
        >
          Open VRChat Join confirmation
        </button>
        <button
          type="button"
          onClick={() => {
            const friend = friends.chilloutvr.find(isFriendJoinable)
            if (friend) void join(friend)
          }}
        >
          Open ChilloutVR Join confirmation
        </button>
        <span>Confirm demonstrates a local denial. No game can launch.</span>
      </div>
      <DashboardView />
      <JoinConfirmDialog />
    </main>
  )
}

/** The real welcome setup. Finishing or skipping clears the synthetic
 *  `setupPending` flag, so the reader lands in the fixture app like a new
 *  user would; the button outside the window opens setup again. */
function SetupScene(): React.JSX.Element {
  const setupPending = useSettingsStore((s) => s.settings.setupPending)
  if (setupPending) return <SetupWizard />
  return (
    <>
      <div className="fixture-controls">
        <button
          type="button"
          onClick={() => useSettingsStore.getState().updateSettings({ setupPending: true })}
        >
          Open welcome setup again
        </button>
      </div>
      <AppShell />
    </>
  )
}

function Scene({ name, variant }: { name: string; variant: string }): React.JSX.Element {
  // Synthetic persistence recovery: the retry only settles fixture memory.
  useEffect(() => {
    if (name !== 'settings' || variant !== 'save-error') return
    return useSettingsStore.subscribe(({ unsaved }, previous) => {
      if (unsaved && unsaved !== previous.unsaved)
        useSettingsStore.setState({ unsaved: null, saveError: false })
    })
  }, [name, variant])
  useApplyTheme()
  useApplyGlow()
  if (name === 'login') return <LoginScreen />
  if (name === 'drawer')
    return (
      <DrawerScene
        variant={variant}
        platform={variant === 'chilloutvr' ? 'chilloutvr' : 'vrchat'}
      />
    )
  if (name === 'join') return <JoinScene />
  if (name === 'setup') return <SetupScene />
  if (
    [
      'dashboard',
      'hot',
      'friends',
      'activity',
      'inbox',
      'linked',
      'search',
      'groups',
      'avatars',
      'settings',
      'updater'
    ].includes(name)
  )
    return <AppShell />
  return (
    <main className="fixture-canvas">
      <CatalogScene scene={name} variant={variant} />
    </main>
  )
}

export function mountScene(root: HTMLElement, params: URLSearchParams): void {
  const name = params.get('scene') ?? 'dashboard'
  const variant = params.get('variant') ?? 'ready'
  const glowParam = params.get('glow')
  const glow: BackgroundGlow =
    glowParam === 'off' || glowParam === 'muted' || glowParam === 'vivid' ? glowParam : 'standard'
  queryClient.clear()
  // Some readers only look in the cache, without an observer to keep an entry.
  const defaults = queryClient.getDefaultOptions()
  queryClient.setDefaultOptions({
    ...defaults,
    queries: { ...defaults.queries, gcTime: Infinity }
  })
  // A saved VRChat session waiting for a fresh code: on the sign-in screen, or
  // with ChilloutVR signed in (its roster is empty, as the app keeps it).
  const twoFactorMethod =
    name === 'login' && (variant === 'totp' || variant === 'email')
      ? variant
      : name === 'dashboard' && variant === 'needs-code'
        ? 'totp'
        : null
  const signedOut = name === 'login' || (name === 'setup' && variant === 'signed-out')
  for (const platform of PLATFORMS) {
    const needsCode = twoFactorMethod !== null && platform === 'vrchat'
    queryClient.setQueryData<AuthStatus>(
      authStatusQueryKey(platform),
      needsCode
        ? { platform, state: 'needs-2fa', accountId: null, displayName: null, twoFactorMethod }
        : signedOut
          ? { platform, state: 'unauthenticated', accountId: null, displayName: null }
          : fixtureAuth(platform)
    )
    queryClient.setQueryData(friendsQueryKey(platform), needsCode ? [] : friends[platform])
    queryClient.setQueryData(exploreQueryKey(platform), getPlatformSnapshot(platform))
  }
  const rosterFailure = name === 'friends' ? friendsFailureFor(variant) : null
  if (rosterFailure !== null) {
    // Issue 368 states: the fixture bridge rejects this platform's roster, so
    // Retry stays failed. `stale` keeps the seeded list; `missing` drops it.
    const queryKey = friendsQueryKey(rosterFailure.platform)
    if (rosterFailure.kind === 'missing') queryClient.removeQueries({ queryKey })
    queryClient
      .getQueryCache()
      .build(queryClient, { queryKey })
      .setState({
        status: 'error',
        fetchStatus: 'idle',
        error: new Error('Synthetic roster refresh failed'),
        errorUpdateCount: 1
      })
  }
  queryClient.setQueryData(linkedProfilesKey, structuredClone(linkedSnapshot))
  queryClient.setQueryData(
    appBackgroundKey,
    params.get('picture') === '1' ? { dataUrl: backgroundPicture } : null
  )
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    theme: params.get('theme') === 'light' ? 'light' : 'dark',
    backgroundGlow: glow,
    reconcileInterval: 'manual',
    confirmJoin: true,
    friendAlertScope: alertScopeFor(variant),
    // Picked alerts only matter with friend alerts on; the bell shows both.
    notifyFriendOnline: alertScopeFor(variant) === 'picked',
    notifyFriendInGame: alertScopeFor(variant) === 'picked',
    setupPending: name === 'setup',
    dashboardLayout: guideDashboardLayout(variant)
  }
  useSettingsStore.setState({ settings, hydrated: true })
  if ((name === 'settings' || name === 'setup') && variant === 'save-error') {
    useSettingsStore.setState({ unsaved: {}, saveError: true })
  }
  // `read-error`: main answered with defaults because the settings file was unreadable.
  if (name === 'settings' && variant === 'read-error') {
    useSettingsStore.setState({ loadFallback: true })
  }
  // Quick reorder: the Dashboard's `reorder` variant opens in reorder mode.
  useUiStore.getState().setReorderMode(name === 'dashboard' && variant === 'reorder')
  useUiStore
    .getState()
    .setActiveTab(
      name === 'friends' || name === 'linked'
        ? 'friends'
        : name === 'settings'
          ? 'settings'
          : name === 'hot'
            ? 'hot'
            : name === 'activity'
              ? 'activity'
              : name === 'avatars'
                ? 'avatars'
                : name === 'inbox'
                  ? 'inbox'
                  : name === 'search' || name === 'groups'
                    ? name
                    : 'dashboard'
    )
  document.body.classList.add('fixture-document')
  createRoot(root).render(
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <AppBackdrop />
        <Scene name={name} variant={variant} />
      </ErrorBoundary>
    </QueryClientProvider>
  )
}
