// @vitest-environment jsdom
/**
 * The top bar's counts: friends online, the connection dot with its words, and how
 * many people play each platform right now.
 */
import type { QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMUNITY_CACHE_MS, type PlayersOnlineResult } from '@shared/community'
import type { LinkedProfile } from '@shared/linkedProfiles'
import { DEFAULT_SETTINGS } from '@shared/settings'
import {
  PLATFORMS,
  type AuthState,
  type AuthStatus,
  type ConnectionHealth,
  type Friend,
  type Platform
} from '@shared/types'
import '../i18n'
import { setConnectionHealth } from '../queries/appStatus'
import { authStatusQueryKey } from '../queries/auth'
import { friendsQueryKey } from '../queries/friends'
import { linkedProfilesKey } from '../queries/linkedProfiles'
import { useFriendsStore, type PlatformFilter } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import TopBarCounts from './TopBarCounts'

const vera = fullFriend('Vera', 'vrchat')
const cleo = fullFriend('Cleo', 'chilloutvr')

const getPlayersOnline = vi.fn<(req: { platform: Platform }) => Promise<PlayersOnlineResult>>()

/** The counts, signed in to both platforms unless told otherwise. */
function show({
  friends,
  people = [],
  sockets = ['live', 'live'],
  signIns
}: {
  friends?: readonly Friend[]
  people?: LinkedProfile[]
  /** VRChat's, then ChilloutVR's. */
  sockets?: readonly [ConnectionHealth, ConnectionHealth]
  signIns?: Partial<Record<Platform, AuthState>>
} = {}): QueryClient {
  const [vrchat, chilloutvr] = sockets
  window.vrx = stubBridge({
    getAppStatus: () => Promise.resolve({ ws: { vrchat, chilloutvr } }),
    getPlayersOnline
  })
  const client = newClient(signIns)
  for (const platform of friends ? PLATFORMS : [])
    client.setQueryData(
      friendsQueryKey(platform),
      friends?.filter((friend) => friend.platform === platform)
    )
  client.setQueryData(linkedProfilesKey, people)
  render(<TopBarCounts />, client)
  return client
}

