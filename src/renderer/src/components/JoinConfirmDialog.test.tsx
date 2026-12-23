// @vitest-environment jsdom
/**
 * JoinConfirmDialog (VRX-210) — the confirmation gate over the shared join
 * flow. Covers: interception of the row-pill and drawer-button join paths,
 * confirm/cancel/Esc/outside semantics, the policy-space context, the CVR
 * mode picker vs the VRChat honest note, the never-show-again footnote, the
 * who's-there row (shared hot-instance key + platform + visibility filter, ≤4 avatars + "+N"), and
 * the one-shot CVR people count. Path-integration tests render the REAL
 * FriendsList next to the dialog (like AppShell does); copy/variant tests
 * drive the gate through a tiny OpenJoin harness.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdapterEvent, Friend, InstanceInfo, Platform } from '@shared/types'
import type { ExploreRoom, ExploreWorld } from '@shared/explore'
import { DEFAULT_SETTINGS } from '@shared/settings'
import i18n from '../i18n'
import { useProfileSelection } from '../stores/profileSelection'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useJoinInstance } from '../hooks/useJoinInstance'
import { useSettingsPersistence } from '../hooks/useSettingsPersistence'
import { queryClient } from '../queries/queryClient'
import { friendsQueryKey } from '../queries/friends'
import FriendsList from './FriendsList'
import JoinConfirmDialog from './JoinConfirmDialog'

const useFriendsMock = vi.hoisted(() => vi.fn())
vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: useFriendsMock
}))
vi.mock('../queries/auth', () => ({
  useAuthStatus: (platform: 'vrchat' | 'chilloutvr') => ({
    data: {
      platform,
      state: 'authenticated',
      accountId: `${platform}-test`,
      displayName: 'Test User'
    }
  })
}))

// jsdom has no ResizeObserver; the mode picker's bubble hook needs one.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)

const publicInstance: InstanceInfo = {
  worldId: 'wrld_fixture',
  instanceId: 'wrld_fixture:12345~public',
  worldName: 'The Great Pug',
  thumbnailUrl: null,
  type: 'public',
  openness: 'public',
  isGroup: false,
  groupName: null,
  groupId: null,
  groupImageUrl: null,

  region: 'us',
  userCount: 14
}

const joinableFriend: Friend = {
  platformUserId: 'usr_alex',
  platform: 'vrchat',
  displayName: 'Alex',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: 'online',
  statusDescription: null,
  instance: publicInstance,
  trustRank: null,
  isFavorite: false,
  favoriteGroupIds: [],
  linkedPersonId: null
}

const cvrInstance: InstanceInfo = {
  ...publicInstance,
  worldId: 'cvr_world',
  instanceId: 'cvr_world:abc',
  worldName: 'CVR Hub',
  type: 'friends-of-friends',
  openness: 'friends-plus',
  groupId: null,
  groupImageUrl: null,
  region: null
}

const cvrFriend: Friend = {
  platformUserId: 'cvr_mika',
  platform: 'chilloutvr',
  displayName: 'Mika',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: null,
  statusDescription: null,
  instance: cvrInstance,
  trustRank: null,
  isFavorite: false,
  favoriteGroupIds: [],
  linkedPersonId: null
}

let cacheGeneration = 0

function mockFriends(vrc: Friend[], cvr: Friend[] = []): void {
  cacheGeneration += 1
  // The dialog reads the TanStack cache synchronously for its live-friend
  // lookup and Confirm preflight, so the mock must also seed the real cache.
  // We keep the mocked dataUpdatedAt in sync with the query state so both the
  // render guard and the store's armed watermark compare the same value.
  queryClient.setQueryData(friendsQueryKey('vrchat'), vrc)
  queryClient.setQueryData(friendsQueryKey('chilloutvr'), cvr)
  for (const platform of ['vrchat', 'chilloutvr'] as Platform[]) {
    const query = queryClient.getQueryCache().find({ queryKey: friendsQueryKey(platform) })
    query?.setState({ dataUpdatedAt: cacheGeneration })
  }
  useFriendsMock.mockImplementation((platform: string) => ({
    data: platform === 'vrchat' ? vrc : cvr,
    isPending: false,
    isError: false,
    isFetching: false,
    dataUpdatedAt: cacheGeneration,
    refetch: vi.fn()
  }))
}

/** Replaces one friend in the live cache + useFriends mock (VRX-239 liveness). */
function updateFriend(updated: Friend): void {
  const platform = updated.platform
  const vrc = queryClient.getQueryData<Friend[]>(friendsQueryKey('vrchat')) ?? []
  const cvr = queryClient.getQueryData<Friend[]>(friendsQueryKey('chilloutvr')) ?? []
  if (platform === 'vrchat') {
    const next = vrc.map((f) => (f.platformUserId === updated.platformUserId ? updated : f))
    mockFriends(next, cvr)
  } else {
    const next = cvr.map((f) => (f.platformUserId === updated.platformUserId ? updated : f))
    mockFriends(vrc, next)
  }
}

/** Drives the confirmation gate without a list surface (copy/variant tests). */
function OpenJoin({ friend }: { friend: Friend }): React.JSX.Element {
  const { join } = useJoinInstance()
  return (
    <button type="button" onClick={() => void join(friend)}>
      open join
    </button>
  )
}

/** A stable surface that can be rerendered to push live cache updates through
 *  the mocked `useFriends` into the dialog (VRX-239 liveness tests). */
function TestSurface({ friend }: { friend: Friend }): React.JSX.Element {
  return (
    <>
      <OpenJoin friend={friend} />
      <JoinConfirmDialog />
    </>
  )
}

const exploreWorld: ExploreWorld = {
  platform: 'vrchat',
  worldId: 'wrld_explore',
  worldRef: 'explore-world-ref',
  name: 'Explore World',
  thumbnailUrl: null,
  activity: { state: 'complete', value: 12, source: 'vrc-world-occupants' },
  visibleRoomCount: { state: 'complete', value: 1, source: 'visible-rooms' },
  popularity: null,
  sourceOrder: 0
}

const exploreRoom: ExploreRoom = {
  platform: 'vrchat',
  worldId: 'wrld_explore',
  roomId: 'room_explore',
  access: 'public',
  region: 'us',
  groupName: null,
  occupancy: { state: 'complete', value: 12, source: 'vrc-room-n-users' },
  capacity: 40,
  full: false,
  instanceTitle: null,
  instanceDescription: null,
  spokenLanguage: null,
  instanceCategory: null,
  instanceVibes: [],
  action: { state: 'available', selectionRef: 'explore-selection-ref' }
}

function OpenExplore({
  world = exploreWorld,
  room = exploreRoom
}: {
  world?: ExploreWorld
  room?: ExploreRoom
}): React.JSX.Element {
  const { joinExplore } = useJoinInstance()
  return (
    <button type="button" onClick={() => void joinExplore(world, room)}>
      open explore join
    </button>
  )
}

function ExploreTestSurface({
  world = exploreWorld,
  room = exploreRoom
}: {
  world?: ExploreWorld
  room?: ExploreRoom
}): React.JSX.Element {
  return (
    <>
      <OpenExplore world={world} room={room} />
      <JoinConfirmDialog />
    </>
  )
}

/** Mounts the REAL save path (dirty → save-settings IPC) for persistence pins. */
function WithPersistence(): null {
  useSettingsPersistence()
  return null
}

// Matches both the typed headline ("Join this Friends+ instance?") and the
// neutral unknown-openness headline ("Join this instance?" — no type segment).
const confirmDialog = (): HTMLElement =>
  screen.getByRole('dialog', { name: /Join this .*instance\?/ })

let joinInstance: ReturnType<typeof vi.fn>
let getFriendNote: ReturnType<typeof vi.fn>
let setFriendNote: ReturnType<typeof vi.fn>
let fireIdentityBoundary: ((event: { platform: Platform }) => void) | null = null
let fireFriendEvent: ((event: AdapterEvent) => void) | null = null

beforeEach(() => {
  joinInstance = vi.fn().mockResolvedValue({ ok: true })
  getFriendNote = vi
    .fn()
    .mockResolvedValue({ note: null, revision: { platformAccountId: 'self', epoch: 1 } })
  setFriendNote = vi.fn().mockResolvedValue({ ok: true })
  fireIdentityBoundary = null
  fireFriendEvent = null
  window.vrx = {
    getSettings: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
    joinInstance,
    getFriendNote,
    setFriendNote,
    onIdentityBoundary: (cb: (event: { platform: Platform }) => void) => {
      fireIdentityBoundary = cb
      return () => {
        if (fireIdentityBoundary === cb) fireIdentityBoundary = null
      }
    },
    onFriendEvent: (cb: (event: AdapterEvent) => void) => {
      fireFriendEvent = cb
      return () => {
        if (fireFriendEvent === cb) fireFriendEvent = null
      }
    }
  } as unknown as Window['vrx']
  useFriendsStore.setState({ search: '', platformFilter: 'all' })
  useProfileSelection.getState().select(null)
  // confirmJoin defaults TRUE (the cautious default this feature ships with).
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, dirty: false })
  cacheGeneration = 0
  mockFriends([joinableFriend])
})

afterEach(() => {
  // The join store is module-level: close any parked confirmation so an open
  // dialog never leaks into the next test.
  const { result } = renderHook(() => useJoinInstance())
  act(() => result.current.invalidatePending())
  cleanup()
  vi.useRealTimers()
  useFriendsMock.mockReset()
  // The friends cache is module-level too. A re-read one test started (after
  // a turned-down Join) has no query function here, so its retry would end as
  // a read error in the middle of a later test and refuse that test's Confirm.
  queryClient.removeQueries({ queryKey: ['friends'] })
})

