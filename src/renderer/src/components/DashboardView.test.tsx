// @vitest-environment jsdom
/**
 * DashboardView state tests (audit W5).
 *
 * Pins the load/error contract added in W5: with no cached data an outage must
 * show an explicit error — never the misleading "0 / 0 / 0" stat cards — and an
 * in-flight initial load must show "loading". Partial data (one platform up)
 * renders normally.
 *
 * The queries module is mocked at the hook seam (per the render-check recipe):
 * DashboardView consumes only { data, isPending } from useFriends.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  render,
  renderHook,
  screen,
  cleanup,
  fireEvent,
  act,
  waitFor,
  within
} from '@testing-library/react'
import { layoutFromUnknownSections } from '@shared/dashboardLayout'
import type { Friend, VrcFriend } from '@shared/types'
import type { ExplorePlatformSnapshot, ExploreWorld, ExploreWorldSnapshot } from '@shared/explore'
import { DEFAULT_SETTINGS } from '@shared/settings'
import i18n from '../i18n'
import { translate as msg } from '../i18n/translate'
import { useSettingsStore } from '../stores/settings'
import { useFriendsStore } from '../stores/friends'
import { useUiStore } from '../stores/ui'
import { useJoinInstance } from '../hooks/useJoinInstance'
import { queryClient } from '../queries/queryClient'
import { exploreQueryKey } from '../queries/explore'
import { instancePillFor } from '../utils/instancePill'
import DashboardView from './DashboardView'

const useFriendsMock = vi.hoisted(() => vi.fn())
const avatarData = vi.hoisted(() => ({ current: null as string | null }))
// Keep the real `scopeByPlatformFilter` (pure) — only the hook is stubbed.
vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: useFriendsMock
}))
vi.mock('../hooks/useAvatar', () => ({ useAvatar: () => avatarData.current }))
// The glance sections have their own tests (DashboardGlance.test.tsx); here each
// is a marker that shows where it mounts.
const SOME_GLANCE = vi.hoisted((): { wearing: object[] | null; invites: object | null } => ({
  wearing: [],
  invites: { latest: [], total: 0 }
}))
const glanceData = vi.hoisted(() => ({ value: SOME_GLANCE, platforms: [] as readonly string[] }))
vi.mock('./DashboardGlance', () => ({
  default: ({ section, span }: { section: string; span?: number }) => (
    <div data-testid="dashboard-glance" data-section={section} data-span={span} />
  )
}))
vi.mock('../hooks/useGlance', () => ({
  useGlance: (platforms: readonly string[]) => {
    glanceData.platforms = platforms
    return glanceData.value
  }
}))
const signedOut = vi.hoisted(() => ({ value: false }))
vi.mock('../queries/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/auth')>()),
  useAuthStatus: (platform: 'vrchat' | 'chilloutvr') => ({
    data: signedOut.value
      ? { platform, state: 'unauthenticated' }
      : {
          platform,
          state: 'authenticated',
          accountId: `${platform}-test`,
          displayName: 'Test User'
        }
  })
}))

// Assertions go through the shared catalog, so a copy tweak doesn't break behavior tests.

type QueryStub = {
  data: Friend[] | undefined
  isPending: boolean
  isFetching?: boolean
  isError?: boolean
  isEnabled?: boolean
  dataUpdatedAt?: number
  refetch?: ReturnType<typeof vi.fn>
}

function stubQueries(vrc: QueryStub, cvr: QueryStub): void {
  useFriendsMock.mockImplementation((platform: string) => (platform === 'vrchat' ? vrc : cvr))
}

function makeFriend(overrides: Partial<VrcFriend> = {}): Friend {
  const base: VrcFriend = {
    platform: 'vrchat',
    platformUserId: 'usr_1',
    displayName: 'Alice',
    avatarUrl: null,
    presence: { state: 'in-game' },
    status: 'online',
    statusDescription: null,
    trustRank: 'known',
    instance: null,
    isFavorite: false,
    favoriteGroupIds: [],
    linkedPersonId: null
  }
  return { ...base, ...overrides }
}

const publicWorld = (
  id: string,
  name: string,
  worldName = 'SunDown',
  thumbnailUrl: string | null = null
): Friend =>
  makeFriend({
    platformUserId: id,
    displayName: name,
    instance: {
      worldId: 'wrld_sun',
      instanceId: 'wrld_sun:1~public',
      worldName,
      thumbnailUrl,
      type: 'public',
      openness: 'public',
      isGroup: false,
      groupName: null,
      groupId: null,
      groupImageUrl: null,
      region: 'us',
      userCount: 6
    }
  })

const groupWorld = (id: string, name: string): Friend =>
  makeFriend({
    platformUserId: id,
    displayName: name,
    instance: {
      worldId: 'wrld_group',
      instanceId: 'wrld_group:1~groupPlus',
      worldName: 'Group Hangout',
      thumbnailUrl: null,
      type: 'group-plus',
      openness: 'invite-plus',
      isGroup: true,
      groupName: 'The Cool Group',
      groupId: null,
      groupImageUrl: null,
      region: 'us',
      userCount: 4
    }
  })

function PendingProbe(): React.JSX.Element {
  const { pendingConfirm, cancelPending } = useJoinInstance()
  return (
    <div>
      <span data-testid="pending">{pendingConfirm?.displayName ?? 'none'}</span>
      <button type="button" data-testid="cancel" onClick={cancelPending} />
    </div>
  )
}

afterEach(() => {
  cleanup()
  useUiStore.setState({ activeTab: 'dashboard', settingsCategory: 'appearance' })
  useFriendsMock.mockReset()
  avatarData.current = null
  useFriendsStore.setState({ platformFilter: 'all' }) // reset the global filter
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS }) // reset any mutated settings
  queryClient.removeQueries({ queryKey: ['explore'] })
})

function seedExplorePreview(): void {
  const world: ExploreWorld = {
    platform: 'vrchat',
    worldId: 'world-preview',
    worldRef: 'world-preview-ref',
    name: 'Preview world',
    thumbnailUrl: null,
    activity: { state: 'complete', value: 3, source: 'vrc-world-occupants' },
    visibleRoomCount: { state: 'complete', value: 1, source: 'visible-rooms' },
    popularity: null,
    sourceOrder: 0
  }
  const source: ExplorePlatformSnapshot = {
    platform: 'vrchat',
    worlds: [world],
    status: 'ready',
    problem: null,
    isStale: false,
    updatedAt: 1
  }
  const sheet: ExploreWorldSnapshot = {
    ...source,
    world,
    rooms: [],
    roomsComplete: true
  }
  queryClient.setQueryData(exploreQueryKey('vrchat'), source)
  window.vrx = {
    getExploreWorld: vi.fn().mockResolvedValue(sheet),
    cancelExploreWorld: vi.fn().mockResolvedValue(undefined),
    getExploreImage: vi.fn().mockResolvedValue(null)
  } as unknown as Window['vrx']
}

describe('DashboardView states (W5)', () => {
  it('keeps an open Popular now sheet open when friends finish loading', async () => {
    stubQueries({ data: undefined, isPending: true }, { data: undefined, isPending: true })
    seedExplorePreview()
    const { rerender } = render(<DashboardView />)
    fireEvent.click(screen.getByRole('button', { name: /^Preview world on VRChat\. View rooms$/i }))
    const sheetName = /Visible public rooms for Preview world/
    await waitFor(() => expect(screen.getByRole('dialog', { name: sheetName })).toBeTruthy())

    stubQueries(
      { data: [publicWorld('usr_a', 'Amy')], isPending: false },
      { data: [], isPending: false }
    )
    rerender(<DashboardView />)

    expect(screen.getByText(msg('dashboard.statOnlineLabel'))).toBeTruthy()
    expect(screen.getByRole('dialog', { name: sheetName })).toBeTruthy()
  })

  it('shows loading (not 0/0/0) while both queries are pending with no data', () => {
    stubQueries({ data: undefined, isPending: true }, { data: undefined, isPending: true })
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.loading'))).toBeTruthy()
    expect(screen.queryByText(msg('dashboard.statOnlineLabel'))).toBeNull() // no stat cards
  })

  it('keeps showing loading while one platform is still pending and none has data', () => {
    stubQueries({ data: undefined, isPending: false }, { data: undefined, isPending: true })
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.loading'))).toBeTruthy()
  })

  it('shows an error (not "no friends online") when everything failed with no data', () => {
    stubQueries({ data: undefined, isPending: false }, { data: undefined, isPending: false })
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.error'))).toBeTruthy()
    expect(screen.queryByText(msg('dashboard.emptyHeading'))).toBeNull()
  })

  it("shows loading, not 0 / 0 / 0, while a sign-in's empty placeholder roster loads", () => {
    // What a sign-in or account switch leaves: [] stamped 0, with the fetch running.
    const placeholder = { data: [], isPending: false, isFetching: true, dataUpdatedAt: 0 }
    stubQueries(placeholder, placeholder)
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.loading'))).toBeTruthy()
    expect(screen.queryByText(msg('dashboard.statOnlineLabel'))).toBeNull()
  })

  it("does not count a signed-out platform's placeholder as data while the other loads", () => {
    stubQueries(
      { data: [], isPending: false, isFetching: true, dataUpdatedAt: 0 },
      { data: [], isPending: false, isEnabled: false, dataUpdatedAt: 0 }
    )
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.loading'))).toBeTruthy()
    expect(screen.queryByText(msg('dashboard.statOnlineLabel'))).toBeNull()
  })

  it('shows the error when the first roster after a sign-in fails', () => {
    const failed = { data: [], isPending: false, isError: true, dataUpdatedAt: 0 }
    stubQueries(failed, failed)
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.error'))).toBeTruthy()
    expect(screen.queryByText(msg('dashboard.statOnlineLabel'))).toBeNull()
  })

  it('names a platform that failed while the other loaded, with its own Retry', () => {
    const vrcRefetch = vi.fn()
    const cvrRefetch = vi.fn()
    stubQueries(
      { data: undefined, isPending: false, isError: true, refetch: vrcRefetch },
      { data: [], isPending: false, dataUpdatedAt: 5, refetch: cvrRefetch }
    )
    render(<DashboardView />)
    const platform = msg('dashboard.platformVrc')
    expect(screen.getByText(msg('dashboard.sourceState.missing', { platform }))).toBeTruthy()
    // The numbers still show for the platform that loaded.
    expect(screen.getByText(msg('dashboard.statOnlineLabel'))).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', { name: msg('friends.sourceState.retry', { platform }) })
    )
    expect(vrcRefetch).toHaveBeenCalledTimes(1)
    expect(cvrRefetch).not.toHaveBeenCalled()
  })

  it('dims the line for a platform that kept its last roster after a failed refresh', () => {
    stubQueries(
      { data: [makeFriend()], isPending: false, isError: true, dataUpdatedAt: 5 },
      { data: [], isPending: false, dataUpdatedAt: 5 }
    )
    render(<DashboardView />)
    const line = screen.getByText(
      msg('dashboard.sourceState.stale', { platform: msg('dashboard.platformVrc') })
    )
    expect(line.closest('li')?.className).toContain('text-[var(--text-dim)]')
  })

  it('offers a retry in the error state that refetches both platforms', () => {
    const vrcRefetch = vi.fn()
    const cvrRefetch = vi.fn()
    stubQueries(
      { data: undefined, isPending: false, refetch: vrcRefetch },
      { data: undefined, isPending: false, refetch: cvrRefetch }
    )
    render(<DashboardView />)
    fireEvent.click(screen.getByRole('button', { name: msg('dashboard.retry') }))
    expect(vrcRefetch).toHaveBeenCalledTimes(1)
    expect(cvrRefetch).toHaveBeenCalledTimes(1)
  })

  it('scopes the stats to the selected platform filter (VRX-66)', () => {
    const vrcOnline = (id: string): Friend =>
      makeFriend({ platformUserId: id, presence: { state: 'active' } })
    const cvrOnline = {
      ...makeFriend(),
      platform: 'chilloutvr',
      platformUserId: 'cvr_1',
      presence: { state: 'active' },
      status: null,
      statusDescription: null
    } as unknown as Friend
    stubQueries(
      { data: [vrcOnline('v1'), vrcOnline('v2'), vrcOnline('v3')], isPending: false },
      { data: [cvrOnline], isPending: false }
    )
    act(() => {
      useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    })
    render(<DashboardView />)
    // Only the single ChilloutVR friend counts online — the 3 VRChat friends are
    // filtered out (an unscoped dashboard would show 4).
    expect(screen.getByText('1')).toBeTruthy()
    expect(screen.queryByText('4')).toBeNull()
  })

  it('renders stats from partial data when one platform errored', () => {
    stubQueries(
      { data: [makeFriend()], isPending: false },
      { data: undefined, isPending: false } // CVR failed — VRC data still renders
    )
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.statOnlineLabel'))).toBeTruthy()
    // onlineCount and inGameCount both = 1 (the single in-game friend)
    expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(2)
    // Bare numbers are not live regions; a presence change must not announce them.
    for (const value of screen.getAllByText('1')) expect(value.closest('[aria-live]')).toBeNull()
  })

  it('groups a statistic of a thousand or more, as the friends list does', () => {
    const online = Array.from({ length: 1234 }, (_, index) =>
      makeFriend({ platformUserId: `v${index}`, presence: { state: 'active' } })
    )
    stubQueries({ data: online, isPending: false }, { data: [], isPending: false })
    render(<DashboardView />)
    expect(screen.getByText('1,234')).toBeTruthy()
  })

  it('labels the hot-instances section with its heading (landmark, W5)', () => {
    stubQueries({ data: [makeFriend()], isPending: false }, { data: [], isPending: false })
    // Nothing is hot here, so the section shows only while empty sections show.
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, dashboardHideEmpty: false } })
    render(<DashboardView />)
    const heading = screen.getByRole('heading', { name: msg('dashboard.sectionHotInstances') })
    expect(heading.id).toBe('dashboard-hot-heading')
  })

  it('hot-card openness label follows the labelScheme setting (VRX-183)', () => {
    // jsdom renders client-side, so the REAL settings store applies (unlike the
    // SSR-rendered FriendsList tests, which must mock it — see that file).
    const hotGroupPlus = (id: string): Friend =>
      makeFriend({
        platformUserId: id,
        instance: {
          worldId: 'wrld_hot',
          instanceId: 'wrld_hot:1~groupPlus',
          worldName: 'Midnight Rooftop',
          thumbnailUrl: null,
          type: 'group-plus',
          openness: 'invite-plus',
          isGroup: true,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 5
        }
      })
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, labelScheme: 'chilloutvr' }
    })
    try {
      stubQueries(
        { data: [hotGroupPlus('usr_1'), hotGroupPlus('usr_2')], isPending: false },
        { data: [], isPending: false }
      )
      render(<DashboardView />)
      expect(screen.getByText('Friends of Members')).toBeTruthy()
      expect(screen.queryByText('Group+')).toBeNull()
    } finally {
      useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    }
  })

  it('hot card shows the stripped world name, first-4 names + overflow, and the platform pill (VRX-198)', () => {
    // Instance # built via interpolation so a literal hex-like value doesn't trip
    // the design-token raw-color guard.
    const hotWorldName = `SunDown (#${816332})`
    const inWorld = (id: string, name: string): Friend =>
      makeFriend({
        platformUserId: id,
        displayName: name,
        instance: {
          worldId: 'wrld_sun',
          instanceId: 'wrld_sun:1~public',
          worldName: hotWorldName,
          thumbnailUrl: null,
          type: 'public',
          openness: 'public',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 6
        }
      })
    // 6 friends → sorted alphabetically: Amy, GrayCoat, Kettle, Nyx, Vex, Zoe.
    const names = ['Nyx', 'Kettle', 'GrayCoat', 'Vex', 'Zoe', 'Amy']
    stubQueries(
      { data: names.map((n, i) => inWorld(`usr_${i}`, n)), isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    // World name shows WITHOUT the CVR (#instanceNumber) suffix.
    expect(screen.getByText('SunDown')).toBeTruthy()
    expect(screen.queryByText(hotWorldName)).toBeNull()
    // First four names (alphabetical), then "+2".
    expect(screen.getByText('Amy, GrayCoat, Kettle, Nyx')).toBeTruthy()
    expect(screen.getByText(msg('dashboard.friendsOverflow', { count: 2 }))).toBeTruthy()
    // The quiet platform pill carries the full platform name (a11y label).
    expect(screen.getByText(msg('dashboard.platformVrc'))).toBeTruthy()
  })

  it("hot card lists names with the UI language's punctuation", async () => {
    const inWorld = (id: string, name: string): Friend =>
      makeFriend({
        platformUserId: id,
        displayName: name,
        instance: {
          worldId: 'wrld_sun',
          instanceId: 'wrld_sun:1~public',
          worldName: 'SunDown',
          thumbnailUrl: null,
          type: 'public',
          openness: 'public',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 2
        }
      })
    stubQueries(
      { data: [inWorld('usr_a', 'Amy'), inWorld('usr_b', 'Bea')], isPending: false },
      { data: [], isPending: false }
    )
    await i18n.changeLanguage('ja')
    try {
      render(<DashboardView />)
      // Visible names and the screen-reader text both use 、 in Japanese.
      expect(screen.getByText('Amy、Bea')).toBeTruthy()
      expect(
        screen.getByText(msg('dashboard.friendsHereAria', { count: 2, names: 'Amy、Bea' }))
      ).toBeTruthy()
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('hot grid follows the hotInstanceThreshold setting immediately (VRX-78)', () => {
    const solo = makeFriend({
      platformUserId: 'usr_solo',
      instance: {
        worldId: 'wrld_quiet',
        instanceId: 'wrld_quiet:1~public',
        worldName: 'Quiet World',
        thumbnailUrl: null,
        type: 'public',
        openness: 'public',
        isGroup: false,
        groupName: null,
        groupId: null,
        groupImageUrl: null,
        region: 'us',
        userCount: 1
      }
    })
    stubQueries({ data: [solo], isPending: false }, { data: [], isPending: false })

    try {
      useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, dashboardHideEmpty: false } })
      // Default threshold (2): a single friend in a world is NOT hot → empty state.
      render(<DashboardView />)
      expect(screen.getByText(msg('dashboard.emptyHeading'))).toBeTruthy()

      // Mutate the store while MOUNTED — the same render must react live
      // (no unmount/remount; this is the "immediate, no restart" AC itself).
      act(() =>
        useSettingsStore.setState({
          settings: { ...DEFAULT_SETTINGS, dashboardHideEmpty: false, hotInstanceThreshold: 1 }
        })
      )
      expect(screen.getByText('Quiet World')).toBeTruthy()
      expect(screen.queryByText(msg('dashboard.emptyHeading'))).toBeNull()
      // The quick-access stepper reflects the live value.
      const spin = screen.getByRole('spinbutton', { name: msg('dashboard.hotThresholdAria') })
      expect(spin.getAttribute('aria-valuenow')).toBe('1')
    } finally {
      useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    }
  })
})

describe('Dashboard hot cards and keyboard focus', () => {
  const inWorld = (id: string, name: string, n: number): Friend =>
    makeFriend({
      platformUserId: id,
      displayName: name,
      instance: {
        worldId: `wrld_${n}`,
        instanceId: `wrld_${n}:1~public`,
        worldName: `World ${n}`,
        thumbnailUrl: null,
        type: 'public',
        openness: 'public',
        isGroup: false,
        groupName: null,
        groupId: null,
        groupImageUrl: null,
        region: 'us',
        userCount: 6
      }
    })

  it('hands focus to the card in its place when the focused card leaves by itself', () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, hotInstanceThreshold: 1, dashboardHideEmpty: false }
    })
    try {
      const ann = inWorld('a1', 'Ann', 1)
      const bob = inWorld('b1', 'Bob', 2)
      stubQueries({ data: [ann, bob], isPending: false }, { data: [], isPending: false })
      const view = render(<DashboardView />)
      const opens = [...document.querySelectorAll<HTMLElement>('[data-hot-open]')]
      expect(opens).toHaveLength(2)
      opens[0]!.focus()
      const leaving = opens[0]!.textContent ?? ''
      const staying = leaving.includes('World 1') ? bob : ann
      // Its friends moved on: only the other card is left.
      stubQueries({ data: [staying], isPending: false }, { data: [], isPending: false })
      act(() => view.rerender(<DashboardView />))
      const left = [...document.querySelectorAll<HTMLElement>('[data-hot-open]')]
      expect(left).toHaveLength(1)
      expect(document.activeElement).toBe(left[0])
    } finally {
      useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    }
  })
})

// ─── HotInstanceCard Join (VRX-237) ───────────────────────────────────────────

describe('HotInstanceCard Join (VRX-237)', () => {
  const pyramid = (id: string, name: string): Friend =>
    makeFriend({
      platformUserId: id,
      displayName: name,
      instance: {
        worldId: 'wrld_fish',
        instanceId: 'wrld_fish:aaa~public',
        worldName: 'Fish Pyramid',
        thumbnailUrl: null,
        type: 'public',
        openness: 'public',
        isGroup: false,
        groupName: null,
        groupId: null,
        groupImageUrl: null,
        region: 'us',
        userCount: 3
      }
    })

  /** Reads the ONE shared join store so the test sees the parked dialog friend. */
  function PendingProbe(): React.JSX.Element {
    const { pendingConfirm, cancelPending } = useJoinInstance()
    return (
      <div>
        <span data-testid="pending">{pendingConfirm?.displayName ?? 'none'}</span>
        <button type="button" data-testid="cancel" onClick={cancelPending} />
      </div>
    )
  }

  it('card Join fires the confirmation dialog (confirmJoin on) exactly once, for the first alphabetical member', () => {
    stubQueries(
      { data: [pyramid('usr_z', 'Zed'), pyramid('usr_a', 'Amy')], isPending: false },
      { data: [], isPending: false }
    )
    render(
      <>
        <DashboardView />
        <PendingProbe />
      </>
    )

    // The hero instance pill IS the Join button, aria-named for the
    // deterministic join target (members sort alphabetically → Amy).
    const joinPill = screen.getByRole('button', {
      name: msg('friends.joinPillAria', { access: 'Public', name: 'Amy', world: 'Fish Pyramid' })
    })

    fireEvent.click(joinPill)
    // confirmJoin defaults ON (VRX-210): the click parks Amy — no launch
    // (with the gate off the probe would read 'none' and the bridge/blip path
    // would have run instead).
    expect(screen.getByTestId('pending').textContent).toBe('Amy')
    // Parked for the instance, so another member can stand in if Amy leaves.
    expect(renderHook(() => useJoinInstance()).result.current.pendingConfirm).toMatchObject({
      fromHotInstance: true
    })

    // A second click while the dialog is parked is ignored — exactly one join
    // is pending, for the same friend (the modal latch in the shared flow).
    fireEvent.click(joinPill)
    expect(screen.getByTestId('pending').textContent).toBe('Amy')

    act(() => {
      screen.getByTestId('cancel').click()
    })
    expect(screen.getByTestId('pending').textContent).toBe('none')
  })

  it('shows NO card Join when no member is joinable (shared isFriendJoinable gate)', () => {
    // Visible-but-unjoinable members: CVR "Offline Instance" friends COUNT for
    // the hot card (they are not hidden-location — the owner privacy law is
    // Ask Me/DND only) but are never joinable (isFriendJoinable rejects CVR
    // offline instances). An ask-me/dnd fixture would no longer render a card
    // at all under the VRX-237 privacy law.
    const cvrOfflineInstance = (id: string, name: string): Friend =>
      ({
        ...makeFriend({ platformUserId: id, displayName: name }),
        platform: 'chilloutvr',
        status: null,
        statusDescription: null,
        trustRank: null,
        instance: {
          worldId: 'i+offline1',
          instanceId: 'i+offline1',
          worldName: 'Private Basement',
          thumbnailUrl: null,
          type: 'offline',
          openness: 'public',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: null,
          userCount: 2
        }
      }) as unknown as Friend
    stubQueries(
      { data: [], isPending: false },
      {
        data: [cvrOfflineInstance('cvr_a', 'Amy'), cvrOfflineInstance('cvr_b', 'Bo')],
        isPending: false
      }
    )
    render(<DashboardView />)

    // The card renders (they DO share an exact instance and are visible) but
    // the pill stays a plain span — there is no Join button for anyone.
    expect(screen.getByText('Private Basement')).toBeTruthy()
    expect(
      screen.queryByRole('button', {
        name: /Join Amy in Private Basement/
      })
    ).toBeNull()
  })

  it('hero pill: opennessUnknown renders the neutral "Unknown" pill instead of the degraded typed label (VRX-244)', () => {
    const unknownInvite = (id: string, name: string): Friend =>
      makeFriend({
        platformUserId: id,
        displayName: name,
        instance: {
          worldId: 'wrld_unk_invite',
          instanceId: 'wrld_unk_invite:1~invite',
          worldName: 'Locked Room',
          thumbnailUrl: null,
          type: 'invite',
          openness: 'invite',
          opennessUnknown: true,
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 2
        }
      })
    stubQueries(
      { data: [unknownInvite('usr_a', 'Amy'), unknownInvite('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    const pill = screen.getByText('Unknown')
    expect(pill.getAttribute('data-instance-pill')).toBe('')
    expect(pill.style.color).toBe('var(--text-dim)')
  })

  it('hero pill: the same instance WITHOUT opennessUnknown still renders its typed label (regression pin)', () => {
    const known = (id: string, name: string): Friend =>
      makeFriend({
        platformUserId: id,
        displayName: name,
        instance: {
          worldId: 'wrld_unk_invite',
          instanceId: 'wrld_unk_invite:1~invite',
          worldName: 'Locked Room',
          thumbnailUrl: null,
          type: 'invite',
          openness: 'invite',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 2
        }
      })
    stubQueries(
      { data: [known('usr_a', 'Amy'), known('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    const pill = screen.getByText('Invite')
    expect(pill.getAttribute('data-instance-pill')).toBe('')
    expect(pill.style.color).toBe('var(--op-invite-text)')
  })

  it.each([
    [true, 'bar'],
    [false, 'picture']
  ] as const)(
    'with hot compact %s, a Join message gets its own line under the name and pill (%s cards)',
    (hotCompact, layout) => {
      useSettingsStore.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          confirmJoin: false,
          dashboardCompact: { hot: hotCompact, popular: !hotCompact }
        }
      })
      stubQueries(
        { data: [pyramid('usr_a', 'Amy'), pyramid('usr_b', 'Bo')], isPending: false },
        { data: [], isPending: false }
      )
      seedExplorePreview()
      const { container } = render(<DashboardView />)
      const card = container.querySelector<HTMLElement>(`[data-hot-card-layout="${layout}"]`)!
      try {
        // This bridge has no join, so the press fails at once and says so.
        fireEvent.click(
          within(card).getByRole('button', {
            name: msg('friends.joinPillAria', {
              access: 'Public',
              name: 'Amy',
              world: 'Fish Pyramid'
            })
          })
        )
        const status = within(card).getByRole('status')
        expect(status.textContent).toBe(msg('friends.joinFailed'))
        // Kept out of the pill's box, the message can't stretch the pill or
        // squeeze the world name: it is a full-width line beside the name.
        expect(status.closest('[data-join-pill]')).toBeNull()
        expect(status.parentElement?.contains(within(card).getByText('Fish Pyramid'))).toBe(true)
        if (layout === 'bar') expect(status.className).toContain('col-span-full')
      } finally {
        const { result } = renderHook(() => useJoinInstance())
        act(() => result.current.invalidatePending())
      }
    }
  )
})

// ─── HotInstanceSheet (VRX-250) ───────────────────────────────────────────────

describe('HotInstanceSheet (VRX-250)', () => {
  it('clicking the card body opens the sheet; clicking the Join pill joins and does not open', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(
      <>
        <DashboardView />
        <PendingProbe />
      </>
    )

    const card = screen.getByRole('button', {
      name: msg('hotSheet.ariaLabel', { world: 'SunDown' })
    })

    // Card click opens the sheet.
    fireEvent.click(card)
    expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()
    expect(screen.getByText(msg('hotSheet.friendsHereHeading', { count: 2 }))).toBeTruthy()

    // Close the sheet.
    fireEvent.click(screen.getByRole('button', { name: msg('drawer.close') }))
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()

    // The hero Join pill still joins (does not reopen the sheet).
    const joinPill = screen.getByRole('button', {
      name: msg('friends.joinPillAria', { access: 'Public', name: 'Amy', world: 'SunDown' })
    })
    fireEvent.click(joinPill)
    expect(screen.getByTestId('pending').textContent).toBe('Amy')
    // Sheet did NOT open.
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()

    // Clean up the parked join confirm so later tests are not polluted.
    act(() => {
      screen.getByTestId('cancel').click()
    })
    expect(screen.getByTestId('pending').textContent).toBe('none')
  })

  it('sheet shows banner name, ALL member chips, instance id, and policy space', () => {
    // 6 friends proves the sheet never truncates (the card truncates at 4).
    const names = ['Nyx', 'Kettle', 'GrayCoat', 'Vex', 'Zoe', 'Amy']
    stubQueries(
      { data: names.map((n, i) => publicWorld(`usr_${i}`, n)), isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))

    // Banner world name.
    expect(screen.getAllByText('SunDown').length).toBeGreaterThanOrEqual(1)
    // ALL six member chips.
    for (const name of names) {
      expect(screen.getByText(name)).toBeTruthy()
    }
    // Instance id.
    expect(screen.getByText('wrld_sun:1~public')).toBeTruthy()
    // Policy space (public).
    expect(screen.getByText(msg('policySpace.public'))).toBeTruthy()
  })

  it('hot sheet has no solid platform stripe along its top edge (owner, 2026-11-06)', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    expect(screen.queryByTestId('hot-sheet-stripe')).toBeNull()
  })

  it('sheet and scrim are offset from the left edge so they do not cover the sidebar', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const panel = screen.getByRole('dialog', { name: 'SunDown' })
    const scrim = screen.getByTestId('hot-sheet-scrim')

    // Both surfaces carry the shared content-inset offset, not a full-window left-0.
    expect(panel.className).toContain('left-[var(--content-inset-left)]')
    expect(panel.className).not.toContain('left-0')
    expect(scrim.className).toContain('left-[var(--content-inset-left)]')
    expect(scrim.className).not.toContain('left-0')

    // The panel must be genuinely viewport-fixed: a bare `relative` utility on
    // the same element FIGHTS `fixed` in the cascade and won (render-check,
    // 2026-08-12) — the sheet silently became in-flow while every class-name
    // pin still passed. Same defect family as the v0.10.0 `.glass` drawer bug.
    expect(panel.className).toMatch(/\bfixed\b/)
    expect(panel.className).not.toMatch(/\brelative\b/)

    // Right edge is half the containment fix — pin it symmetrically.
    expect(panel.className).toContain('right-[var(--content-inset-right)]')
    expect(panel.className).not.toMatch(/\bright-0\b/)
    expect(scrim.className).toContain('right-[var(--content-inset-right)]')
    expect(scrim.className).not.toMatch(/\bright-0\b/)

    // The scrim needs BOTH vertical anchors or it resolves to zero height and
    // paints nothing (review 2026-08-12: `bottom-0` alone shipped an invisible
    // scrim while every class pin stayed green).
    expect(scrim.className).toContain('inset-y-0')
    expect(scrim.className).not.toMatch(/\bbottom-0\b/)
  })

  it('policy-space pill sits above the friends-here heading in DOM order', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'SunDown' })
    const policy = within(sheet).getByTestId('hot-sheet-policy-space')
    const heading = within(sheet).getByRole('heading', {
      name: msg('hotSheet.friendsHereHeading', { count: 2 })
    })

    expect(policy.textContent).toBe(msg('policySpace.public'))
    // The policy-space pill precedes the friends-here heading in the DOM.
    expect(heading.compareDocumentPosition(policy) & Node.DOCUMENT_POSITION_PRECEDING).toBe(
      Node.DOCUMENT_POSITION_PRECEDING
    )
  })

  it('instance id is demoted to a small mono line at the bottom of the right zone with full value in title', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'SunDown' })
    const idEl = within(sheet).getByTestId('hot-sheet-instance-id')

    expect(idEl.textContent).toBe('wrld_sun:1~public')
    expect(idEl.getAttribute('title')).toBe('wrld_sun:1~public')
    expect(idEl.className).toContain('text-[10.5px]')
    expect(idEl.className).toContain('text-[var(--text-faint)]')
    // The monospace face is the identity-string signifier — pin it too.
    expect(idEl.style.fontFamily).toContain('ui-monospace')
    // It lives in the right-hand meta zone (justified to the end of the row).
    expect(idEl.parentElement?.className).toContain('justify-end')
  })

  it('banner carries the shared InstancePill and PlatformPill; hosted-by line is gone', () => {
    stubQueries(
      { data: [groupWorld('usr_a', 'Amy'), groupWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /Group Hangout hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'Group Hangout' })
    const banner = within(sheet).getByTestId('hot-sheet-banner')

    // The shared InstancePill (tier-colored openness label) sits on the banner —
    // asserted via the component-owned marker, so a locally re-implemented span
    // with the right words cannot pass (review 2026-08-12).
    const instancePill = banner.querySelector('[data-instance-pill]')
    expect(instancePill).toBeTruthy()
    expect(instancePill?.textContent).toBe('Group+')
    // The shared PlatformPill (non-color platform signifier) sits on the banner.
    const platformPill = banner.querySelector('[data-platform-pill]')
    expect(platformPill).toBeTruthy()
    expect(platformPill?.textContent).toBe(msg('dashboard.platformVrc'))
    // The old hosted-by line is fully removed — no "Hosted by" anywhere.
    expect(screen.queryByText(/Hosted by/)).toBeNull()

    // Non-group instance: still has both pills, no hosted-by line.
    cleanup()
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)
    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const publicSheet = screen.getByRole('dialog', { name: 'SunDown' })
    const publicBanner = within(publicSheet).getByTestId('hot-sheet-banner')
    const publicInstancePill = publicBanner.querySelector('[data-instance-pill]')
    expect(publicInstancePill).toBeTruthy()
    expect(publicInstancePill?.textContent).toBe('Public')
    const publicPlatformPill = publicBanner.querySelector('[data-platform-pill]')
    expect(publicPlatformPill).toBeTruthy()
    expect(publicPlatformPill?.textContent).toBe(msg('dashboard.platformVrc'))
    expect(screen.queryByText(/Hosted by/)).toBeNull()
  })

  it('opennessUnknown renders the neutral Unknown policy pill', () => {
    const unknownWorld = (id: string, name: string): Friend =>
      makeFriend({
        platformUserId: id,
        displayName: name,
        instance: {
          worldId: 'wrld_unk',
          instanceId: 'wrld_unk:1~public',
          worldName: 'Mystery World',
          thumbnailUrl: null,
          type: 'public',
          openness: 'public',
          opennessUnknown: true,
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 2
        }
      })
    stubQueries(
      { data: [unknownWorld('usr_a', 'Amy'), unknownWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /Mystery World hot instance details/ }))
    const policy = screen
      .getByTestId('hot-sheet-policy-space')
      .querySelector('[data-policy-space-pill]')
    expect(policy?.textContent).toBe(msg('policySpace.unknown'))
    expect(policy?.getAttribute('data-policy-space')).toBe('unknown')

    // The banner instance-type pill (VRX-244): a degraded CVR privacy value
    // must not paint the guessed "Public" tier as fact — the neutral
    // "Unknown" pill renders instead, same recipe as Private/Offline Instance.
    const sheet = screen.getByRole('dialog', { name: 'Mystery World' })
    const banner = within(sheet).getByTestId('hot-sheet-banner')
    const pill = banner.querySelector('[data-instance-pill]')
    expect(pill?.textContent).toBe('Unknown')
    expect((pill as HTMLElement).style.color).toBe('var(--text-dim)')
  })

  it('banner pill: the same instance WITHOUT opennessUnknown still renders its typed label (regression pin)', () => {
    const knownWorld = (id: string, name: string): Friend =>
      makeFriend({
        platformUserId: id,
        displayName: name,
        instance: {
          worldId: 'wrld_unk',
          instanceId: 'wrld_unk:1~public',
          worldName: 'Mystery World',
          thumbnailUrl: null,
          type: 'public',
          openness: 'public',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 2
        }
      })
    stubQueries(
      { data: [knownWorld('usr_a', 'Amy'), knownWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /Mystery World hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'Mystery World' })
    const banner = within(sheet).getByTestId('hot-sheet-banner')
    const pill = banner.querySelector('[data-instance-pill]')
    expect(pill?.textContent).toBe('Public')
    expect((pill as HTMLElement).style.color).toBe('var(--op-public-text)')
  })

  it('sheet Join routes through the shared flow for the first joinable member', () => {
    stubQueries(
      { data: [publicWorld('usr_z', 'Zed'), publicWorld('usr_a', 'Amy')], isPending: false },
      { data: [], isPending: false }
    )
    render(
      <>
        <DashboardView />
        <PendingProbe />
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'SunDown' })
    const sheetJoin = within(sheet).getByRole('button', {
      name: msg('friends.joinAria', { name: 'Amy', world: 'SunDown' })
    })
    fireEvent.click(sheetJoin)
    expect(screen.getByTestId('pending').textContent).toBe('Amy')
    // Parked for the instance, so another member can stand in if Amy leaves.
    expect(renderHook(() => useJoinInstance()).result.current.pendingConfirm).toMatchObject({
      fromHotInstance: true
    })

    act(() => {
      screen.getByTestId('cancel').click()
    })
    expect(screen.getByTestId('pending').textContent).toBe('none')
  })

  it('sheet Join is absent when no member is joinable', () => {
    const cvrOfflineInstance = (id: string, name: string): Friend =>
      ({
        ...makeFriend({ platformUserId: id, displayName: name }),
        platform: 'chilloutvr',
        status: null,
        statusDescription: null,
        trustRank: null,
        instance: {
          worldId: 'i+offline1',
          instanceId: 'i+offline1',
          worldName: 'Private Basement',
          thumbnailUrl: null,
          type: 'offline',
          openness: 'public',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: null,
          userCount: 2
        }
      }) as unknown as Friend
    stubQueries(
      { data: [], isPending: false },
      {
        data: [cvrOfflineInstance('cvr_a', 'Amy'), cvrOfflineInstance('cvr_b', 'Bo')],
        isPending: false
      }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /Private Basement hot instance details/ }))
    expect(
      screen.queryByRole('button', {
        name: /Join Amy in Private Basement/
      })
    ).toBeNull()
  })

  it('closes via ✕, Esc, and outside pointerdown; focus returns to the opener', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    const card = screen.getByRole('button', { name: /SunDown hot instance details/ })
    fireEvent.click(card)
    expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()

    // ✕ closes.
    fireEvent.click(screen.getByRole('button', { name: msg('drawer.close') }))
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
    expect(document.activeElement).toBe(card)

    // Esc closes.
    fireEvent.click(card)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()

    // Outside pointerdown closes.
    fireEvent.click(card)
    const scrim = screen.getByTestId('hot-sheet-scrim')
    fireEvent.pointerDown(scrim)
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
  })

  it('opening a different card switches the sheet content in place', () => {
    const worldA1 = publicWorld('usr_a1', 'Amy', 'World A')
    const worldA2 = publicWorld('usr_a2', 'Ava', 'World A')
    const worldB1 = publicWorld('usr_b1', 'Bo', 'World B')
    const worldB2 = publicWorld('usr_b2', 'Bex', 'World B')
    // Force different instance ids so the two worlds don't collapse into one hot instance.
    ;(worldB1.instance as NonNullable<typeof worldB1.instance>).instanceId = 'wrld_b:1~public'
    ;(worldB1.instance as NonNullable<typeof worldB1.instance>).worldId = 'wrld_b'
    ;(worldB2.instance as NonNullable<typeof worldB2.instance>).instanceId = 'wrld_b:1~public'
    ;(worldB2.instance as NonNullable<typeof worldB2.instance>).worldId = 'wrld_b'
    stubQueries(
      { data: [worldA1, worldA2, worldB1, worldB2], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /World A hot instance details/ }))
    expect(screen.getByRole('dialog', { name: 'World A' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /World B hot instance details/ }))
    expect(screen.queryByRole('dialog', { name: 'World A' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'World B' })).toBeTruthy()
  })

  it('shows a placeholder when no thumbnail is known; no broken image renders', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'SunDown' })
    // No <img> in the banner (thumbnailUrl is null).
    expect(sheet.querySelector('img')).toBeNull()
    // The world name still renders.
    expect(screen.getAllByText('SunDown').length).toBeGreaterThanOrEqual(1)
  })
})