const panel = (): HTMLElement => screen.getByRole('tooltip', { hidden: true })
const later = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  getPlayersOnline.mockReset().mockImplementation(({ platform }) =>
    Promise.resolve({
      ok: true,
      platform,
      count: platform === 'vrchat' ? 54_321 : 1_234,
      checkedAt: 0
    })
  )
  useFriendsStore.setState({ platformFilter: 'all', search: '' })
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  useUiStore.setState({
    activeTab: 'dashboard',
    signOutNoticeHidden: { vrchat: false, chilloutvr: false }
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('friends online', () => {
  const count = (): string | null => screen.getByTestId('topbar-status').lastChild!.textContent

  it.each<[PlatformFilter, string]>([
    ['all', '3 friends'],
    ['vrchat', '2 friends'],
    ['chilloutvr', '1 friend']
  ])('counts who is online or in game (%s)', (platformFilter, shown) => {
    useFriendsStore.setState({ platformFilter })
    show({
      friends: [
        vera,
        withPresence(fullFriend('Vito', 'vrchat'), 'in-game'),
        withPresence(fullFriend('Vic', 'vrchat'), 'offline'),
        cleo,
        withPresence(fullFriend('Cy', 'chilloutvr'), 'offline')
      ]
    })
    expect(count()).toBe(shown)
    expect(panel().textContent).toContain(`${shown} online`)
  })

  it('says zero until a list has arrived', () => {
    show()
    expect(count()).toBe('0 friends')
  })

  it.each<PlatformFilter>(['all', 'vrchat', 'chilloutvr'])(
    'counts a linked person once on Friends (%s)',
    (platformFilter) => {
      useUiStore.setState({ activeTab: 'friends' })
      // The search field of that page does not change the count.
      useFriendsStore.setState({ platformFilter, search: 'nobody' })
      show({ friends: [vera, cleo], people: [linkedPerson(vera, cleo)] })
      expect(count()).toBe('1 friend')
    }
  )

  it('counts a linked person only while one of their accounts is online', () => {
    useUiStore.setState({ activeTab: 'friends' })
    const people = [linkedPerson(vera, cleo)]
    show({ friends: [withPresence(vera, 'offline'), cleo], people })
    expect(count()).toBe('1 friend')
    cleanup()
    show({ friends: [withPresence(vera, 'offline'), withPresence(cleo, 'offline')], people })
    expect(count()).toBe('0 friends')
  })

  it('counts accounts on the Dashboard, as its cards do', () => {
    show({ friends: [vera, cleo], people: [linkedPerson(vera, cleo)] })
    expect(count()).toBe('2 friends')
  })
})

describe('the connection dot', () => {
  const line = (): string | null => screen.getByRole('status').textContent
  const dot = (): HTMLElement =>
    screen.getByTestId('topbar-status').querySelector<HTMLElement>('[data-health]')!
  async function reads(label: string): Promise<void> {
    await waitFor(() => expect(line()).toBe(label))
    expect(panel().textContent).toContain(label)
  }
  /** Main pushes a change of VRChat's socket. */
  async function push(client: QueryClient, health: ConnectionHealth): Promise<void> {
    act(() => setConnectionHealth(client, 'vrchat', health))
    await waitFor(() => expect(dot().dataset.health).toBe(health))
  }

  beforeEach(() => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  })

  it.each([
    ['live', 'live', 'live', 'VRChat: Live; ChilloutVR: Live'],
    ['live', 'reconnecting', 'reconnecting', 'VRChat: Live; ChilloutVR: Connecting'],
    ['down', 'live', 'down', 'VRChat: Down; ChilloutVR: Live'],
    ['reconnecting', 'down', 'down', 'VRChat: Connecting; ChilloutVR: Down']
  ] as const)('shows the worst of %s and %s: %s', async (vrchat, chilloutvr, worst, label) => {
    show({ sockets: [vrchat, chilloutvr] })
    await reads(label)
    expect(dot().dataset.health).toBe(worst)
  })

  it('has a shape for every color', async () => {
    const client = show({ sockets: ['live', 'live'] })
    await reads('VRChat: Live; ChilloutVR: Live')
    expect(dot().style.background).toBe('var(--ingame)')
    expect(dot().className).toContain('rounded-full')

    await push(client, 'reconnecting')
    expect(dot().style.border).toBe('2px solid var(--warning)')
    expect(dot().style.background).toBe('')
    expect(dot().className).toContain('rounded-full')

    await push(client, 'down')
    expect(dot().style.background).toBe('var(--error)')
    expect(dot().className).not.toContain('rounded-full')
    expect(dot().getAttribute('aria-hidden')).toBe('true')
  })

  it('follows a pushed change without asking main again', async () => {
    const client = show({ sockets: ['down', 'live'] })
    await reads('VRChat: Down; ChilloutVR: Live')
    const ask = vi.spyOn(window.vrx, 'getAppStatus')
    await push(client, 'live')
    await reads('VRChat: Live; ChilloutVR: Live')
    expect(ask).not.toHaveBeenCalled()
  })

  it('leaves out a platform nobody is signed in to', async () => {
    show({ sockets: ['live', 'down'], signIns: { chilloutvr: 'unauthenticated' } })
    await reads('VRChat: Live; ChilloutVR: Signed out')
    expect(dot().dataset.health).toBe('live')
  })

  it('says so when a sign-in code is still missing', async () => {
    show({ sockets: ['down', 'live'], signIns: { vrchat: 'needs-2fa' } })
    await reads('VRChat: Needs code; ChilloutVR: Live')
    expect(dot().dataset.health).toBe('live')
  })

  it('is never live while nobody is signed in', async () => {
    show({ signIns: { vrchat: 'unauthenticated', chilloutvr: 'unauthenticated' } })
    await reads('VRChat: Signed out; ChilloutVR: Signed out')
    expect(dot().dataset.health).toBe('down')
  })

  it('counts a platform that signed the user out as down until its notice is hidden', async () => {
    const client = show()
    act(
      () =>
        void client.setQueryData<AuthStatus>(authStatusQueryKey('chilloutvr'), {
          platform: 'chilloutvr',
          state: 'unauthenticated',
          accountId: null,
          displayName: null,
          endedByPlatform: true
        })
    )
    await reads('VRChat: Live; ChilloutVR: Signed out')
    expect(dot().dataset.health).toBe('down')
    // Hiding the notice is the user saying they know.
    act(() => useUiStore.getState().setSignOutNoticeHidden('chilloutvr', true))
    expect(dot().dataset.health).toBe('live')
  })

  it('pulses only while live and VRX has focus, and the panel’s copy never does', async () => {
    const client = show()
    await reads('VRChat: Live; ChilloutVR: Live')
    const pulse = 'motion-safe:animate-pulse'
    expect(dot().className).toContain(pulse)
    expect(panel().querySelector('[data-health]')!.className).not.toContain(pulse)

    vi.mocked(document.hasFocus).mockReturnValue(false)
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(dot().className).not.toContain(pulse)
    vi.mocked(document.hasFocus).mockReturnValue(true)
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(dot().className).toContain(pulse)

    await push(client, 'reconnecting')
    expect(dot().className).not.toContain(pulse)
  })

  it('stays still on Linux, where the pulse shifted the picture', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64)')
    show()
    await reads('VRChat: Live; ChilloutVR: Live')
    expect(dot().className).not.toContain('animate-pulse')
  })

  it('is read out, but the count that changes all the time is not', async () => {
    show({ friends: [vera] })
    await reads('VRChat: Live; ChilloutVR: Live')
    expect(line()).not.toContain('friend')
    expect(screen.getByTestId('topbar-status').closest('[aria-live], [role=status]')).toBeNull()
  })
})