describe('join path interception (confirmJoin on)', () => {
  it('row pill: opens the dialog; Confirm fires joinInstance EXACTLY once and closes', async () => {
    // Deferred bridge: the double-activation below must STILL produce one call.
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveJoin = resolve
        })
    )
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
    const dialog = confirmDialog()
    expect(joinInstance).not.toHaveBeenCalled()
    // Focus lands on Cancel — the SAFE default; Confirm is never auto-focused.
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)

    const confirm = within(dialog).getByRole('button', { name: 'Join' })
    fireEvent.click(confirm)
    // Double-activation: the first click synchronously clears pendingConfirm
    // and latches the join — this second handler run MUST be a no-op.
    fireEvent.click(confirm)
    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith({
      platform: 'vrchat',
      friendId: 'usr_alex',
      mode: 'desktop',
      expectedTarget: {
        worldId: publicInstance.worldId,
        instanceId: publicInstance.instanceId
      }
    })
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
  })

  it('drawer Join button: same dialog, same single join', async () => {
    useProfileSelection.getState().select({
      kind: 'account',
      personId: null,
      account: { platform: 'vrchat', friendId: 'usr_alex' }
    })
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )

    // The drawer's own Join button (the drawer is also a role=dialog).
    const drawer = screen.getByRole('dialog', { name: 'Alex' })
    fireEvent.click(within(drawer).getByRole('button', { name: 'Join' }))
    expect(joinInstance).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith({
      platform: 'vrchat',
      friendId: 'usr_alex',
      mode: 'desktop',
      expectedTarget: {
        worldId: publicInstance.worldId,
        instanceId: publicInstance.instanceId
      }
    })
  })

  it('Cancel fires nothing and closes', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Cancel' }))

    expect(joinInstance).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
  })

  it('Esc fires nothing and closes', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(confirmDialog()).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(joinInstance).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
  })

  it('outside pointerdown (the scrim) fires nothing and closes', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    fireEvent.pointerDown(screen.getByTestId('join-confirm-scrim'))

    expect(joinInstance).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
  })

  it('keeps a press on the scrim from the page behind, so the drawer or sheet there stays open', () => {
    // The drawer and the sheets close on a press outside them once no join
    // waits. In the app the press closes this dialog before it reaches them.
    const pressBehind = vi.fn()
    document.addEventListener('pointerdown', pressBehind)
    try {
      render(
        <>
          <OpenJoin friend={joinableFriend} />
          <JoinConfirmDialog />
        </>
      )
      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      fireEvent.pointerDown(screen.getByTestId('join-confirm-scrim'), { pointerType: 'mouse' })

      expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
      expect(pressBehind).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('pointerdown', pressBehind)
    }
  })

  it.each(['touch', 'pen'])(
    'closes on a %s tap’s click, not its press, so the tap stays on the scrim',
    (pointerType) => {
      render(
        <>
          <OpenJoin friend={joinableFriend} />
          <JoinConfirmDialog />
        </>
      )
      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      const scrim = screen.getByTestId('join-confirm-scrim')
      fireEvent.pointerDown(scrim, { pointerType })
      // Still there for the tap's click, which would otherwise land behind it.
      expect(confirmDialog()).toBeTruthy()
      fireEvent.pointerUp(scrim, { pointerType })
      fireEvent.click(scrim)

      expect(joinInstance).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    }
  )
})

describe('confirmJoin off (one-click behavior preserved)', () => {
  it('joinInstance fires immediately and the dialog never renders', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, confirmJoin: false },
      dirty: false
    })
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
      await Promise.resolve()
    })

    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith({
      platform: 'vrchat',
      friendId: 'usr_alex',
      mode: 'desktop',
      expectedTarget: {
        worldId: publicInstance.worldId,
        instanceId: publicInstance.instanceId
      }
    })
  })

  it('target-changed from main surfaces an attributed failure blip on the clicked friend', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, confirmJoin: false },
      dirty: false
    })
    joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.joinFailedFor(joinableFriend)).toBe(true)
    expect(result.current.joinFailureFor(joinableFriend)).toBe('target-changed')
  })
})

describe('policy-space context', () => {
  it('VRChat Public renders the Rose Public space pill', () => {
    const friend: Friend = {
      ...joinableFriend,
      instance: { ...publicInstance, type: 'public', openness: 'public' }
    }
    render(
      <>
        <OpenJoin friend={friend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    const pill = within(confirmDialog()).getByText('Public space')
    expect(pill.getAttribute('data-policy-space-pill')).toBe('')
    expect(pill.style.color).toBe('var(--policy-public-text)')
  })

  it.each([
    ['friends-plus', 'friends-plus'],
    ['friends', 'friends'],
    ['invite-plus', 'invite-plus'],
    ['invite', 'invite']
  ] as const)('%s → Ice Private space', (type, openness) => {
    const friend: Friend = {
      ...joinableFriend,
      instance: { ...publicInstance, type, openness }
    }
    mockFriends([friend])
    render(
      <>
        <OpenJoin friend={friend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    const pill = within(confirmDialog()).getByText('Private space')
    expect(pill.getAttribute('data-policy-space-pill')).toBe('')
    expect(pill.style.color).toBe('var(--policy-private-text)')
  })

  it('unknown CVR openness uses the safe unknown copy instead of the degraded Invite copy', () => {
    const unknown: Friend = {
      ...cvrFriend,
      instance: {
        ...cvrInstance,
        type: 'owner-must-invite',
        openness: 'invite',
        opennessUnknown: true
      }
    }
    mockFriends([], [unknown])
    render(
      <>
        <OpenJoin friend={unknown} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    const dialog = confirmDialog()
    // The headline stays NEUTRAL: a degraded privacy flag must not title the
    // dialog with the type it degraded to ("Invite") above an "unknown" body.
    expect(within(dialog).getByRole('heading', { name: 'Join this instance?' })).toBeTruthy()
    const policyPill = dialog.querySelector<HTMLElement>('[data-policy-space-pill]')
    expect(policyPill?.textContent).toBe('Unknown')
    expect(policyPill?.style.color).toBe('var(--text-dim)')
    // Discriminate from the UNAVAILABLE fallback: the live CVR cache is seeded.
    expect(within(dialog).queryByText(/is no longer available to join/)).toBeNull()
  })

  it('More info on unknown openness discloses the safe unknown explainer', () => {
    const unknown: Friend = {
      ...cvrFriend,
      instance: {
        ...cvrInstance,
        type: 'owner-must-invite',
        openness: 'invite',
        opennessUnknown: true
      }
    }
    mockFriends([], [unknown])
    render(
      <>
        <OpenJoin friend={unknown} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'More info' }))

    expect(
      within(dialog).getByText(
        "VRX couldn't confirm which moderation context applies. Platform-wide rules still apply."
      )
    ).toBeTruthy()
    // Discriminate from the UNAVAILABLE fallback: the live CVR cache is seeded.
    expect(within(dialog).queryByText(/is no longer available to join/)).toBeNull()
  })

  it('missing instance data keeps the gate closed (non-joinable friend cannot confirm)', () => {
    const friend: Friend = { ...joinableFriend, instance: null }
    mockFriends([friend])
    render(
      <>
        <OpenJoin friend={friend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    expect(screen.queryByRole('dialog', { name: 'Join this instance?' })).toBeNull()
    expect(joinInstance).not.toHaveBeenCalled()
  })

  it('removes the policy-space pill when live instance data disappears', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()
    expect(dialog.querySelector('[data-policy-space-pill]')).toBeTruthy()

    updateFriend({ ...joinableFriend, presence: { state: 'offline' }, instance: null })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    expect(within(dialog).getByText(/is no longer available to join/)).toBeTruthy()
    expect(dialog.querySelector('[data-policy-space-pill]')).toBeNull()
  })

  it('hides the new location when the friend moves and turns Ask Me mid-review (R6)', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    updateFriend({
      ...joinableFriend,
      status: 'ask-me',
      instance: {
        ...publicInstance,
        worldId: 'wrld_secret',
        instanceId: 'wrld_secret:42~public',
        worldName: 'Secret Hideout'
      }
    })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    expect(within(dialog).getByText(/is no longer available to join/)).toBeTruthy()
    expect(within(dialog).queryByText(/Secret Hideout/)).toBeNull()
    expect(dialog.querySelector('[data-policy-space-pill]')).toBeNull()
  })

  it('More info discloses the explainer inline (no new modal)', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()
    const toggle = within(dialog).getByRole('button', { name: 'More info' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(
      within(dialog).getByText(
        'Public spaces use stricter public-instance moderation rules. Conduct allowed in a private space may still be moderated here.'
      )
    ).toBeTruthy()
  })

  it('ChilloutVR private space uses the approved self-moderation explanation', () => {
    const friend: Friend = {
      ...cvrFriend,
      instance: { ...cvrInstance, type: 'friends', openness: 'friends' }
    }
    mockFriends([], [friend])
    render(
      <>
        <OpenJoin friend={friend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    expect(within(dialog).getByText('Private space')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'More info' }))
    expect(
      within(dialog).getByText(
        'ChilloutVR uses different moderation rules in private spaces. Some public-space restrictions do not apply, and moderation relies more on local safety and instance-management tools. Platform-wide rules and enforcement still apply.'
      )
    ).toBeTruthy()
  })

  it('VRChat private groups use the approved private-space explanation', () => {
    const groupFriend: Friend = {
      ...joinableFriend,
      instance: {
        ...publicInstance,
        type: 'group',
        openness: 'invite',
        isGroup: true,
        groupId: 'grp_pixpals',
        groupName: 'Pixel Pals'
      }
    }
    mockFriends([groupFriend])
    render(
      <>
        <OpenJoin friend={groupFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'More info' }))

    expect(
      within(dialog).getByText(
        'VRChat uses different moderation rules in private spaces. Some public-space restrictions do not apply, but reports are handled under public-instance moderation rules. Platform-wide rules still apply.'
      )
    ).toBeTruthy()
  })
})

describe('instance-type pill (VRX-245)', () => {
  it('renders the type label under the platform pill for a known instance', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // The title already asserts "Join this Public instance?" — the pill is a
    // second, non-heading element carrying the same label.
    expect(within(dialog).getByRole('heading', { name: 'Join this Public instance?' })).toBeTruthy()
    const pills = within(dialog)
      .getAllByText('Public')
      .filter((el) => el.tagName === 'SPAN')
    expect(pills).toHaveLength(1)
  })

  it('renders the neutral "Unknown" pill (never the degraded typed label) when openness is unknown (VRX-244)', () => {
    const unknown: Friend = {
      ...cvrFriend,
      instance: {
        ...cvrInstance,
        type: 'owner-must-invite',
        openness: 'invite',
        opennessUnknown: true
      }
    }
    mockFriends([], [unknown])
    render(
      <>
        <OpenJoin friend={unknown} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this instance?' })

    // The headline stays neutral (VRX-245 pin, above) — but the pill itself
    // must not be silently hidden either: hiding it would be the same
    // withhold-the-truth failure the honest "Unknown" pill exists to fix.
    expect(within(dialog).queryByText('Invite')).toBeNull()
    const pill = dialog.querySelector<HTMLElement>('[data-instance-pill]')
    expect(pill?.textContent).toBe('Unknown')
    expect(pill?.style.color).toBe('var(--text-dim)')
    // Discriminate from the UNAVAILABLE fallback: the live CVR cache is seeded.
    expect(within(dialog).queryByText(/is no longer available to join/)).toBeNull()
  })

  it('the same instance WITHOUT opennessUnknown still renders its typed label (regression pin)', () => {
    const known: Friend = {
      ...cvrFriend,
      instance: {
        ...cvrInstance,
        type: 'owner-must-invite',
        openness: 'invite'
      }
    }
    mockFriends([], [known])
    render(
      <>
        <OpenJoin friend={known} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    const pill = within(dialog)
      .getAllByText('Invite')
      .find((el) => el.tagName === 'SPAN')
    expect(pill).toBeTruthy()
    expect(pill!.style.color).toBe('var(--op-invite-text)')
  })
})

describe('policy-space pill placement (VRX-245)', () => {
  it('is a separate non-actionable pill beneath the context sentence', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()
    const pill = dialog.querySelector<HTMLElement>('[data-policy-space-pill]')

    expect(pill?.tagName).toBe('SPAN')
    expect(pill?.textContent).toBe('Public space')
    expect(pill?.style.color).toBe('var(--policy-public-text)')
  })
})

describe('mode picker — CVR only (research-settled)', () => {
  it('chilloutvr + joinMode ask → picker renders; the choice passes as mode', async () => {
    mockFriends([], [cvrFriend])
    render(
      <>
        <OpenJoin friend={cvrFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

    const group = within(dialog).getByRole('radiogroup', { name: 'Launch mode' })
    fireEvent.click(within(group).getByRole('radio', { name: 'VR' }))
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith({
      platform: 'chilloutvr',
      friendId: 'cvr_mika',
      mode: 'vr',
      expectedTarget: {
        worldId: cvrInstance.worldId,
        instanceId: cvrInstance.instanceId
      }
    })
  })

  it('joinMode vr → no picker; the setting passes through', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, joinMode: 'vr' },
      dirty: false
    })
    mockFriends([], [cvrFriend])
    render(
      <>
        <OpenJoin friend={cvrFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })
    expect(within(dialog).queryByRole('radiogroup')).toBeNull()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledWith({
      platform: 'chilloutvr',
      friendId: 'cvr_mika',
      mode: 'vr',
      expectedTarget: {
        worldId: cvrInstance.worldId,
        instanceId: cvrInstance.instanceId
      }
    })
  })

  it('VRChat → the honest note and NO picker (vrchat:// cannot select mode)', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    expect(within(dialog).queryByRole('radiogroup')).toBeNull()
    expect(
      within(dialog).getByText('VRChat chooses VR or desktop from its own launch settings.')
    ).toBeTruthy()
  })
})