describe('HotInstanceCard keyboard (VRX-250 review)', () => {
  it('keeps Explore and Hot Instance sheets mutually exclusive for keyboard activation', async () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    seedExplorePreview()
    render(<DashboardView />)

    const hotCard = screen.getByRole('button', { name: /SunDown hot instance details/ })
    const exploreCard = screen.getByRole('button', {
      name: /^Preview world on VRChat\. View rooms$/i
    })

    hotCard.focus()
    fireEvent.click(hotCard, { detail: 0 })
    expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: msg('drawer.close') }))

    exploreCard.focus()
    // A native button dispatches its activation click with detail 0 for Enter/Space.
    fireEvent.click(exploreCard, { detail: 0 })
    await waitFor(() =>
      expect(
        screen.getByRole('dialog', { name: /Visible public rooms for Preview world/ })
      ).toBeTruthy()
    )
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
    // The asynchronous room response commits the dialog before its passive
    // focus effect. Wait for focus itself, not only the dialog's presence.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    exploreCard.focus()
    fireEvent.click(exploreCard, { detail: 0 })
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    )

    hotCard.focus()
    fireEvent.click(hotCard, { detail: 0 })
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy())
    expect(
      screen.queryByRole('dialog', { name: /Visible public rooms for Preview world/ })
    ).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: msg('drawer.close') }))

    fireEvent.click(screen.getByRole('button', { name: msg('drawer.close') }))
    expect(document.activeElement).toBe(hotCard)

    exploreCard.focus()
    fireEvent.click(exploreCard, { detail: 0 })
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(document.activeElement).toBe(exploreCard)
  })

  it.each([
    [true, 'bar'],
    [false, 'picture']
  ] as const)(
    'with hot compact %s, %s cards open from a real button beside Join that names the platform, access and friends',
    (hotCompact, layout) => {
      useSettingsStore.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          dashboardCompact: { hot: hotCompact, popular: !hotCompact }
        }
      })
      stubQueries(
        { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
        { data: [], isPending: false }
      )
      seedExplorePreview()
      const { container } = render(<DashboardView />)
      const card = container.querySelector<HTMLElement>(`[data-hot-card-layout="${layout}"]`)!
      const friendsHere = msg('dashboard.friendsHereAria', {
        count: 2,
        names: ['Amy', 'Bo'].join(msg('listSeparator'))
      })
      const access = msg(instancePillFor({ type: 'public' }, DEFAULT_SETTINGS.labelScheme).labelKey)
      const opener = within(card).getByRole('button', {
        name: msg('hotSheet.ariaLabel', { world: 'SunDown' }),
        description: [msg('dashboard.platformVrc'), access, friendsHere].join(msg('listSeparator'))
      })
      const joinPill = within(card).getByRole('button', {
        name: msg('friends.joinPillAria', { access: 'Public', name: 'Amy', world: 'SunDown' })
      })
      // A native button, so Enter and Space click it; no control sits inside
      // another, because the card itself is not a button.
      expect(opener.tagName).toBe('BUTTON')
      expect(opener.contains(joinPill)).toBe(false)
      expect(card.getAttribute('role')).toBeNull()
      expect(card.hasAttribute('tabindex')).toBe(false)
      // Who's here reads as text, not as a label on a plain box.
      expect(within(card).getByText(friendsHere)).toBeTruthy()

      // A native button dispatches its activation click with detail 0.
      fireEvent.click(opener, { detail: 0 })
      expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: msg('drawer.close') }))
      expect(document.activeElement).toBe(opener)
    }
  )

  it('Enter and Space on the Join pill do NOT open the sheet; the pill still joins', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(
      <>
        <DashboardView />
        <PendingProbe />
      </>
    )

    const joinPill = screen.getByRole('button', {
      name: msg('friends.joinPillAria', { access: 'Public', name: 'Amy', world: 'SunDown' })
    })
    joinPill.focus()

    // Keyboard event bubbling from the pill to the card must be ignored.
    fireEvent.keyDown(joinPill, { key: 'Enter' })
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()

    fireEvent.keyDown(joinPill, { key: ' ' })
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()

    // The pill's own join path is still intact.
    fireEvent.click(joinPill)
    expect(screen.getByTestId('pending').textContent).toBe('Amy')

    act(() => {
      screen.getByTestId('cancel').click()
    })
    expect(screen.getByTestId('pending').textContent).toBe('none')
  })
})

