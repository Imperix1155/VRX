// @vitest-environment jsdom
/**
 * TopBar onlineCount derivation test (2026-07 audit W6).
 *
 * Pins the §8 status indicator: online = presence 'active' OR 'in-game',
 * summed across BOTH platforms, with the i18next _one/_other plural applied.
 */
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest'
import { act, fireEvent, screen, cleanup } from '@testing-library/react'
import type { AuthStatus, Friend, Platform } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '../test-utils/render'
import i18n from '../i18n'
import { useUiStore } from '../stores/ui'
import { useFriendsStore } from '../stores/friends'
import TopBar from './TopBar'
import { setConnectionHealth } from '../queries/appStatus'

// The top bar's player counts read through their own queries (TopBarCounts.test.tsx).
vi.mock('../queries/community', () => ({
  usePlayersOnline: () => ({ data: undefined, fetchStatus: 'idle', dataUpdatedAt: 0 })
}))

/** The visible friend count, without the bold markup around the number. */
function friendsText(count: number): string {
  return i18n.t('shell.friendCount', { count }).replace(/<\/?b>/g, '')
}

/** Finds the friend count line; the number sits in its own bold element. */
function friendsMatcher(count: number): (content: string, element: Element | null) => boolean {
  return (_content, element) =>
    element?.tagName === 'SPAN' && element.textContent === friendsText(count)
}

const useFriendsMock = vi.hoisted(() => vi.fn())
const useAuthStatusMock = vi.hoisted(() => vi.fn())
// Keep the real `scopeByPlatformFilter` (pure) — only the hook is stubbed.
vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: useFriendsMock
}))
vi.mock('../queries/auth', () => ({
  useAuthStatus: useAuthStatusMock
}))

// jsdom has no ResizeObserver (the bubble-measuring effect observes the track).
class ResizeObserverStub {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub)

function friend(state: Friend['presence']['state']): Friend {
  return { presence: { state } } as unknown as Friend
}

function stubFriends(vrc: Friend[], cvr: Friend[]): void {
  useFriendsMock.mockImplementation((platform: string) =>
    platform === 'vrchat' ? { data: vrc } : { data: cvr }
  )
}

function authenticated(platform: Platform): AuthStatus {
  return {
    platform,
    state: 'authenticated',
    accountId: `${platform}-account`,
    displayName: 'Test User'
  }
}

beforeEach(() => {
  useAuthStatusMock.mockImplementation((platform: Platform) => ({
    data: authenticated(platform)
  }))
  useFriendsStore.setState({ platformFilter: 'all' })
  Object.assign(window, { vrx: undefined })
})

afterEach(() => {
  cleanup()
  useFriendsMock.mockReset()
  useAuthStatusMock.mockReset()
  Object.assign(window, { vrx: undefined })
  useUiStore.setState({
    activeTab: 'dashboard',
    settingsCategory: 'appearance',
    signOutNoticeHidden: { vrchat: false, chilloutvr: false }
  })
  if (vi.isMockFunction(document.hasFocus)) vi.mocked(document.hasFocus).mockRestore()
})

/** The health dot, once its hidden status line reads `label`. */
async function findIndicator(label: string): Promise<HTMLElement> {
  const line = await screen.findByText(label, { selector: '[role=status]' })
  expect(line.getAttribute('role')).toBe('status')
  return line.parentElement!.querySelector<HTMLElement>('[data-health]')!
}

describe('TopBar onlineCount (W6)', () => {
  it('counts active + in-game across both platforms; offline excluded', () => {
    stubFriends(
      [friend('in-game'), friend('active'), friend('offline')],
      [friend('in-game'), friend('offline')]
    )
    render(<TopBar />)
    expect(screen.getByText(friendsMatcher(3))).toBeTruthy()
  })

  it('uses the singular "N friend" form for exactly one online friend', () => {
    stubFriends([friend('active')], [])
    render(<TopBar />)
    expect(screen.getByText(friendsMatcher(1))).toBeTruthy()
  })

  it('renders zero (plural form) when queries have no data yet', () => {
    useFriendsMock.mockImplementation(() => ({ data: undefined }))
    render(<TopBar />)
    expect(screen.getByText(friendsMatcher(0))).toBeTruthy()
  })
})