describe('a game that is already open', () => {
  function withHandoff(handoff: Record<Platform, 'launch' | 'in-game' | 'invite'>): void {
    ;(window.vrx as unknown as { getJoinHandoff: unknown }).getJoinHandoff = vi.fn(
      async ({ platform }: { platform: Platform }) => handoff[platform]
    )
  }

  it('ChilloutVR open → the same note as VRChat replaces the mode picker', async () => {
    withHandoff({ vrchat: 'launch', chilloutvr: 'in-game' })
    mockFriends([], [cvrFriend])
    render(<TestSurface friend={cvrFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })
    expect(
      await within(dialog).findByText('ChilloutVR is open, so Join takes you there in the game.')
    ).toBeTruthy()
    expect(within(dialog).queryByRole('radiogroup')).toBeNull()
  })

  /** Holds main's answer so a test can look at the dialog while VRX checks. */
  function withSlowHandoff(): (handoff: 'launch' | 'in-game') => Promise<void> {
    let answer!: (handoff: 'launch' | 'in-game') => void
    ;(window.vrx as unknown as { getJoinHandoff: unknown }).getJoinHandoff = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve
        })
    )
    return async (handoff) => {
      await act(async () => {
        answer(handoff)
        await Promise.resolve()
      })
    }
  }

  it.each([
    ['open', 'in-game'],
    ['closed', 'launch']
  ] as const)(
    'while checking whether ChilloutVR is open (%s), the picker keeps its place hidden',
    async (_state, handoff) => {
      const answer = withSlowHandoff()
      mockFriends([], [cvrFriend])
      render(<TestSurface friend={cvrFriend} />)
      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

      // Nothing to pick yet, so no choice can be made and then ignored, but
      // the space stays taken so the dialog does not jump.
      expect(within(dialog).queryByRole('radiogroup')).toBeNull()
      const reserved = within(dialog).getByRole('radiogroup', { hidden: true })
      expect(reserved.closest('[inert]')).not.toBeNull()

      await answer(handoff)
      if (handoff === 'in-game') {
        expect(
          within(dialog).getByText('ChilloutVR is open, so Join takes you there in the game.')
        ).toBeTruthy()
        expect(within(dialog).queryByRole('radiogroup', { hidden: true })).toBeNull()
      } else {
        const picker = within(dialog).getByRole('radiogroup', { name: 'Launch mode' })
        expect(picker).toBe(reserved)
        expect(picker.closest('[inert]')).toBeNull()
      }
    }
  )

  it.each([
    ['closed', 'launch'],
    ['open', 'in-game']
  ] as const)(
    'Join waits while the VR or Desktop choice is hidden, then works (ChilloutVR %s)',
    async (_state, handoff) => {
      const answer = withSlowHandoff()
      mockFriends([], [cvrFriend])
      render(<TestSurface friend={cvrFriend} />)
      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })
      const join = within(dialog).getByRole('button', { name: 'Join' })
      const dontAsk = within(dialog).getByRole('button', { name: /Don't ask again/ })

      // No choice is on screen yet, so neither can launch while the check is out.
      expect((join as HTMLButtonElement).disabled).toBe(true)
      expect((dontAsk as HTMLButtonElement).disabled).toBe(true)
      fireEvent.click(join)
      expect(joinInstance).not.toHaveBeenCalled()

      await answer(handoff)
      expect((join as HTMLButtonElement).disabled).toBe(false)
      expect((dontAsk as HTMLButtonElement).disabled).toBe(false)
      if (handoff === 'launch') {
        fireEvent.click(within(dialog).getByRole('radio', { name: 'VR' }))
      }
      await act(async () => {
        fireEvent.click(join)
        await Promise.resolve()
      })
      expect(joinInstance).toHaveBeenCalledWith(
        expect.objectContaining({ mode: handoff === 'launch' ? 'vr' : 'desktop' })
      )
    }
  )

  it('VRChat and a set ChilloutVR mode need no choice, so Join works while VRX checks', async () => {
    withSlowHandoff()
    useSettingsStore.setState((state) => ({ settings: { ...state.settings, joinMode: 'vr' } }))
    mockFriends([], [cvrFriend])
    render(<TestSurface friend={cvrFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })
    expect(joinInstance).toHaveBeenCalledWith(expect.objectContaining({ mode: 'vr' }))
  })

  it('VRChat needs no choice even when ChilloutVR asks each time, so Join works while VRX checks', async () => {
    withSlowHandoff()
    useSettingsStore.setState((state) => ({ settings: { ...state.settings, joinMode: 'ask' } }))
    mockFriends([joinableFriend])
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Public instance?' })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'vrchat', mode: 'desktop' })
    )
  })

  it('the Explore dialog shows a VRChat category and vibes as plain text', () => {
    withHandoff({ vrchat: 'launch', chilloutvr: 'launch' })
    render(
      <ExploreTestSurface
        room={{
          ...exploreRoom,
          instanceCategory: 'Hangout',
          instanceVibes: ['adventure', 'cozy']
        }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    const line = within(dialog).getByText('Hangout · adventure · cozy')
    expect(line.className).not.toContain('glass-chip')
    expect(within(dialog).queryByText(/icat_|ivib_/)).toBeNull()
  })

  it('the Explore dialog also keeps the picker hidden until the answer', async () => {
    const answer = withSlowHandoff()
    const cvrWorld: ExploreWorld = { ...exploreWorld, platform: 'chilloutvr', worldId: 'cvr_world' }
    const cvrRoom: ExploreRoom = {
      ...exploreRoom,
      platform: 'chilloutvr',
      worldId: 'cvr_world',
      roomId: 'cvr_room',
      action: { state: 'available', selectionRef: 'cvr-selection-ref' }
    }
    render(<ExploreTestSurface world={cvrWorld} room={cvrRoom} />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })

    expect(within(dialog).queryByRole('radiogroup')).toBeNull()
    expect(
      within(dialog).getByRole('radiogroup', { hidden: true }).closest('[inert]')
    ).not.toBeNull()

    await answer('in-game')
    expect(
      within(dialog).getByText('ChilloutVR is open, so Join takes you there in the game.')
    ).toBeTruthy()
    expect(within(dialog).queryByRole('radiogroup', { hidden: true })).toBeNull()
  })

  it('VRChat open → says whether Join goes there or sends an invite', async () => {
    withHandoff({ vrchat: 'in-game', chilloutvr: 'launch' })
    const view = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(
      await within(confirmDialog()).findByText(
        'VRChat is open, so Join takes you there in the game.'
      )
    ).toBeTruthy()
    fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Cancel' }))
    view.unmount()

    withHandoff({ vrchat: 'invite', chilloutvr: 'launch' })
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(
      await within(confirmDialog()).findByText(
        'VRChat is open, so Join sends you an invite to accept in the game.'
      )
    ).toBeTruthy()
  })

  it('setting off → never asks, and keeps the launch copy', async () => {
    withHandoff({ vrchat: 'in-game', chilloutvr: 'in-game' })
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, joinOpenGame: false },
      dirty: false
    })
    mockFriends([], [cvrFriend])
    render(<TestSurface friend={cvrFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(within(dialog).getByRole('radiogroup', { name: 'Launch mode' })).toBeTruthy()
    expect(
      (window.vrx as unknown as { getJoinHandoff: ReturnType<typeof vi.fn> }).getJoinHandoff
    ).not.toHaveBeenCalled()
  })

  it('after Confirm, the friend row says the invite was sent', async () => {
    withHandoff({ vrchat: 'invite', chilloutvr: 'launch' })
    joinInstance.mockResolvedValue({ ok: true, handoff: 'invite' })
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    await act(async () => {
      fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })
    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.joinFailureFor(joinableFriend)).toBe('invite-sent')
  })
})