describe('HotInstanceSheet live truth + presentation (VRX-250 review)', () => {
  it('re-derives the live instance so roster mutations update the sheet while open', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    const view = render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    expect(screen.getByText(msg('hotSheet.friendsHereHeading', { count: 2 }))).toBeTruthy()
    expect(screen.queryByText('Cara')).toBeNull()

    // Add a third friend and rerender — the sheet must reflect the live roster.
    stubQueries(
      {
        data: [
          publicWorld('usr_a', 'Amy'),
          publicWorld('usr_b', 'Bo'),
          publicWorld('usr_c', 'Cara')
        ],
        isPending: false
      },
      { data: [], isPending: false }
    )
    view.rerender(<DashboardView />)
    expect(screen.getByText(msg('hotSheet.friendsHereHeading', { count: 3 }))).toBeTruthy()
    expect(screen.getByText('Cara')).toBeTruthy()
  })

  it('self-closes when the instance drops below the threshold', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()

    act(() => {
      useSettingsStore.setState({
        settings: { ...DEFAULT_SETTINGS, hotInstanceThreshold: 3 }
      })
    })
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
  })

  it('self-closes on account-switch roster wipe', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    const view = render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()

    // Simulate a roster wipe (e.g. identity boundary clearing the mounted data).
    stubQueries({ data: [], isPending: false }, { data: [], isPending: false })
    view.rerender(<DashboardView />)
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
  })

  it('renders a CSP-safe data-URL banner image through the avatar pipeline', () => {
    stubQueries(
      {
        data: [
          publicWorld('usr_a', 'Amy', 'SunDown', 'https://cdn.example/world.png'),
          publicWorld('usr_b', 'Bo', 'SunDown', 'https://cdn.example/world.png')
        ],
        isPending: false
      },
      { data: [], isPending: false }
    )
    avatarData.current = 'data:image/png;base64,banner'
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const img = screen.getByRole('dialog', { name: 'SunDown' }).querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src')).toMatch(/^data:/)
  })

  it('shows the gradient placeholder when the pipeline returns null', () => {
    stubQueries(
      {
        data: [
          publicWorld('usr_a', 'Amy', 'SunDown', 'https://cdn.example/world.png'),
          publicWorld('usr_b', 'Bo', 'SunDown', 'https://cdn.example/world.png')
        ],
        isPending: false
      },
      { data: [], isPending: false }
    )
    avatarData.current = null
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    expect(screen.getByRole('dialog', { name: 'SunDown' }).querySelector('img')).toBeNull()
  })

  it('renders 24px Avatar chips in the member list', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'SunDown' })
    expect(sheet.querySelector('.h-\\[24px\\]')).not.toBeNull()
  })

  it('renders the join-failure message on its own line, not over the Join button', () => {
    try {
      useSettingsStore.setState({
        settings: { ...DEFAULT_SETTINGS, confirmJoin: false }
      })
      stubQueries(
        { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
        { data: [], isPending: false }
      )
      render(<DashboardView />)

      fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
      const sheet = screen.getByRole('dialog', { name: 'SunDown' })
      const joinBtn = within(sheet).getByRole('button', {
        name: msg('friends.joinAria', { name: 'Amy', world: 'SunDown' })
      })

      // With no window.vrx and confirmation disabled, the join attempt fails
      // immediately and shows the attributed blip.
      fireEvent.click(joinBtn)
      const blip = within(sheet).getByRole('status')
      expect(blip.textContent).not.toBe('')
      const className = blip.className
      expect(className).not.toContain('absolute')
      expect(className).not.toContain('truncate')
      expect(className).not.toContain('-bottom-')
    } finally {
      useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    }
  })

  it('shows what a Join through another member said, on the card and in the sheet', async () => {
    try {
      useSettingsStore.setState({
        settings: { ...DEFAULT_SETTINGS, confirmJoin: false }
      })
      stubQueries(
        { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
        { data: [], isPending: false }
      )
      render(<DashboardView />)
      const store = renderHook(() => useJoinInstance())

      // A Join through Bo, not the card's first member Amy (the dialog's stand-in
      // can be anyone still there). With no bridge it fails at once.
      await act(async () => {
        await store.result.current.join(publicWorld('usr_b', 'Bo'), { fromHotInstance: true })
      })

      const card = screen
        .getByRole('button', { name: /SunDown hot instance details/ })
        .closest('[data-hot-sheet-opener]') as HTMLElement
      expect(within(card).getByRole('status').textContent).not.toBe('')
      fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
      const sheet = screen.getByRole('dialog', { name: 'SunDown' })
      expect(within(sheet).getByRole('status').textContent).not.toBe('')
    } finally {
      useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
    }
  })

  it('Esc and outside pointerdown do NOT close the sheet while a join confirm is parked', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(
      <>
        <DashboardView />
        <PendingProbe />
      </>
    )

    fireEvent.click(screen.getByRole('button', { name: /SunDown hot instance details/ }))
    const sheet = screen.getByRole('dialog', { name: 'SunDown' })

    fireEvent.click(
      within(sheet).getByRole('button', {
        name: msg('friends.joinAria', { name: 'Amy', world: 'SunDown' })
      })
    )
    expect(screen.getByTestId('pending').textContent).toBe('Amy')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).not.toBeNull()

    fireEvent.pointerDown(screen.getByTestId('hot-sheet-scrim'))
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).not.toBeNull()

    act(() => {
      screen.getByTestId('cancel').click()
    })
    expect(screen.getByTestId('pending').textContent).toBe('none')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
  })

  it('pins the current raw CVR world name (incl. (#instanceNumber)) in the sheet', () => {
    // Build the suffix dynamically so the literal instance-tag pattern does not
    // trip the design-token raw-color guard (the suffix is identity, not color).
    const suffix = `${String.fromCharCode(35)}12345`
    const rawName = `Sunny Beach (${suffix})`
    const cvrWorld = (id: string, name: string): Friend =>
      ({
        ...makeFriend({ platformUserId: id, displayName: name }),
        platform: 'chilloutvr',
        status: null,
        statusDescription: null,
        trustRank: null,
        instance: {
          worldId: 'world_123',
          instanceId: 'world_123:1~public',
          worldName: rawName,
          thumbnailUrl: null,
          type: 'public',
          openness: 'public',
          isGroup: false,
          groupName: null,
          groupId: null,
          groupImageUrl: null,
          region: 'us',
          userCount: 2
        }
      }) as unknown as Friend

    stubQueries(
      { data: [], isPending: false },
      { data: [cvrWorld('cvr_a', 'Amy'), cvrWorld('cvr_b', 'Bo')], isPending: false }
    )
    render(<DashboardView />)

    // The card aria-label uses the stripped name; the sheet keeps the raw name.
    fireEvent.click(screen.getByRole('button', { name: /Sunny Beach hot instance details/ }))
    expect(screen.getByRole('dialog', { name: rawName })).toBeTruthy()
    expect(within(screen.getByRole('dialog', { name: rawName })).getByText(rawName)).toBeTruthy()
  })
})