describe('TopBar contextual slot (VRX-186)', () => {
  const msg = (key: string): string => i18n.t(key)

  it('shows the platform filter on content views, never the category nav', () => {
    stubFriends([], [])
    render(<TopBar />)
    const filter = screen.getByRole('radiogroup', { name: msg('shell.seg.aria') })
    expect(filter).toBeTruthy()
    expect(filter.className.split(/\s+/)).toContain('glass-panel')
    expect(screen.queryByRole('radiogroup', { name: msg('settings.categories.aria') })).toBeNull()
    expect(screen.getByTestId('topbar-contextual-dock').parentElement?.className).toContain(
      'ml-auto'
    )
    expect(screen.getByTestId('topbar-status').className).toContain('min-w-[78px]')
    expect(screen.getByTestId('topbar-status').className).toContain('tabular-nums')
    // The online count changes with every presence update; it must not be live.
    // Only the connection health line is a status.
    const live = screen.getByRole('status')
    expect(live.textContent).toBe(
      screen.getByTestId('topbar-status').querySelector('[data-health]')?.getAttribute('title')
    )
    expect(live.textContent).not.toContain(friendsText(0))
    expect(screen.getByTestId('topbar-status').closest('[aria-live]')).toBeNull()
  })

  it('on Settings, swaps in the category nav and drops the platform filter', () => {
    stubFriends([], [])
    useUiStore.setState({ activeTab: 'settings' })
    render(<TopBar />)
    expect(screen.queryByRole('radiogroup', { name: msg('shell.seg.aria') })).toBeNull()
    const nav = screen.getByRole('radiogroup', { name: msg('settings.categories.aria') })
    expect(nav).toBeTruthy()
    expect(nav.className.split(/\s+/)).toContain('glass-panel')
    expect([...nav.querySelectorAll('[role="radio"]')].map((radio) => radio.textContent)).toEqual([
      msg('settings.appearance.heading'),
      msg('settings.dashboard.heading'),
      msg('settings.behavior.heading'),
      msg('settings.notifications.heading'),
      msg('settings.accounts.heading'),
      msg('settings.about.heading')
    ])
    expect(screen.queryByRole('radio', { name: msg('settings.performance.heading') })).toBeNull()
    // Switching a category writes the ui store the SettingsView reads.
    fireEvent.click(screen.getByRole('radio', { name: msg('settings.behavior.heading') }))
    expect(useUiStore.getState().settingsCategory).toBe('behavior')
    // About is the last category, so the next arrow wraps to Appearance.
    const about = screen.getByRole('radio', { name: msg('settings.about.heading') })
    fireEvent.keyDown(about, { key: 'ArrowRight' })
    expect(useUiStore.getState().settingsCategory).toBe('appearance')
  })

  it('platform selection survives a Settings round-trip (state lifted above the swap)', () => {
    stubFriends([], [])
    const { rerender } = render(<TopBar />)
    fireEvent.click(screen.getByRole('radio', { name: msg('shell.seg.chilloutvrShort') }))
    expect(
      screen
        .getByRole('radio', { name: msg('shell.seg.chilloutvrShort') })
        .getAttribute('aria-checked')
    ).toBe('true')

    // Into Settings (filter unmounts) and back — the selection must persist.
    useUiStore.setState({ activeTab: 'settings' })
    rerender(<TopBar />)
    expect(screen.queryByRole('radiogroup', { name: msg('shell.seg.aria') })).toBeNull()
    useUiStore.setState({ activeTab: 'dashboard' })
    rerender(<TopBar />)
    expect(
      screen
        .getByRole('radio', { name: msg('shell.seg.chilloutvrShort') })
        .getAttribute('aria-checked')
    ).toBe('true')
  })
})