describe("who's-there row", () => {
  it('filters by exact worldId + instanceId; ≤4 avatars + "+N" overflow', () => {
    const sameInstance = Array.from({ length: 5 }, (_, i) => ({
      ...joinableFriend,
      platformUserId: `usr_${i}`,
      displayName: `F${i}`
    }))
    const elsewhere: Friend = {
      ...joinableFriend,
      platformUserId: 'usr_else',
      displayName: 'Elsewhere',
      instance: { ...publicInstance, instanceId: 'wrld_fixture:999~public' }
    }
    mockFriends([...sameInstance, elsewhere])
    render(
      <>
        <OpenJoin friend={sameInstance[0]!} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    expect(within(dialog).getAllByRole('img')).toHaveLength(4)
    expect(within(dialog).getByText('+1')).toBeTruthy() // 5 same-instance, NOT +2
  })

  it('shows the faces in name order, each named on hover', () => {
    const trio = ['Cleo', 'amy', 'Bea'].map((name, i) => ({
      ...joinableFriend,
      platformUserId: `usr_${i}`,
      displayName: name
    }))
    mockFriends(trio)
    render(
      <>
        <OpenJoin friend={trio[0]!} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const faces = within(confirmDialog()).getAllByRole('listitem')
    expect(faces.map((face) => face.getAttribute('title'))).toEqual(['amy', 'Bea', 'Cleo'])
  })

  it("lists the friends' names with the UI language's punctuation", async () => {
    const pair = ['Amy', 'Bea'].map((name, i) => ({
      ...joinableFriend,
      platformUserId: `usr_${i}`,
      displayName: name
    }))
    mockFriends(pair)
    await i18n.changeLanguage('ja')
    try {
      render(
        <>
          <OpenJoin friend={pair[0]!} />
          <JoinConfirmDialog />
        </>
      )
      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      expect(within(screen.getByRole('dialog')).getByLabelText(/Amy、Bea/)).toBeTruthy()
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('CVR mid-enrichment: an enriched roster member (real world.id) still matches the parked unresolved instance (VRX-237)', () => {
    // The parked friend's instance still carries CVR's unresolved fallback
    // (worldId === instanceId) while a roster member's copy already enriched
    // to the real world.id. A raw worldId+instanceId match would DROP the
    // member; the shared hotInstanceKey (CVR = instance id alone) keeps them.
    const unresolved: InstanceInfo = {
      ...cvrInstance,
      worldId: 'i+unresolved1',
      instanceId: 'i+unresolved1',
      worldName: 'Creator Instance Copy'
    }
    const parked: Friend = { ...cvrFriend, platformUserId: 'cvr_parked', instance: unresolved }
    const enrichedMember: Friend = {
      ...cvrFriend,
      platformUserId: 'cvr_member',
      displayName: 'Enriched',
      instance: { ...unresolved, worldId: 'world-real-9', worldName: 'Authoritative World' }
    }
    mockFriends([], [parked, enrichedMember])
    render(
      <>
        <OpenJoin friend={parked} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // BOTH the parked friend and the enriched member are shown — the cohort
    // the hot card truthfully groups is the cohort the dialog lists.
    expect(within(dialog).getAllByRole('img')).toHaveLength(2)
  })

  it('never matches across platforms on colliding worldId + instanceId strings (VRX-237)', () => {
    // Same raw worldId/instanceId text on BOTH platforms: the platform gate +
    // platform-aware key must keep the CVR friend out of a VRChat dialog.
    const colliding: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_same',
      instanceId: 'wrld_same:1~public'
    }
    const parked: Friend = { ...joinableFriend, instance: colliding }
    const cvrColliding: Friend = {
      ...cvrFriend,
      platformUserId: 'cvr_collision',
      displayName: 'CrossPlatform',
      instance: { ...colliding }
    }
    mockFriends([parked], [cvrColliding])
    render(
      <>
        <OpenJoin friend={parked} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // Only the parked VRChat friend is present — the CVR lookalike is not.
    expect(within(dialog).getAllByRole('img')).toHaveLength(1)
  })

  it('CVR: renders the present friends without a separate total-occupancy fetch', () => {
    mockFriends([], [cvrFriend])
    render(
      <>
        <OpenJoin friend={cvrFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    const dialog = confirmDialog()
    expect(within(dialog).getAllByRole('img')).toHaveLength(1)
    expect(within(dialog).queryByText(/· \d+ (people|person)/)).toBeNull()
  })
})

describe('never-show-again footnote', () => {
  it('saves confirmJoin=false through the REAL save path AND proceeds with the join, exactly once', async () => {
    const getSettings = vi.fn().mockResolvedValue(DEFAULT_SETTINGS)
    // Main answers with the settings it saved: the patch it was sent.
    const saveSettings = vi
      .fn()
      .mockImplementation((req: { patch: typeof DEFAULT_SETTINGS }) => Promise.resolve(req.patch))
    window.vrx = {
      joinInstance,
      getFriendNote,
      setFriendNote,
      getSettings,
      saveSettings
    } as unknown as Window['vrx']
    render(
      <>
        <WithPersistence />
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    // Let the boot load land — saves are gated until it does (VRX-184).
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    await act(async () => {
      fireEvent.click(
        within(confirmDialog()).getByRole('button', {
          name: "Don't ask again (turn it back on in Settings → Behavior)"
        })
      )
      await Promise.resolve()
    })

    expect(useSettingsStore.getState().settings.confirmJoin).toBe(false)
    expect(joinInstance).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    // The persistence PIN: the choice reaches disk, not just the store.
    await waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith({
        patch: expect.objectContaining({ confirmJoin: false })
      })
    )
  })
})

describe('drawer coexistence (the drawer must SURVIVE the modal)', () => {
  function renderDrawerPlusDialog(): void {
    useProfileSelection.getState().select({
      kind: 'account',
      personId: null,
      account: { platform: 'vrchat', friendId: 'usr_alex' }
    })
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )
  }

  it('a real pointerdown INSIDE the dialog does NOT close the drawer', () => {
    renderDrawerPlusDialog()
    const drawer = screen.getByRole('dialog', { name: 'Alex' })
    fireEvent.click(within(drawer).getByRole('button', { name: 'Join' }))
    const dialog = confirmDialog()

    // fireEvent.click never dispatches pointerdown — the regression hid behind
    // that. Drive the real sequence: pointerdown THEN click on Cancel.
    fireEvent.pointerDown(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('dialog', { name: 'Alex' })).toBeTruthy()

    // More info + a radio press are pointerdowns too — the drawer stays.
    fireEvent.pointerDown(within(dialog).getByRole('button', { name: 'More info' }))
    expect(screen.getByRole('dialog', { name: 'Alex' })).toBeTruthy()
  })

  it('Esc closes ONLY the dialog; the drawer stays open', () => {
    renderDrawerPlusDialog()
    const drawer = screen.getByRole('dialog', { name: 'Alex' })
    fireEvent.click(within(drawer).getByRole('button', { name: 'Join' }))
    expect(confirmDialog()).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Alex' })).toBeTruthy()
    expect(joinInstance).not.toHaveBeenCalled()
  })

  it("Cancel from a DRAWER-originated join returns focus to the drawer's Join button (not ✕)", () => {
    renderDrawerPlusDialog()
    const drawer = screen.getByRole('dialog', { name: 'Alex' })
    const drawerJoin = within(drawer).getByRole('button', { name: 'Join' })
    drawerJoin.focus()
    fireEvent.click(drawerJoin)
    const dialog = confirmDialog()
    expect(document.activeElement).not.toBe(drawerJoin) // moved into the modal

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    // The drawer's initial-focus effect is keyed on `open` ONLY — the dialog
    // opening/closing must not re-focus ✕ over the dialog's own restoration.
    expect(document.activeElement).toBe(drawerJoin)
  })
})

describe('modal behavior', () => {
  it('wears the HEAVY frost with no solid platform stripe (VRX-245)', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const classes = confirmDialog().className.split(/\s+/)
    expect(classes).toContain('glass')
    expect(classes).toContain('glass-frosted-heavy')
    // the drawer keeps the LIGHTER frost — the modal must not fall back to it
    expect(classes).not.toContain('glass-frosted')
    expect(classes).toContain('overflow-hidden')

    // No solid platform edge along the top (owner, 2026-11-06): the
    // PlatformPill word carries the platform.
    expect(confirmDialog().querySelector('[class*="h-[4px]"]')).toBeNull()
  })

  it('says Joining… on Join while the launch runs, like the Explore dialog', async () => {
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    const busy = within(dialog).getByRole('button', { name: i18n.t('explore.joinDenied.busy') })
    expect(busy).toHaveProperty('disabled', true)
    expect(within(dialog).queryByRole('button', { name: 'Join' })).toBeNull()

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })
  })

  it('Tab with focus OUTSIDE the panel re-enters the trap', () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    const opener = screen.getByRole('button', { name: 'open join' })
    fireEvent.click(opener)
    const dialog = confirmDialog()
    // Simulate focus escaping the panel (e.g. a devtools click, a late blur).
    opener.focus()
    expect(document.activeElement).toBe(opener)

    fireEvent.keyDown(document, { key: 'Tab' })

    expect(document.activeElement).not.toBe(opener)
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it("the global '/' search shortcut is suppressed while the dialog is open", () => {
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )
    const search = screen.getByPlaceholderText('Search friends')
    fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
    expect(confirmDialog()).toBeTruthy()

    fireEvent.keyDown(document, { key: '/' })
    expect(document.activeElement).not.toBe(search)

    // …and restored once the dialog is gone (the list is live again).
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: '/' })
    expect(document.activeElement).toBe(search)
  })

  it('a second join() for a DIFFERENT friend does NOT swap the parked dialog', async () => {
    const bea: Friend = { ...joinableFriend, platformUserId: 'usr_bea', displayName: 'Bea' }
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <OpenJoin friend={bea} />
        <JoinConfirmDialog />
      </>
    )
    const buttons = screen.getAllByRole('button', { name: 'open join' })
    fireEvent.click(buttons[0]!) // Alex's dialog parks
    expect(confirmDialog()).toBeTruthy()

    fireEvent.click(buttons[1]!) // Bea — must be ignored, not a silent swap
    expect(screen.getByRole('dialog', { name: 'Join this Public instance?' })).toBeTruthy()
    expect(within(confirmDialog()).getByText(/Alex is in/)).toBeTruthy()

    await act(async () => {
      fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })
    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({ friendId: 'usr_alex' }) // Alex, not Bea
    )
  })
})