describe('Dashboard feature visibility', () => {
  it.each([true, false])(
    'removes all Hot Instances UI independently of Popular now=%s',
    (popular) => {
      stubQueries(
        { data: [publicWorld('a', 'A'), publicWorld('b', 'B')], isPending: false },
        { data: [], isPending: false }
      )
      useSettingsStore.setState({
        settings: { ...DEFAULT_SETTINGS, hotInstancesEnabled: false, dashboardPopularNow: popular }
      })
      render(<DashboardView />)
      expect(screen.getByText(msg('dashboard.statOnlineLabel'))).toBeTruthy()
      expect(screen.getByText(msg('dashboard.statInGameLabel'))).toBeTruthy()
      expect(screen.queryByText(msg('dashboard.statHotLabel'))).toBeNull()
      expect(
        screen.queryByRole('region', { name: msg('dashboard.sectionHotInstances') })
      ).toBeNull()
      expect(screen.queryByRole('spinbutton')).toBeNull()
      expect(screen.queryByText('SunDown')).toBeNull()
    }
  )
  it('removes the Popular now preview while keeping Hot Instances', () => {
    stubQueries(
      { data: [publicWorld('a', 'A'), publicWorld('b', 'B')], isPending: false },
      { data: [], isPending: false }
    )
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, dashboardPopularNow: false } })
    render(<DashboardView />)
    expect(screen.getByText(msg('dashboard.statHotLabel'))).toBeTruthy()
    expect(screen.getByRole('spinbutton')).toBeTruthy()
    expect(screen.queryByText('Popular now')).toBeNull()
  })
})