describe('people playing', () => {
  const counts = (): string | undefined =>
    screen.queryByTestId('topbar-player-counts')?.textContent ?? undefined
  const asked = (): Platform[] => getPlayersOnline.mock.calls.map(([{ platform }]) => platform)

  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('names each platform beside its count', async () => {
    show()
    await later(0)
    expect(counts()).toBe('VRC54,321CVR1,234')
  })

  it('asks only about the platforms the filter shows', async () => {
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    show()
    await later(0)
    expect(counts()).toBe('CVR1,234')
    expect(asked()).toEqual(['chilloutvr'])
  })

  it('asks nothing while the setting is off', async () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, dashboardPlayersOnline: false } })
    show()
    await later(0)
    expect(counts()).toBeUndefined()
    expect(asked()).toEqual([])
  })

  it('leaves out a platform that did not answer', async () => {
    getPlayersOnline.mockResolvedValueOnce({ ok: false, reason: 'unavailable' })
    show()
    await later(0)
    expect(counts()).toBe('CVR1,234')
  })

  it('asks again on a page switch once an answer is 5 minutes old', async () => {
    show()
    await later(0)
    expect(asked()).toEqual(['vrchat', 'chilloutvr'])

    await later(COMMUNITY_CACHE_MS - 1)
    act(() => useUiStore.setState({ activeTab: 'friends' }))
    await later(0)
    expect(asked()).toHaveLength(2)

    // Time alone never asks.
    await later(COMMUNITY_CACHE_MS)
    expect(asked()).toHaveLength(2)

    // Nor does a switch ask for a platform the filter hides.
    act(() => useFriendsStore.setState({ platformFilter: 'vrchat' }))
    act(() => useUiStore.setState({ activeTab: 'hot' }))
    await later(0)
    expect(asked()).toEqual(['vrchat', 'chilloutvr', 'vrchat'])
  })

  it('opens the panel that explains it all on hover, and closes it with Escape', async () => {
    show()
    await later(0)
    const block = screen.getByTestId('topbar-counts')
    expect(block.getAttribute('aria-describedby')).toBe(panel().id)
    expect(panel().className).toContain('hidden')
    fireEvent.mouseEnter(block)
    expect(panel().className).not.toContain('hidden')
    expect(panel().textContent).toContain('VRChat54,321')
    expect(panel().textContent).toContain('ChilloutVR1,234')
    fireEvent.keyDown(block, { key: 'Escape' })
    expect(panel().className).toContain('hidden')
  })
})