describe('group instances get policy-space context', () => {
  const groupBase: InstanceInfo = {
    ...publicInstance,
    isGroup: true,
    groupName: 'Night Owls'
  }

  it.each([
    ['group-public', 'public', 'group-public', 'Public space', 'public'],
    ['group-plus', 'friends-plus', 'group-plus', 'Private space', 'private'],
    ['group', 'invite', 'group', 'Private space', 'private']
  ] as const)('%s → %s', (_case, openness, type, label, space) => {
    const friend: Friend = {
      ...joinableFriend,
      instance: { ...groupBase, openness, type }
    }
    mockFriends([friend])
    render(
      <>
        <OpenJoin friend={friend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    const policyPill = confirmDialog().querySelector('[data-policy-space-pill]')
    expect(policyPill?.textContent).toBe(label)
    expect(policyPill?.getAttribute('data-policy-space')).toBe(space)
  })

  it('CVR Friends of Friends is titled Friends+ and uses the public policy context', () => {
    mockFriends([], [cvrFriend])
    render(
      <>
        <OpenJoin friend={cvrFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

    expect(screen.queryByRole('dialog', { name: 'Join this Friends instance?' })).toBeNull()
    const accessPill = dialog.querySelector<HTMLElement>('[data-instance-pill]')
    expect(accessPill?.textContent).toBe('Friends+')
    const policyPill = dialog.querySelector('[data-policy-space-pill]')
    expect(policyPill?.textContent).toBe('Public space')
    expect(policyPill?.getAttribute('data-policy-space')).toBe('public')
  })

  it('CVR Friends of Members uses the public policy context', () => {
    const cvrGroupFriend: Friend = {
      ...cvrFriend,
      instance: {
        ...cvrInstance,
        type: 'friends-of-members',
        openness: 'friends-plus',
        isGroup: true,
        groupName: 'Night Owls'
      }
    }
    mockFriends([], [cvrGroupFriend])
    render(
      <>
        <OpenJoin friend={cvrGroupFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    expect(within(dialog).getByText('Public space')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'More info' }))
    expect(
      within(dialog).getByText(
        'Public spaces use stricter public-instance moderation rules. Conduct allowed in a private space may still be moderated here.'
      )
    ).toBeTruthy()
  })

  it('CVR Members Only uses the private policy context from its instance type', () => {
    const friend: Friend = {
      ...cvrFriend,
      instance: {
        ...cvrInstance,
        openness: 'invite',
        type: 'members-only',
        isGroup: true,
        groupName: 'Night Owls'
      }
    }
    mockFriends([], [friend])
    render(
      <>
        <OpenJoin friend={friend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'More info' }))

    const policyPill = confirmDialog().querySelector('[data-policy-space-pill]')
    expect(policyPill?.textContent).toBe('Private space')
    expect(
      within(confirmDialog()).getByText(
        'ChilloutVR uses different moderation rules in private spaces. Some public-space restrictions do not apply, and moderation relies more on local safety and instance-management tools. Platform-wide rules and enforcement still apply.'
      )
    ).toBeTruthy()
  })
})

describe('footnote persists a PICKED mode (CVR picker only)', () => {
  const cvrSecond: Friend = { ...cvrFriend, platformUserId: 'cvr_ren', displayName: 'Ren' }

  it('pick VR → footnote writes confirmJoin=false AND joinMode=vr; the NEXT join carries vr', async () => {
    mockFriends([], [cvrFriend, cvrSecond])
    render(
      <>
        <OpenJoin friend={cvrFriend} />
        <OpenJoin friend={cvrSecond} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getAllByRole('button', { name: 'open join' })[0]!)
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })
    fireEvent.click(
      within(within(dialog).getByRole('radiogroup', { name: 'Launch mode' })).getByRole('radio', {
        name: 'VR'
      })
    )

    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole('button', {
          name: "Don't ask again (turn it back on in Settings → Behavior)"
        })
      )
      await Promise.resolve()
    })

    expect(useSettingsStore.getState().settings.confirmJoin).toBe(false)
    expect(useSettingsStore.getState().settings.joinMode).toBe('vr')
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({ friendId: 'cvr_mika', mode: 'vr' })
    )

    // The NEXT join (confirmJoin now off → immediate) honors the persisted pick.
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'open join' })[1]!)
      await Promise.resolve()
    })
    expect(joinInstance).toHaveBeenCalledTimes(2)
    expect(joinInstance).toHaveBeenLastCalledWith({
      platform: 'chilloutvr',
      friendId: 'cvr_ren',
      mode: 'vr',
      expectedTarget: {
        worldId: cvrInstance.worldId,
        instanceId: cvrInstance.instanceId
      }
    })
  })

  it('VRChat path: the footnote does NOT write the desktop placeholder over joinMode', async () => {
    render(
      <>
        <OpenJoin friend={joinableFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    await act(async () => {
      fireEvent.click(
        within(confirmDialog()).getByRole('button', {
          name: "Don't ask again (turn it back on in Settings → Behavior)"
        })
      )
      await Promise.resolve()
    })

    expect(useSettingsStore.getState().settings.confirmJoin).toBe(false)
    expect(useSettingsStore.getState().settings.joinMode).toBe('ask') // untouched
  })
})

describe('focus management', () => {
  it('Cancel restores focus to the opening pill', () => {
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )
    const pill = screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' })
    pill.focus()
    fireEvent.click(pill)
    const dialog = confirmDialog()
    expect(document.activeElement).not.toBe(pill) // moved into the dialog

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(document.activeElement).toBe(pill)
  })

  it('Esc restores focus to the opening pill', () => {
    render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )
    const pill = screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' })
    pill.focus()
    fireEvent.click(pill)
    expect(confirmDialog()).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(document.activeElement).toBe(pill)
  })

  it('Confirm: the pill latches disabled, so focus lands on the main landmark (never <body>)', async () => {
    render(
      <>
        {/* jsdom gives <main> zero layout, which would collapse TanStack
            Virtual's measured rows. This focus-only test keeps the list out of
            that synthetic scroll surface; FriendsList's suites cover the real
            AppShell containment. */}
        <main tabIndex={-1} data-testid="main-landmark" />
        <FriendsList />
        <JoinConfirmDialog />
      </>
    )
    const pill = screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' })
    pill.focus()
    fireEvent.click(pill)

    await act(async () => {
      fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(document.activeElement).toBe(screen.getByTestId('main-landmark'))
  })

  it('a DISCONNECTED opener is skipped too — focus lands on the main landmark', () => {
    render(
      <>
        <main tabIndex={-1} data-testid="main-landmark">
          <OpenJoin friend={joinableFriend} />
        </main>
        <JoinConfirmDialog />
      </>
    )
    const opener = screen.getByRole('button', { name: 'open join' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = confirmDialog()
    // The opener leaves the DOM while the dialog is open (e.g. the friend
    // went offline and the list re-rendered without the row).
    opener.remove()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(document.activeElement).toBe(screen.getByTestId('main-landmark'))
  })

  it('focus wraps forward and backward in Review state', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    const movedInstance: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_other',
      instanceId: 'wrld_fixture:999~public'
    }
    updateFriend({ ...joinableFriend, instance: movedInstance })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    const moreInfo = within(dialog).getByRole('button', { name: 'More info' })
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    const review = within(dialog).getByRole('button', { name: 'Review updated location' })

    // DOM order: More info → Cancel → Review.
    review.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(moreInfo)

    moreInfo.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(review)

    // A middle focusable is left alone by the trap: no preventDefault, and
    // jsdom does not advance focus on a synthetic keydown.
    cancel.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
  })

  it('focus wraps forward and backward in unavailable state', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    updateFriend({ ...joinableFriend, presence: { state: 'offline' }, instance: null })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())
    expect(within(dialog).getByRole('status').textContent).not.toBe('')

    const moreInfo = within(dialog).getByRole('button', { name: 'More info' })
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })

    // DOM order: More info → Cancel.
    cancel.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(moreInfo)

    moreInfo.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(cancel)
  })

  it('focus wraps forward and backward in waiting state', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    // Announced through the dialog's one status region.
    expect(
      within(dialog)
        .getByText(/Waiting for updated location/)
        .closest('[role="status"]')
    ).not.toBeNull()
    const moreInfo = within(dialog).getByRole('button', { name: 'More info' })
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })

    cancel.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(moreInfo)

    moreInfo.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(cancel)
  })

  it('focus stays anchored on the panel during in-flight launch', async () => {
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    // Every action control is disabled in flight; the panel itself is the anchor.
    expect(document.activeElement).toBe(dialog)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(dialog)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(dialog)

    // Escape is ignored while the launch is committed.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).not.toBeNull()

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })
  })
})

describe("who's-there accessibility", () => {
  it('is a LIST whose avatars are named by PERSON, never by repeated status', () => {
    const sameInstance = Array.from({ length: 3 }, (_, i) => ({
      ...joinableFriend,
      platformUserId: `usr_${i}`,
      displayName: `F${i}`
    }))
    mockFriends(sameInstance)
    render(
      <>
        <OpenJoin friend={sameInstance[0]!} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    expect(within(dialog).getByRole('list')).toBeTruthy()
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3)
    for (const name of ['F0', 'F1', 'F2']) {
      expect(within(dialog).getByRole('img', { name })).toBeTruthy()
    }
    // No avatar announces a bare status as its accessible name.
    expect(within(dialog).queryByRole('img', { name: 'Online' })).toBeNull()
  })
})

describe('CVR explicit mode preference (no picker) still says what Confirm does', () => {
  it.each([
    ['vr', 'Will launch in VR.'],
    ['desktop', 'Will launch on desktop.']
  ] as const)('joinMode %s → the quiet will-launch line', (joinMode, copy) => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, joinMode },
      dirty: false
    })
    mockFriends([], [cvrFriend])
    render(
      <>
        <OpenJoin friend={cvrFriend} />
        <JoinConfirmDialog />
      </>
    )
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

    expect(within(dialog).queryByRole('radiogroup')).toBeNull()
    expect(within(dialog).getByText(copy)).toBeTruthy()
  })
})

describe('people-count pluralization', () => {
  it('count:1 renders the SINGULAR and other counts the plural', () => {
    expect(i18n.t('joinConfirm.peopleCount', { count: 1 })).toBe('1 person')
    expect(i18n.t('joinConfirm.peopleCount', { count: 7 })).toBe('7 people')
  })
})