describe('Dashboard hide empty sections', () => {
  const solo = (): Friend =>
    makeFriend({
      platformUserId: 'usr_solo',
      instance: {
        worldId: 'wrld_quiet',
        instanceId: 'wrld_quiet:1~public',
        worldName: 'Quiet World',
        thumbnailUrl: null,
        type: 'public',
        openness: 'public',
        isGroup: false,
        groupName: null,
        groupId: null,
        groupImageUrl: null,
        region: 'us',
        userCount: 1
      }
    })

  it('drops an empty Hot Instances section but keeps its statistic, and brings it back live', () => {
    stubQueries({ data: [solo()], isPending: false }, { data: [], isPending: false })
    render(<DashboardView />)
    expect(screen.queryByRole('region', { name: msg('dashboard.sectionHotInstances') })).toBeNull()
    expect(screen.queryByText(msg('dashboard.emptyHeading'))).toBeNull()
    expect(screen.getByText(msg('dashboard.statHotLabel'))).toBeTruthy()

    act(() =>
      useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, hotInstanceThreshold: 1 } })
    )
    expect(screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })).toBeTruthy()
    expect(screen.getByText('Quiet World')).toBeTruthy()
  })

  it('keeps Hot Instances compact when Popular now is hidden', () => {
    stubQueries(
      { data: [publicWorld('a', 'A'), publicWorld('b', 'B')], isPending: false },
      { data: [], isPending: false }
    )
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        dashboardPopularNow: false,
        dashboardCompact: { hot: true, popular: true }
      }
    })
    const { container } = render(<DashboardView />)
    expect(container.querySelector('[data-hot-card-layout="bar"]')).not.toBeNull()
    expect(container.querySelector('[data-hot-card-layout="picture"]')).toBeNull()
  })
})