describe('TopBar connection health (VRX-223)', () => {
  function stubAppStatus(vrchat: unknown, chilloutvr: unknown): void {
    Object.assign(window, {
      vrx: {
        getAppStatus: vi.fn().mockResolvedValue({
          ws: { vrchat, chilloutvr },
          lastReconcileAt: { vrchat: null, chilloutvr: null }
        })
      } as unknown as Window['vrx']
    })
  }

  it('shows a green motion-safe pulse when every signed-in platform is live', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    stubFriends([], [])
    stubAppStatus('live', 'live')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Live; ChilloutVR: Live')
    expect(indicator.getAttribute('style')).toContain('var(--ingame)')
    expect(indicator.className).toContain('motion-safe:animate-pulse')
  })

  it('holds the live dot still on Linux, where the pulse shifted the picture', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const userAgent = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Electron/45.0.0'
      )
    onTestFinished(() => userAgent.mockRestore())
    stubFriends([], [])
    stubAppStatus('live', 'live')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Live; ChilloutVR: Live')
    expect(indicator.getAttribute('style')).toContain('var(--ingame)')
    expect(indicator.className).toContain('rounded-full')
    expect(indicator.className).not.toContain('animate-pulse')
  })

  it('holds the live dot still while the window is not focused', async () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    stubFriends([], [])
    stubAppStatus('live', 'live')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Live; ChilloutVR: Live')
    expect(indicator.getAttribute('style')).toContain('var(--ingame)')
    expect(indicator.className).toContain('rounded-full')
    expect(indicator.className).not.toContain('animate-pulse')

    hasFocus.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(indicator.className).toContain('motion-safe:animate-pulse')
  })

  it('follows a socket change written to the app status without waiting for the next poll', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    stubFriends([], [])
    stubAppStatus('down', 'reconnecting')
    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <TopBar />
      </QueryClientProvider>
    )
    await findIndicator('VRChat: Down; ChilloutVR: Connecting')

    // useLiveFriendEvents writes each pushed socket change here.
    act(() => setConnectionHealth(client, 'vrchat', 'live'))
    act(() => setConnectionHealth(client, 'chilloutvr', 'live'))
    const indicator = await findIndicator('VRChat: Live; ChilloutVR: Live')
    expect(indicator.getAttribute('style')).toContain('var(--ingame)')
    expect(window.vrx!.getAppStatus).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('shows amber for reconnecting and red when a signed-in platform is down', async () => {
    stubFriends([], [])
    stubAppStatus('live', 'reconnecting')
    const { unmount } = render(<TopBar />)

    const reconnecting = await findIndicator('VRChat: Live; ChilloutVR: Connecting')
    expect(reconnecting.getAttribute('style')).toContain('var(--warning)')
    // Non-color cue: a hollow ring, not the live dot.
    expect(reconnecting.getAttribute('style')).toContain('border')
    expect(reconnecting.className).toContain('rounded-full')
    // The dot is decoration; its words live in the status line.
    expect(reconnecting.getAttribute('aria-hidden')).toBe('true')

    unmount()
    stubAppStatus('down', 'live')
    render(<TopBar />)
    const down = await findIndicator('VRChat: Down; ChilloutVR: Live')
    expect(down.getAttribute('style')).toContain('var(--error)')
    expect(down.className).not.toContain('rounded-full')
  })

  it('ignores signed-out platform health and degrades unknown health to down', async () => {
    stubFriends([], [])
    useAuthStatusMock.mockImplementation((platform: Platform) => ({
      data:
        platform === 'vrchat'
          ? authenticated(platform)
          : {
              platform,
              state: 'unauthenticated',
              accountId: null,
              displayName: null
            }
    }))
    stubAppStatus('future-health', 'down')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Down; ChilloutVR: Signed out')
    expect(indicator.getAttribute('style')).toContain('var(--error)')
  })

  it('counts a platform that signed the user out by itself as down until its notice is hidden', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    stubFriends([], [])
    useAuthStatusMock.mockImplementation((platform: Platform) => ({
      data:
        platform === 'vrchat'
          ? authenticated(platform)
          : {
              platform,
              state: 'unauthenticated',
              accountId: null,
              displayName: null,
              endedByPlatform: true
            }
    }))
    stubAppStatus('live', 'live')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Live; ChilloutVR: Signed out')
    expect(indicator.getAttribute('style')).toContain('var(--error)')
    // The non-color cue: the down square, not the live dot.
    expect(indicator.className).not.toContain('rounded-full')

    // Hiding the notice is the user saying they know; the dot follows.
    act(() => useUiStore.getState().setSignOutNoticeHidden('chilloutvr', true))
    expect(indicator.getAttribute('style')).toContain('var(--ingame)')
  })

  it('never shows the live dot when neither platform is signed in', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    stubFriends([], [])
    // The shell can open on a failed status read with no status at all.
    useAuthStatusMock.mockImplementation(() => ({ data: undefined }))
    stubAppStatus('live', 'live')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Signed out; ChilloutVR: Signed out')
    expect(indicator.getAttribute('style')).toContain('var(--error)')
    expect(indicator.className).not.toContain('animate-pulse')
  })

  it('names a VRChat session waiting for a code as Needs code, not Signed out', async () => {
    stubFriends([], [])
    useAuthStatusMock.mockImplementation((platform: Platform) => ({
      data:
        platform === 'chilloutvr'
          ? authenticated(platform)
          : {
              platform,
              state: 'needs-2fa',
              accountId: null,
              displayName: null,
              twoFactorMethod: 'totp'
            }
    }))
    stubAppStatus('down', 'live')
    render(<TopBar />)

    const indicator = await findIndicator('VRChat: Needs code; ChilloutVR: Live')
    // Only the signed-in platform's health counts toward the color.
    expect(indicator.getAttribute('style')).toContain('var(--ingame)')
  })
})

it.each(['dashboard', 'friends', 'explore'] as const)(
  'keeps the platform dock directly beside status on %s',
  (activeTab) => {
    stubFriends([], [])
    useUiStore.setState({ activeTab })
    render(<TopBar />)
    expect(screen.queryByRole('button', { name: i18n.t('settings.dashboard.shortcut') })).toBeNull()
    // The counts block (friend count, then player counts) sits right after it.
    const counts = screen.getByTestId('topbar-contextual-dock').nextElementSibling
    expect(counts).toBe(screen.getByTestId('topbar-counts'))
    expect(counts?.firstElementChild).toBe(screen.getByTestId('topbar-status'))
  }
)