describe('VRX-239/241 liveness contract', () => {
  it('target-changed does not yank focus back to Cancel (VRX-239 focus fix)', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)

    // Move focus away from Cancel before the click, as a keyboard user would.
    const moreInfo = within(dialog).getByRole('button', { name: 'More info' })
    moreInfo.focus()
    expect(document.activeElement).toBe(moreInfo)

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    // The pendingConfirm mutation (awaitingCacheAfter) must NOT re-run the focus
    // init and pull focus back to Cancel.
    expect(document.activeElement).not.toBe(cancel)
  })

  it('T1 same-key live update: copy updates, no drift state, mode+focus stay, one Join succeeds', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // Move focus away from Cancel so we can detect a focus yank.
    const moreInfo = within(dialog).getByRole('button', { name: 'More info' })
    moreInfo.focus()
    expect(document.activeElement).toBe(moreInfo)

    // Same hot instance, different cosmetic copy.
    updateFriend({
      ...joinableFriend,
      instance: { ...publicInstance, worldName: 'Updated Pug', userCount: 42 }
    })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    // Copy updated from the live cache.
    expect(within(dialog).getByText(/Updated Pug/)).toBeTruthy()
    // No drift, no waiting, no unavailable notice.
    expect(within(dialog).queryByText(/moved to a different instance/)).toBeNull()
    expect(within(dialog).queryByText(/Waiting for updated location/)).toBeNull()
    expect(within(dialog).queryByText(/is no longer available to join/)).toBeNull()

    const confirm = within(dialog).getByRole('button', { name: 'Join' })
    expect(confirm).toHaveProperty('disabled', false)
    // Focus did NOT yank back to Cancel when pendingConfirm mutated.
    expect(document.activeElement).toBe(moreInfo)

    await act(async () => {
      fireEvent.click(confirm)
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedTarget: {
          worldId: publicInstance.worldId,
          instanceId: publicInstance.instanceId
        }
      })
    )
  })

  it('T2 different-instance move: drift notice, Confirm disabled until Review, Join sends NEW target', async () => {
    const bea: Friend = { ...joinableFriend, platformUserId: 'usr_bea', displayName: 'Bea' }
    const { rerender } = render(
      <>
        <TestSurface friend={joinableFriend} />
        <OpenJoin friend={bea} />
      </>
    )
    const buttons = screen.getAllByRole('button', { name: 'open join' })
    fireEvent.click(buttons[0]!) // Alex's dialog parks.
    const dialog = confirmDialog()

    // Alex moves to a different instance while the dialog is open.
    const movedInstance: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_other',
      instanceId: 'wrld_fixture:999~public'
    }
    updateFriend({ ...joinableFriend, instance: movedInstance })
    rerender(
      <>
        <TestSurface friend={joinableFriend} />
        <OpenJoin friend={bea} />
      </>
    )
    await act(async () => await Promise.resolve())

    // The live copy is now the moved instance; the reviewed target is stale.
    expect(within(dialog).getByText(/moved to a different instance/)).toBeTruthy()
    const confirm = within(dialog).getByRole('button', { name: 'Join' })
    expect(confirm).toHaveProperty('disabled', true)
    const review = within(dialog).getByRole('button', { name: 'Review updated location' })

    // A second join() for the SAME friend during drift is ignored.
    fireEvent.click(buttons[0]!)
    expect(confirmDialog()).toBeTruthy()
    expect(joinInstance).not.toHaveBeenCalled()

    // A join() for a DIFFERENT friend during drift is also ignored.
    fireEvent.click(buttons[1]!)
    expect(confirmDialog()).toBeTruthy()
    expect(joinInstance).not.toHaveBeenCalled()

    // Review accepts the live target.
    await act(async () => {
      fireEvent.click(review)
      await Promise.resolve()
    })

    expect(within(dialog).queryByText(/moved to a different instance/)).toBeNull()
    expect(confirm).toHaveProperty('disabled', false)

    await act(async () => {
      fireEvent.click(confirm)
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedTarget: {
          worldId: 'wrld_other',
          instanceId: 'wrld_fixture:999~public'
        }
      })
    )
  })

  it.each([
    {
      label: 'offline',
      mutate: () =>
        updateFriend({ ...joinableFriend, presence: { state: 'offline' }, instance: null })
    },
    {
      label: 'removed',
      mutate: () => mockFriends([], [])
    },
    {
      label: 'nonjoinable',
      mutate: () => updateFriend({ ...joinableFriend, status: 'ask-me' })
    },
    {
      label: 'query error',
      mutate: () => {
        useFriendsMock.mockReturnValue({
          data: undefined,
          isPending: false,
          isError: true,
          isFetching: false,
          dataUpdatedAt: 0,
          refetch: vi.fn()
        })
        // The dialog's Confirm preflight reads the REAL TanStack query state,
        // not just the hook mock. A retained stale array must not mask the error.
        queryClient
          .getQueryCache()
          .find({ queryKey: friendsQueryKey('vrchat') })
          ?.setState({
            status: 'error',
            data: undefined,
            error: new Error('query failed')
          })
      }
    }
  ])(
    'T3 $label: fail-closed in place, no Join, no persist, Cancel works, zero IPC',
    async ({ mutate }) => {
      const saveSettings = vi.fn().mockResolvedValue(DEFAULT_SETTINGS)
      window.vrx = { ...window.vrx, saveSettings } as unknown as typeof window.vrx
      const { rerender } = render(
        <>
          <WithPersistence />
          <TestSurface friend={joinableFriend} />
        </>
      )
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      const dialog = confirmDialog()

      mutate()
      rerender(
        <>
          <WithPersistence />
          <TestSurface friend={joinableFriend} />
        </>
      )
      await act(async () => await Promise.resolve())

      expect(within(dialog).getByText(/is no longer available to join/)).toBeTruthy()
      const confirm = within(dialog).getByRole('button', { name: 'Join' })
      expect(confirm).toHaveProperty('disabled', true)

      // Don't-ask-again is shown but inert (or absent in drift); it cannot persist.
      const dontAsk = within(dialog).queryByRole('button', { name: /Don't ask again/ })
      if (dontAsk) expect(dontAsk).toHaveProperty('disabled', true)

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
      expect(joinInstance).not.toHaveBeenCalled()
      expect(useSettingsStore.getState().settings.confirmJoin).toBe(true)
      expect(saveSettings).not.toHaveBeenCalled()
    }
  )

  it('T4 Confirm re-reads the cache not the closure: synchronous cache write blocks stale Join', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // BEFORE React re-renders, write a different instance into the cache.
    const movedInstance: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_other',
      instanceId: 'wrld_fixture:999~public'
    }
    updateFriend({ ...joinableFriend, instance: movedInstance })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    // Renderer preflight caught the drift BEFORE calling main.
    expect(joinInstance).not.toHaveBeenCalled()

    // After re-render the dialog enters review-required / drift state.
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())
    expect(within(dialog).getByText(/moved to a different instance/)).toBeTruthy()
  })

  it('T4b acknowledgment accepts only the presented key: post-render cache advance makes Review a NO-OP', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // First render shows drift against moved-1; the Review button captures the
    // presented key (moved-1) in its click closure.
    const moved1: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_moved_1',
      instanceId: 'wrld_fixture:111~public'
    }
    updateFriend({ ...joinableFriend, instance: moved1 })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())
    expect(within(dialog).getByRole('button', { name: 'Review updated location' })).toBeTruthy()

    // Cache advances to moved-2 AFTER the last render but BEFORE the Review click.
    // The Review closure still holds moved-1, so accepting moved-2 would be
    // consent for a target the user was never shown.
    const moved2: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_moved_2',
      instanceId: 'wrld_fixture:222~public'
    }
    updateFriend({ ...joinableFriend, instance: moved2 })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Review updated location' }))
      await Promise.resolve()
    })

    // Review must be a NO-OP: the dialog stays in drift and Confirm stays disabled.
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())
    expect(joinInstance).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: 'Review updated location' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', true)
  })

  it('target-changed with cache already at a different healthy target enters Review immediately', async () => {
    let resolveJoin!: (result: { ok: false; reason: 'target-changed' }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: false; reason: 'target-changed' }>((resolve) => {
          resolveJoin = resolve
        })
    )
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    // While the IPC is pending, the live cache advances to a different target.
    const movedInstance: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_other',
      instanceId: 'wrld_fixture:999~public'
    }
    updateFriend({ ...joinableFriend, instance: movedInstance })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    await act(async () => {
      resolveJoin({ ok: false, reason: 'target-changed' })
      await Promise.resolve()
    })

    // Finding 1: the fresh reread sees the already-advanced target and enters
    // Review NOW, instead of arming the generation guard and waiting forever.
    expect(within(dialog).queryByText(/Waiting for updated location/)).toBeNull()
    expect(within(dialog).getByText(/moved to a different instance/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', true)
    expect(joinInstance).toHaveBeenCalledOnce()
  })

  it('deferred IPC: target-changed response arrives after the cache has already advanced to B', async () => {
    let resolveJoin!: (result: { ok: false; reason: 'target-changed' }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: false; reason: 'target-changed' }>((resolve) => {
          resolveJoin = resolve
        })
    )
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    // Cache advances to B AFTER the IPC is already in flight.
    const instanceB: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_b',
      instanceId: 'wrld_fixture:bbb~public'
    }
    updateFriend({ ...joinableFriend, instance: instanceB })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    await act(async () => {
      resolveJoin({ ok: false, reason: 'target-changed' })
      await Promise.resolve()
    })

    expect(within(dialog).queryByText(/Waiting for updated location/)).toBeNull()
    expect(within(dialog).getByText(/moved to a different instance/)).toBeTruthy()
    expect(joinInstance).toHaveBeenCalledOnce()
  })

  it('query error with retained stale data shows unavailable only, never drift or Review', async () => {
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // First the cache drifts to a different instance.
    const movedInstance: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_other',
      instanceId: 'wrld_fixture:999~public'
    }
    updateFriend({ ...joinableFriend, instance: movedInstance })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    // Then the background query fails while the stale drift data is GENUINELY
    // retained (review F5b: the old version set `data: undefined` everywhere,
    // so the name was a lie — nothing stale survived). TanStack keeps the last
    // good data on a background error; mirror that: the hook reports the real
    // drifted list with `isError: true`, and the cache entry flips to error
    // WITHOUT clearing its data (partial setState merges, `data` untouched).
    const staleQuery = queryClient.getQueryCache().find({ queryKey: friendsQueryKey('vrchat') })
    const staleFriends = queryClient.getQueryData<Friend[]>(friendsQueryKey('vrchat'))
    expect(staleFriends?.[0]?.instance?.instanceId).toBe(movedInstance.instanceId)
    useFriendsMock.mockReturnValue({
      data: staleFriends,
      isPending: false,
      isError: true,
      isFetching: false,
      dataUpdatedAt: staleQuery!.state.dataUpdatedAt,
      refetch: vi.fn()
    })
    staleQuery?.setState({
      status: 'error',
      error: new Error('query failed')
    })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    // Finding 4: precedence must be exclusive — unhealthy query wins.
    expect(within(dialog).getByText(/is no longer available to join/)).toBeTruthy()
    expect(within(dialog).queryByText(/moved to a different instance/)).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Review updated location' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', true)
  })

  it('main returning target-changed sets awaitingCacheAfter and blocks Confirm until cache advances', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(within(dialog).getByText(/Waiting for updated location/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', true)

    // Programmatic Confirm while still waiting must be rejected locally by the
    // awaitingCacheAfter guard without a second IPC round-trip.
    const { result: joinStore } = renderHook(() => useJoinInstance())
    let confirmResult: string | null = null
    await act(async () => {
      confirmResult = await joinStore.current.confirmPending('desktop')
    })
    expect(confirmResult).toBe('review-required')
    expect(joinInstance).toHaveBeenCalledOnce()

    // Cache advances with the SAME target (no drift) — the awaiting-cache guard lifts.
    updateFriend({ ...joinableFriend, instance: { ...publicInstance, userCount: 99 } })
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    expect(within(dialog).queryByText(/Waiting for updated location/)).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', false)
  })

  it('target-changed waiting clears when a refetch returns identical data', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
    const refetchSpy = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue(undefined)
    const { rerender } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(within(dialog).getByText(/Waiting for updated location/)).toBeTruthy()
    // The arm path asks for one read so 'manual' reconcile cadences cannot
    // strand the dialog if no WS event arrives; a read already running is
    // reused, never restarted.
    expect(refetchSpy).toHaveBeenCalledWith(
      { queryKey: friendsQueryKey('vrchat') },
      { cancelRefetch: false }
    )

    // Identical data but a newer dataUpdatedAt watermark: the render-subscribed
    // field advances and lifts the guard even though structural sharing would
    // keep the friends array reference stable.
    mockFriends([joinableFriend])
    rerender(<TestSurface friend={joinableFriend} />)
    await act(async () => await Promise.resolve())

    expect(within(dialog).queryByText(/Waiting for updated location/)).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', false)
    refetchSpy.mockRestore()
  })

  it('T6 mode preserved across accepted drift: CVR VR choice survives Review', async () => {
    mockFriends([], [cvrFriend])
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, joinMode: 'ask' },
      dirty: false
    })
    const { rerender } = render(<TestSurface friend={cvrFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

    const group = within(dialog).getByRole('radiogroup', { name: 'Launch mode' })
    fireEvent.click(within(group).getByRole('radio', { name: 'VR' }))

    const movedInstance: InstanceInfo = {
      ...cvrInstance,
      worldId: 'cvr_other',
      instanceId: 'cvr_world:xyz'
    }
    updateFriend({ ...cvrFriend, instance: movedInstance })
    rerender(<TestSurface friend={cvrFriend} />)
    await act(async () => await Promise.resolve())

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Review updated location' }))
      await Promise.resolve()
    })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'vr',
        expectedTarget: {
          worldId: 'cvr_other',
          instanceId: 'cvr_world:xyz'
        }
      })
    )
  })

  it('T7 drifted/aborted confirm does NOT persist settings', async () => {
    mockFriends([], [cvrFriend])
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, joinMode: 'ask' },
      dirty: false
    })
    const saveSettings = vi.fn().mockResolvedValue(DEFAULT_SETTINGS)
    window.vrx = { ...window.vrx, saveSettings } as unknown as typeof window.vrx
    const { rerender } = render(
      <>
        <WithPersistence />
        <TestSurface friend={cvrFriend} />
      </>
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })

    const group = within(dialog).getByRole('radiogroup', { name: 'Launch mode' })
    fireEvent.click(within(group).getByRole('radio', { name: 'VR' }))

    const movedInstance: InstanceInfo = {
      ...cvrInstance,
      worldId: 'cvr_other',
      instanceId: 'cvr_world:xyz'
    }
    updateFriend({ ...cvrFriend, instance: movedInstance })
    rerender(
      <>
        <WithPersistence />
        <TestSurface friend={cvrFriend} />
      </>
    )
    await act(async () => await Promise.resolve())

    // In drift the footnote is replaced by Review — there is no "don't ask again" surface.
    expect(within(dialog).queryByRole('button', { name: /Don't ask again/ })).toBeNull()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Review updated location' }))
      await Promise.resolve()
    })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    // Settings were NOT persisted for a drifted confirm.
    expect(useSettingsStore.getState().settings.confirmJoin).toBe(true)
    expect(useSettingsStore.getState().settings.joinMode).toBe('ask')
    expect(saveSettings).not.toHaveBeenCalled()

    // Aborted confirm: a fresh open + Cancel also leaves settings untouched.
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Join this Friends+ instance?' })).getByRole(
        'button',
        { name: 'Cancel' }
      )
    )
    expect(useSettingsStore.getState().settings.confirmJoin).toBe(true)
    expect(useSettingsStore.getState().settings.joinMode).toBe('ask')
  })

  it("T7b Don't ask again does not persist when the cache has drifted since the last render", async () => {
    const saveSettings = vi.fn().mockResolvedValue(DEFAULT_SETTINGS)
    window.vrx = { ...window.vrx, saveSettings } as unknown as typeof window.vrx
    render(
      <>
        <WithPersistence />
        <TestSurface friend={joinableFriend} />
      </>
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    // The cache drifts BEFORE React re-renders, so the dialog still shows the
    // normal footnote but confirmPending's fresh cache read sees the drift.
    const movedInstance: InstanceInfo = {
      ...publicInstance,
      worldId: 'wrld_other',
      instanceId: 'wrld_fixture:999~public'
    }
    updateFriend({ ...joinableFriend, instance: movedInstance })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /Don't ask again/ }))
      await Promise.resolve()
    })

    expect(joinInstance).not.toHaveBeenCalled()
    expect(useSettingsStore.getState().settings.confirmJoin).toBe(true)
    expect(saveSettings).not.toHaveBeenCalled()
  })
})