describe('Dashboard glance row', () => {
  it('sits under the numbers, before both ordered sections, with the filtered platforms', () => {
    stubQueries(
      { data: [publicWorld('a', 'A'), publicWorld('b', 'B')], isPending: false },
      { data: [], isPending: false }
    )
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } })
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    render(<DashboardView />)
    const glances = screen.getAllByTestId('dashboard-glance')
    expect(glances.map((glance) => glance.dataset.section)).toEqual(['wearing-now', 'invites'])
    expect(glances.map((glance) => glance.dataset.span)).toEqual(['6', '6'])
    const glance = glances[0]!
    expect(glanceData.platforms).toEqual(['vrchat'])
    const hot = screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })
    expect(glance.compareDocumentPosition(hot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const stat = screen.getByText(msg('dashboard.statOnlineLabel'))
    expect(stat.compareDocumentPosition(glance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    useFriendsStore.setState({ platformFilter: 'all' })
  })
})

describe('Dashboard section positions (owner, 2026-10-27)', () => {
  it('follows the saved list and splits glance sections that are not neighbours', () => {
    stubQueries(
      { data: crowd('vrchat', 'Lake', 2), isPending: false },
      { data: [], isPending: false }
    )
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        dashboardLayout: layoutFromUnknownSections(['popular', 'wearing-now', 'hot', 'invites'])
      }
    })
    seedExplorePreview()
    const { container } = render(<DashboardView />)
    const glances = screen.getAllByTestId('dashboard-glance')
    expect(glances.map((glance) => glance.dataset.section)).toEqual(['wearing-now', 'invites'])
    const popular = screen.getByRole('heading', { level: 2, name: msg('explore.popularNow') })
    const hot = screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') })
    const [worn, invites] = glances as [HTMLElement, HTMLElement]
    const order = [popular, worn, hot, invites]
    order.slice(1).forEach((block, i) => {
      expect(
        order[i]!.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })
    // Order does not choose the cards. Hot Instances stays on picture cards.
    expect(container.querySelector('[data-hot-card-layout="picture"]')).not.toBeNull()
    expect(container.querySelector('[data-explore-card-layout="bar"]')).not.toBeNull()
  })

  // Wearing now and Latest invites: DashboardGlance.test.tsx.
  it('shows the big section headings in the dim gray of other labels (owner, 2026-11-04)', () => {
    stubQueries(
      { data: crowd('vrchat', 'Lake', 2), isPending: false },
      { data: [], isPending: false }
    )
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        dashboardLayout: layoutFromUnknownSections(['popular', 'wearing-now', 'hot', 'invites'])
      }
    })
    seedExplorePreview()
    render(<DashboardView />)
    for (const name of [msg('explore.popularNow'), msg('dashboard.sectionHotInstances')]) {
      const heading = screen.getByRole('heading', { level: 2, name })
      expect(heading.className).toContain('text-[var(--text-dim)]')
      expect(heading.className).not.toContain('text-[var(--text-faint)]')
    }
  })

  it('groups glance sections that sit next to each other at the bottom', () => {
    stubQueries({ data: [], isPending: false }, { data: [], isPending: false })
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        dashboardLayout: layoutFromUnknownSections(['hot', 'popular', 'invites', 'wearing-now'])
      }
    })
    render(<DashboardView />)
    const glances = screen.getAllByTestId('dashboard-glance')
    expect(glances.map((glance) => glance.dataset.section)).toEqual(['invites', 'wearing-now'])
    expect(glances.map((glance) => glance.dataset.span)).toEqual(['6', '6'])
  })
})

describe('Dashboard secondary controls (VRX-285)', () => {
  it.each(['ready', 'loading', 'error', 'features-off'] as const)(
    'keeps Settings below the content and opens its Dashboard category in %s state',
    (state) => {
      const data = state === 'loading' || state === 'error' ? undefined : []
      stubQueries(
        { data, isPending: state === 'loading' },
        { data, isPending: state === 'loading' }
      )
      if (state === 'features-off') {
        useSettingsStore.setState({
          settings: { ...DEFAULT_SETTINGS, dashboardPopularNow: false, hotInstancesEnabled: false }
        })
      }
      useUiStore.setState({ activeTab: 'dashboard', settingsCategory: 'appearance' })
      const { container } = render(<DashboardView />)
      const shortcut = screen.getByRole('button', { name: msg('settings.dashboard.shortcut') })
      const panel = container.querySelector('[data-page-panel]')
      expect(panel?.className).toContain('p-[var(--space-4)]')
      expect(panel?.contains(shortcut)).toBe(true)
      fireEvent.click(shortcut)
      expect(useUiStore.getState()).toMatchObject({
        activeTab: 'settings',
        settingsCategory: 'dashboard'
      })
    }
  )

  it('reveals Hot Instances help only on request without changing the threshold or cards', () => {
    stubQueries(
      { data: [publicWorld('one', 'One'), publicWorld('two', 'Two')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)
    const help = screen.getByRole('button', { name: msg('dashboard.hotHelp.label') })
    const panel = document.getElementById(help.getAttribute('aria-controls') ?? '')
    expect(panel).not.toBeNull()
    expect(panel?.hidden).toBe(true)
    expect(help.getAttribute('aria-expanded')).toBe('false')
    expect(help.textContent).toBe('?')
    expect(screen.getAllByRole('button', { name: /hot instance details/ })).toHaveLength(1)
    fireEvent.click(help)
    expect(panel?.hidden).toBe(false)
    expect(panel?.textContent).toContain(msg('dashboard.hotHelp.description'))
    expect(panel?.textContent).toContain(msg('dashboard.hotHelp.threshold', { min: 1, max: 10 }))
    expect(help.getAttribute('aria-expanded')).toBe('true')
    expect(useSettingsStore.getState().settings.hotInstanceThreshold).toBe(
      DEFAULT_SETTINGS.hotInstanceThreshold
    )
    expect(screen.getAllByRole('button', { name: /hot instance details/ })).toHaveLength(1)
    fireEvent.click(help)
    expect(panel?.hidden).toBe(true)
  })

  it('removes category help along with Hot Instances when the feature is off', () => {
    stubQueries({ data: [], isPending: false }, { data: [], isPending: false })
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, hotInstancesEnabled: false } })
    render(<DashboardView />)
    expect(screen.queryByRole('button', { name: msg('dashboard.hotHelp.label') })).toBeNull()
  })
})

/** `count` friends in one public instance of `world` on `platform`. */
function crowd(platform: 'vrchat' | 'chilloutvr', world: string, count: number): Friend[] {
  return Array.from({ length: count }, (_, i) => {
    const friend = makeFriend({
      platformUserId: `${platform}-${world}-${i}`,
      displayName: `${world} ${i}`,
      instance: {
        worldId: `wrld_${world}`,
        instanceId: `wrld_${world}:1~public`,
        worldName: world,
        thumbnailUrl: null,
        type: 'public',
        openness: 'public',
        isGroup: false,
        groupName: null,
        groupId: null,
        groupImageUrl: null,
        region: 'us',
        userCount: count
      }
    })
    return platform === 'vrchat'
      ? friend
      : ({
          ...friend,
          platform: 'chilloutvr',
          status: null,
          statusDescription: null,
          trustRank: null
        } as unknown as Friend)
  })
}

const hotCardNames = (): string[] =>
  screen
    .getAllByRole('button', { name: /hot instance details/ })
    .map((card) => card.getAttribute('aria-label') ?? '')

describe('Dashboard two-card sections and order (owner, 2026-10-18)', () => {
  it('shows the top instance per platform, even when one platform holds the top two', () => {
    stubQueries(
      { data: crowd('vrchat', 'Lake', 2), isPending: false },
      {
        data: [...crowd('chilloutvr', 'Big', 5), ...crowd('chilloutvr', 'Mid', 4)],
        isPending: false
      }
    )
    render(<DashboardView />)
    expect(hotCardNames()).toEqual([
      msg('hotSheet.ariaLabel', { world: 'Big' }),
      msg('hotSheet.ariaLabel', { world: 'Lake' })
    ])
    const seeAll = screen.getByRole('button', { name: msg('dashboard.seeAllAria', { count: 3 }) })
    fireEvent.click(seeAll)
    expect(useUiStore.getState().activeTab).toBe('hot')
  })

  it('says "See 1" for one hot instance, inside its spoken name', () => {
    stubQueries(
      { data: crowd('vrchat', 'Lake', 2), isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)
    const seeOne = screen.getByRole('button', { name: msg('dashboard.seeAllAria', { count: 1 }) })
    expect(seeOne.querySelector('.hot-header-see-all-full')?.textContent).toBe('See 1')
    expect(seeOne.getAttribute('aria-label')).toContain('See 1')
  })

  it('drops See all when the Hot Instances page is turned off, keeping the section', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, showHotInstancesPage: false } })
    stubQueries(
      { data: crowd('vrchat', 'Lake', 2), isPending: false },
      { data: crowd('chilloutvr', 'Big', 5), isPending: false }
    )
    render(<DashboardView />)
    expect(hotCardNames()).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /dashboard\.seeAll|See all/ })).toBeNull()
  })

  it('shows the top two of one platform when the other has none', () => {
    stubQueries(
      { data: [], isPending: false },
      {
        data: [
          ...crowd('chilloutvr', 'Big', 5),
          ...crowd('chilloutvr', 'Mid', 4),
          ...crowd('chilloutvr', 'Low', 3)
        ],
        isPending: false
      }
    )
    render(<DashboardView />)
    expect(hotCardNames()).toEqual([
      msg('hotSheet.ariaLabel', { world: 'Big' }),
      msg('hotSheet.ariaLabel', { world: 'Mid' })
    ])
    expect(screen.getByText(msg('dashboard.statHotLabel'))).toBeTruthy()
  })

  it('uses picture cards and short cards from Compact, not from section order', () => {
    stubQueries(
      { data: crowd('vrchat', 'Lake', 2), isPending: false },
      { data: [], isPending: false }
    )
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        dashboardLayout: layoutFromUnknownSections(['popular', 'hot']),
        dashboardCompact: { hot: false, popular: false }
      }
    })
    seedExplorePreview()
    const { unmount } = render(<DashboardView />)
    const headings = (): string[] =>
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent ?? '')
    const hotName = msg('dashboard.sectionHotInstances')
    const popularName = msg('explore.popularNow')
    expect(headings().indexOf(popularName)).toBeLessThan(headings().indexOf(hotName))
    expect(
      screen
        .getByRole('region', { name: hotName })
        .querySelector('[data-hot-card-layout="picture"]')
    ).not.toBeNull()
    expect(document.querySelector('[data-explore-card-layout="bar"]')).toBeNull()
    unmount()

    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        dashboardLayout: layoutFromUnknownSections(['hot', 'popular']),
        dashboardCompact: { hot: true, popular: true }
      }
    })
    render(<DashboardView />)
    expect(headings().indexOf(hotName)).toBeLessThan(headings().indexOf(popularName))
    expect(
      screen.getByRole('region', { name: hotName }).querySelector('[data-hot-card-layout="bar"]')
    ).not.toBeNull()
    expect(document.querySelector('[data-explore-card-layout="bar"]')).not.toBeNull()
  })
})