describe('a Join from a hot instance follows the instance', () => {
  const bea: Friend = { ...joinableFriend, platformUserId: 'usr_bea', displayName: 'Bea' }
  const elsewhere: InstanceInfo = {
    ...publicInstance,
    worldId: 'wrld_other',
    instanceId: 'wrld_other:999~public'
  }

  /** The hot card and sheet open the dialog through one member, for the instance. */
  function OpenHotJoin({ friend }: { friend: Friend }): React.JSX.Element {
    const { join } = useJoinInstance()
    return (
      <button type="button" onClick={() => void join(friend, { fromHotInstance: true })}>
        open hot join
      </button>
    )
  }

  function Surface({ hot }: { hot: boolean }): React.JSX.Element {
    return (
      <>
        {hot ? <OpenHotJoin friend={joinableFriend} /> : <OpenJoin friend={joinableFriend} />}
        <JoinConfirmDialog />
      </>
    )
  }

  const moved: Friend = { ...joinableFriend, instance: elsewhere }
  const offline: Friend = { ...joinableFriend, presence: { state: 'offline' }, instance: null }

  async function openThenAlexLeaves(
    hot: boolean,
    roster: Friend[],
    alexNow: Friend = moved
  ): Promise<HTMLElement> {
    mockFriends(roster)
    const { rerender } = render(<Surface hot={hot} />)
    fireEvent.click(screen.getByRole('button', { name: hot ? 'open hot join' : 'open join' }))
    const dialog = confirmDialog()
    updateFriend(alexNow)
    rerender(<Surface hot={hot} />)
    await act(async () => await Promise.resolve())
    return dialog
  }

  it.each([
    ['moves on', moved],
    ['goes offline', offline]
  ])('joins through a friend still there when the one it went through %s', async (_, alexNow) => {
    const dialog = await openThenAlexLeaves(true, [joinableFriend, bea], alexNow)

    // Bea is still in the instance the user picked: nothing to review.
    expect(within(dialog).queryByText(/moved to a different instance/)).toBeNull()
    expect(within(dialog).queryByText(/is no longer available to join/)).toBeNull()
    expect(within(dialog).getByText(/Bea is in The Great Pug/)).toBeTruthy()
    const confirm = within(dialog).getByRole('button', { name: 'Join' })
    expect(confirm).toHaveProperty('disabled', false)
    await act(async () => {
      fireEvent.click(confirm)
      await Promise.resolve()
    })

    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        friendId: 'usr_bea',
        expectedTarget: { worldId: publicInstance.worldId, instanceId: publicInstance.instanceId }
      })
    )
  })

  it('shows the move once nobody is left in the instance', async () => {
    const dialog = await openThenAlexLeaves(true, [joinableFriend])
    expect(within(dialog).getByText(/Alex moved to a different instance/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', true)
  })

  it('a Join from a friend still follows that friend', async () => {
    const dialog = await openThenAlexLeaves(false, [joinableFriend, bea])
    expect(within(dialog).getByText(/Alex moved to a different instance/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Join' })).toHaveProperty('disabled', true)
  })
})

describe('defensive latch clear (VRX-239/241)', () => {
  it.each(['identity', 'auth', 'unmount'] as const)(
    'clears and fences a direct join at %s boundary',
    async (boundary) => {
      useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, confirmJoin: false } })
      let finish!: (value: { ok: false; reason: 'cooldown' }) => void
      joinInstance.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      const view = render(<TestSurface friend={joinableFriend} />)
      fireEvent.click(screen.getByRole('button', { name: 'open join' }))
      const hook = renderHook(() => useJoinInstance())
      expect(hook.result.current.pendingConfirm).toBeNull()
      expect(hook.result.current.isJoining).toBe(true)
      act(() => {
        if (boundary === 'identity') fireIdentityBoundary!({ platform: 'vrchat' })
        else if (boundary === 'auth')
          fireFriendEvent!({ type: 'auth-invalidated', platform: 'vrchat' })
        else view.unmount()
      })
      expect(hook.result.current.isJoining).toBe(false)
      await act(async () => {
        finish({ ok: false, reason: 'cooldown' })
        await Promise.resolve()
      })
      expect(hook.result.current.joinFailureFor(joinableFriend)).toBeNull()
    }
  )

  it('identity-boundary for the dialog platform closes the dialog', () => {
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(confirmDialog()).toBeTruthy()

    act(() => fireIdentityBoundary!({ platform: 'vrchat' }))

    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    expect(joinInstance).not.toHaveBeenCalled()
  })

  it('auth-invalidated for the dialog platform closes the dialog', () => {
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(confirmDialog()).toBeTruthy()

    act(() => fireFriendEvent!({ type: 'auth-invalidated', platform: 'vrchat' }))

    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    expect(joinInstance).not.toHaveBeenCalled()
  })

  it('boundary for the OTHER platform leaves the dialog open', () => {
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(confirmDialog()).toBeTruthy()

    act(() => fireIdentityBoundary!({ platform: 'chilloutvr' }))
    act(() => fireFriendEvent!({ type: 'auth-invalidated', platform: 'chilloutvr' }))

    expect(confirmDialog()).toBeTruthy()
    expect(joinInstance).not.toHaveBeenCalled()
  })

  it('unmount while pending clears the global latch', () => {
    const { unmount } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    expect(confirmDialog()).toBeTruthy()

    unmount()

    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.pendingConfirm).toBeNull()
  })

  it('identity-boundary clears the dialog even while a launch is in flight', async () => {
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    act(() => fireIdentityBoundary!({ platform: 'vrchat' }))
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })

    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.pendingConfirm).toBeNull()
    expect(result.current.isJoining).toBe(false)
  })

  it('auth-invalidated clears the dialog even while a launch is in flight', async () => {
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    act(() => fireFriendEvent!({ type: 'auth-invalidated', platform: 'vrchat' }))
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })

    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.pendingConfirm).toBeNull()
    expect(result.current.isJoining).toBe(false)
  })

  it('unmount while in-flight clears the latch and a late response does not resurrect state', async () => {
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    const { unmount } = render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    unmount()

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })

    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.pendingConfirm).toBeNull()
    expect(result.current.isJoining).toBe(false)
  })

  it('late target-changed response after boundary does not reconstruct pendingConfirm', async () => {
    let resolveJoin!: (result: { ok: false; reason: 'target-changed' }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise<{ ok: false; reason: 'target-changed' }>((resolve) => {
          resolveJoin = resolve
        })
    )
    render(<TestSurface friend={joinableFriend} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))
    const dialog = confirmDialog()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
      await Promise.resolve()
    })

    act(() => fireIdentityBoundary!({ platform: 'vrchat' }))
    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()

    await act(async () => {
      resolveJoin({ ok: false, reason: 'target-changed' })
      await Promise.resolve()
    })

    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.pendingConfirm).toBeNull()
    expect(result.current.isJoining).toBe(false)
  })
})