describe('Dashboard quick reorder (owner, 2026-11-15)', () => {
  afterEach(() => {
    useUiStore.setState({ reorderMode: false })
    glanceData.value = SOME_GLANCE
    signedOut.value = false
  })

  function renderReady(): HTMLElement {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy')], isPending: false },
      { data: [], isPending: false }
    )
    const { container } = render(<DashboardView />)
    return container
  }

  it('offers Reorder on a right-click and swaps the sections for the reorder list', () => {
    const container = renderReady()
    const sections = container.querySelector<HTMLElement>('[data-dashboard-sections]')
    const hidden = (): boolean => sections?.closest('[hidden]') != null
    expect(sections).not.toBeNull()
    expect(hidden()).toBe(false)
    expect(container.querySelector('[data-dashboard-reorder]')).toBeNull()

    fireEvent.contextMenu(screen.getByText(msg('dashboard.statOnlineLabel')), {
      clientX: 40,
      clientY: 40
    })
    fireEvent.click(screen.getByRole('menuitem', { name: msg('reorder.start') }))
    expect(useUiStore.getState().reorderMode).toBe(true)
    // The sections stay mounted, only hidden, so nothing loads again afterwards.
    expect(container.querySelector<HTMLElement>('[data-dashboard-sections]')).toBe(sections)
    expect(hidden()).toBe(true)
    expect(container.querySelector('[data-dashboard-reorder]')).not.toBeNull()
    // The number row is a block in the reorder grid.
    expect(screen.getByRole('button', { name: msg('reorder.stats') })).toBeTruthy()

    act(() => useUiStore.getState().setReorderMode(false))
    expect(hidden()).toBe(false)
    expect(container.querySelector('[data-dashboard-reorder]')).toBeNull()
  })

  it.each([
    { when: 'signed out', out: true, query: { data: undefined, isPending: true } },
    { when: 'still loading', out: false, query: { data: undefined, isPending: true } },
    {
      when: 'without a friends list',
      out: false,
      query: { data: undefined, isPending: false, isError: true }
    }
  ])('can be reordered while $when', ({ out, query }) => {
    signedOut.value = out
    stubQueries(query, query)
    const { container } = render(<DashboardView />)
    const [shown] = container.querySelectorAll('[data-page-panel] > div')
    expect(shown?.textContent).not.toBe('')
    act(() => useUiStore.getState().setReorderMode(true))
    expect(container.querySelector('[data-dashboard-reorder]')).not.toBeNull()
    expect(shown?.closest('[hidden]')).toBe(shown)
  })

  it('sets a block to half width from its own menu and leaves the other settings', () => {
    renderReady()
    fireEvent.contextMenu(screen.getByText(msg('dashboard.statOnlineLabel')), {
      clientX: 40,
      clientY: 40
    })
    fireEvent.click(screen.getByRole('menuitemradio', { name: msg('reorder.width.3') }))
    const stats = useSettingsStore
      .getState()
      .settings.dashboardLayout.find((cell) => cell.section === 'stats')
    expect(stats?.span).toBe(3)
    expect(stats?.alone).toBe('fill')
    expect(useSettingsStore.getState().settings.dashboardHideEmpty).toBe(true)
    expect(useSettingsStore.getState().settings.dashboardSections).toEqual([
      'quick-launch',
      'wearing-now',
      'invites',
      'hot',
      'popular'
    ])
  })

  it.each([
    ['Enter', 'Enter'],
    ['Space', ' ']
  ] as const)('arrows onto Compact and toggles it with %s', (_label, key) => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, dashboardHideEmpty: false }
    })
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)
    fireEvent.contextMenu(
      screen.getByRole('region', { name: msg('dashboard.sectionHotInstances') }),
      { clientX: 80, clientY: 80 }
    )
    const menu = screen.getByRole('menu')
    const compact = within(menu).getByRole('menuitemcheckbox', {
      name: msg('settings.dashboard.sections.compact')
    })
    for (let step = 0; step < 12 && document.activeElement !== compact; step++) {
      fireEvent.keyDown(menu, { key: 'ArrowDown' })
    }
    expect(document.activeElement).toBe(compact)
    fireEvent.keyDown(menu, { key })
    expect(useSettingsStore.getState().settings.dashboardCompact.hot).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('moves a block past the ones that are not on screen', () => {
    // Wearing now and Latest invites have nothing to show, so they sit between
    // Quick launch and Hot Instances only in the saved order.
    glanceData.value = { wearing: null, invites: null }
    const order = (): string[] =>
      useSettingsStore.getState().settings.dashboardLayout.map((cell) => cell.section)
    const openMenu = (container: HTMLElement, section: string): void => {
      const block = container.querySelector(`[data-dashboard-sections] [data-section="${section}"]`)
      fireEvent.contextMenu(block as Element, { clientX: 80, clientY: 80 })
    }
    const item = (key: string): HTMLElement => screen.getByRole('menuitem', { name: msg(key) })
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, dashboardPopularNow: false } })
    stubQueries(
      {
        data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bea')],
        isPending: false
      },
      { data: [], isPending: false }
    )
    const { container } = render(<DashboardView />)
    expect(order()).toEqual(['stats', 'quick-launch', 'wearing-now', 'invites', 'hot', 'popular'])

    // Popular now is off, so Hot Instances is the last one on screen.
    openMenu(container, 'hot')
    expect(item('reorder.moveDown').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(item('reorder.moveUp'))
    expect(order()).toEqual(['stats', 'hot', 'quick-launch', 'wearing-now', 'invites', 'popular'])
  })

  it('opens the block menu from an icon inside the block', () => {
    const icon = renderReady().querySelector('[data-section="quick-launch"] svg')
    expect(icon).toBeInstanceOf(SVGElement)
    fireEvent.contextMenu(icon as SVGElement, { clientX: 80, clientY: 80 })
    expect(screen.getByRole('menu').getAttribute('data-section-menu')).toBe('quick-launch')
  })

  it('offers no menu while Quick reorder is off', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, quickReorder: false } })
    renderReady()
    fireEvent.contextMenu(screen.getByText(msg('dashboard.statOnlineLabel')))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes an open hot instance sheet when reorder mode starts', () => {
    stubQueries(
      { data: [publicWorld('usr_a', 'Amy'), publicWorld('usr_b', 'Bo')], isPending: false },
      { data: [], isPending: false }
    )
    render(<DashboardView />)
    fireEvent.click(
      screen.getByRole('button', { name: msg('hotSheet.ariaLabel', { world: 'SunDown' }) })
    )
    expect(screen.getByRole('dialog', { name: 'SunDown' })).toBeTruthy()
    act(() => useUiStore.getState().setReorderMode(true))
    expect(screen.queryByRole('dialog', { name: 'SunDown' })).toBeNull()
  })

  it('puts Compact in the reorder header, left of the width label', () => {
    renderReady()
    act(() => useUiStore.getState().setReorderMode(true))
    for (const section of ['hot', 'popular'] as const) {
      const card = document.querySelector(`[data-reorder-section="${section}"]`)
      expect(card).toBeInstanceOf(HTMLElement)
      const header = card?.querySelector('[data-reorder-header]')
      expect(header).toBeInstanceOf(HTMLElement)
      const compact = header?.querySelector(`[data-compact-toggle="${section}"]`)
      const width = header?.querySelector('[data-reorder-width]')
      expect(compact).toBeInstanceOf(HTMLElement)
      expect(width).toBeInstanceOf(HTMLElement)
      expect(
        compact!.compareDocumentPosition(width!) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(card?.querySelector('[data-compact-toggle]')?.closest('[data-reorder-header]')).toBe(
        header
      )
    }
    expect(
      document.querySelector('[data-reorder-section="wearing-now"] [data-compact-toggle]')
    ).toBeNull()
  })

  it('keeps a switched-off section name in the reorder header', () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, dashboardHideEmpty: false, hotInstancesEnabled: false }
    })
    renderReady()
    act(() => useUiStore.getState().setReorderMode(true))
    const card = document.querySelector('[data-reorder-section="hot"]')
    expect(card).toBeInstanceOf(HTMLElement)
    expect(card?.querySelector('[data-reorder-header] [data-reorder-title]')?.textContent).toBe(
      msg('settings.dashboard.hot.label')
    )
    expect(card?.querySelector('[data-reorder-off]')?.textContent).toBe(msg('reorder.sectionOff'))
    expect(card?.querySelector('[data-reorder-header] [data-reorder-off]')).toBeNull()
  })

  it('toggles Compact in reorder mode and keeps the section order', () => {
    renderReady()
    act(() => useUiStore.getState().setReorderMode(true))
    const order = useSettingsStore.getState().settings.dashboardLayout.map((cell) => cell.section)
    const compact = document.querySelector<HTMLButtonElement>('[data-compact-toggle="hot"]')
    expect(compact).toBeInstanceOf(HTMLButtonElement)
    expect(compact?.getAttribute('aria-pressed')).toBe('false')
    fireEvent.pointerDown(compact!, { button: 0, pointerId: 1 })
    fireEvent.click(compact!)
    expect(useSettingsStore.getState().settings.dashboardCompact.hot).toBe(true)
    expect(
      useSettingsStore.getState().settings.dashboardLayout.map((cell) => cell.section)
    ).toEqual(order)
    expect(
      document.querySelector('[data-reorder-section="hot"] [data-reorder-look="compact"]')
    ).not.toBeNull()
    expect(compact?.getAttribute('aria-pressed')).toBe('true')
  })
})