describe('join() guard', () => {
  it('non-joinable friend cannot open the gate; an honest failure blip appears instead', () => {
    const askMe: Friend = { ...joinableFriend, status: 'ask-me' }
    mockFriends([askMe])
    render(<TestSurface friend={askMe} />)
    fireEvent.click(screen.getByRole('button', { name: 'open join' }))

    expect(screen.queryByRole('dialog', { name: /Join this .* instance\?/ })).toBeNull()
    expect(joinInstance).not.toHaveBeenCalled()
    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.joinFailedFor(askMe)).toBe(true)
    expect(result.current.joinFailureFor(askMe)).toBe('not-joinable')
  })
})

describe('Explore confirmation source', () => {
  it("names a room's access with the same words as every other instance", () => {
    render(<ExploreTestSurface room={{ ...exploreRoom, access: 'group-public' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    expect(within(dialog).getByText(i18n.t('friends.instance.type.group-public'))).toBeTruthy()
  })

  it('shows the access as the shared instance pill under the platform pill', () => {
    render(<ExploreTestSurface />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })

    // The same pill (and tier colour) as the friend dialog and the world sheet.
    const pill = within(dialog).getByText('Public')
    expect(pill.getAttribute('data-instance-pill')).toBe('')
    expect(pill.style.color).toBe('var(--op-public-text)')
    expect(pill.parentElement?.querySelector('[data-platform-pill]')).not.toBeNull()
  })

  it('says the count is unknown instead of guessing a number', () => {
    render(
      <ExploreTestSurface
        room={{
          ...exploreRoom,
          occupancy: { state: 'unknown', value: null, source: 'vrc-room-n-users' }
        }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    expect(within(dialog).getByText(i18n.t('explore.countUnknown'))).toBeTruthy()
  })

  it('keeps an opened Explore confirmation mounted, traps focus, and cancels with Escape', () => {
    render(<ExploreTestSurface />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))

    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)
    const more = within(dialog).getByRole('button', { name: 'More info' })
    more.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: /Don't ask again/ })
    )

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Explore World' })).toBeNull()
  })

  it('closes on a press on its scrim, which stays there, so the Explore sheet behind stays open', () => {
    const pressBehind = vi.fn()
    document.addEventListener('pointerdown', pressBehind)
    try {
      render(<ExploreTestSurface />)
      fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
      const pressed = fireEvent.pointerDown(screen.getByTestId('join-confirm-scrim'), {
        pointerType: 'mouse'
      })

      expect(pressed).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Explore World' })).toBeNull()
      expect(pressBehind).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('pointerdown', pressBehind)
    }
  })

  it('closes on a touch tap’s click on its scrim, not its press', () => {
    render(<ExploreTestSurface />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const scrim = screen.getByTestId('join-confirm-scrim')
    fireEvent.pointerDown(scrim, { pointerType: 'touch' })
    expect(screen.getByRole('dialog', { name: 'Explore World' })).toBeTruthy()
    fireEvent.click(scrim)

    expect(screen.queryByRole('dialog', { name: 'Explore World' })).toBeNull()
  })

  it('uses the same no-picker VRC and explicit-CVR mode semantics, including never ask again', async () => {
    const joinExploreRoom = vi.fn().mockResolvedValue({ ok: true })
    window.vrx = { ...window.vrx, joinExploreRoom } as unknown as Window['vrx']
    const firstSurface = render(<ExploreTestSurface />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const vrcDialog = screen.getByRole('dialog', { name: 'Explore World' })
    expect(within(vrcDialog).queryByRole('radiogroup')).toBeNull()
    expect(within(vrcDialog).getByText(/VRChat chooses VR or desktop/)).toBeTruthy()
    fireEvent.click(within(vrcDialog).getByRole('button', { name: /Don't ask again/ }))
    await waitFor(() => expect(joinExploreRoom).toHaveBeenCalledTimes(1))
    expect(joinExploreRoom).toHaveBeenCalledWith({
      platform: 'vrchat',
      selectionRef: 'explore-selection-ref',
      mode: 'desktop'
    })
    expect(useSettingsStore.getState().settings.confirmJoin).toBe(false)
    firstSurface.unmount()

    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, confirmJoin: true, joinMode: 'vr' },
      dirty: false
    })
    const cvrWorld: ExploreWorld = { ...exploreWorld, platform: 'chilloutvr', worldId: 'cvr_world' }
    const cvrRoom: ExploreRoom = {
      ...exploreRoom,
      platform: 'chilloutvr',
      worldId: 'cvr_world',
      roomId: 'cvr_room',
      action: { state: 'available', selectionRef: 'cvr-selection-ref' }
    }
    render(<ExploreTestSurface world={cvrWorld} room={cvrRoom} />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const cvrDialog = screen.getByRole('dialog', { name: 'Explore World' })
    expect(within(cvrDialog).queryByRole('radiogroup')).toBeNull()
    expect(within(cvrDialog).getByText('Will launch in VR.')).toBeTruthy()
    fireEvent.click(within(cvrDialog).getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(joinExploreRoom).toHaveBeenCalledTimes(2))
    expect(joinExploreRoom).toHaveBeenLastCalledWith({
      platform: 'chilloutvr',
      selectionRef: 'cvr-selection-ref',
      mode: 'vr'
    })
  })

  it('clears only the matching Explore confirmation at an account boundary and fences a late join', async () => {
    let resolveJoin!: (value: { ok: true }) => void
    const joinExploreRoom = vi.fn(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    window.vrx = { ...window.vrx, joinExploreRoom } as unknown as Window['vrx']
    render(<ExploreTestSurface />)
    fireEvent.click(screen.getByRole('button', { name: 'open explore join' }))
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(joinExploreRoom).toHaveBeenCalledTimes(1))
    expect(within(dialog).getByRole('button', { name: 'Joining…' })).toHaveProperty(
      'disabled',
      true
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Explore World' })).toBeTruthy()

    act(() => fireIdentityBoundary!({ platform: 'vrchat' }))
    expect(screen.queryByRole('dialog', { name: 'Explore World' })).toBeNull()
    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })
    const { result } = renderHook(() => useJoinInstance())
    expect(result.current.pendingConfirm).toBeNull()
    expect(result.current.isJoining).toBe(false)
  })

  it('keeps focus on the inert Explore panel during a launch and returns a committed join to main', async () => {
    let resolveJoin!: (value: { ok: true }) => void
    const joinExploreRoom = vi.fn(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveJoin = resolve
        })
    )
    window.vrx = { ...window.vrx, joinExploreRoom } as unknown as Window['vrx']
    render(
      <main tabIndex={-1}>
        <ExploreTestSurface />
      </main>
    )
    const opener = screen.getByRole('button', { name: 'open explore join' })
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(joinExploreRoom).toHaveBeenCalledOnce())

    opener.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(dialog)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(dialog)

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(document.querySelector('main'))
  })

  it('keeps focus in the world sheet that opened it after a failed Join', async () => {
    const joinExploreRoom = vi.fn().mockResolvedValue({ ok: false, reason: 'launch-failed' })
    window.vrx = { ...window.vrx, joinExploreRoom } as unknown as Window['vrx']
    render(
      <main tabIndex={-1}>
        <div role="dialog" aria-label="World sheet">
          <button type="button">Close sheet</button>
          <OpenExplore />
        </div>
        <JoinConfirmDialog />
      </main>
    )
    const opener = screen.getByRole('button', { name: 'open explore join' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Explore World' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Explore World' })).toBeNull())

    expect(document.activeElement).toBe(opener)
  })
})
