// @vitest-environment jsdom
/**
 * AppShell integration test (VRX-186, Codex finding).
 *
 * The per-component tests (TopBar.test, SettingsView.test) each assert their
 * OWN slice of the contextual-slot contract — neither can catch a duplicate
 * selector introduced at a different level (exactly the bug that shipped in
 * 68698ee: TopBar and SettingsView both rendered the category nav). This
 * renders the REAL shell tree and pins the invariant globally: on Settings
 * there is exactly ONE category selector, on content views exactly one
 * platform filter and no category selector.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, screen, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '../test-utils/render'
import i18n from '../i18n'
import { useUiStore } from '../stores/ui'
import { useSettingsStore } from '../stores/settings'
import { DEFAULT_SETTINGS } from '@shared/settings'
import AppShell from './AppShell'

vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: () => ({ data: [], isPending: false, isError: false })
}))
// The top bar's player counts read through their own queries (CommunityPages.test.tsx).
vi.mock('../queries/community', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/community')>()),
  usePlayersOnline: () => ({ data: undefined, fetchStatus: 'idle', dataUpdatedAt: 0 })
}))
vi.mock('../queries/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/auth')>()),
  useAuthStatus: (platform: 'vrchat' | 'chilloutvr') => ({
    data: {
      platform,
      state: 'authenticated',
      accountId: `${platform}-test`,
      displayName: 'Test User'
    }
  })
}))

// jsdom has no ResizeObserver (the segmented bubble effects observe their tracks).
class ResizeObserverStub {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub)
// Sidebar renders the BUILD-INJECTED version (electron-vite `define`) — absent in vitest.
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const msg = (key: string): string => i18n.t(key)

afterEach(() => {
  cleanup()
  useUiStore.setState({
    activeTab: 'dashboard',
    settingsCategory: 'appearance',
    hotOpenedFromAlert: false
  })
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
})

describe('AppShell contextual slot invariant (VRX-186)', () => {
  it('on Settings the whole shell renders exactly ONE category selector and no platform filter', () => {
    useUiStore.setState({ activeTab: 'settings' })
    render(<AppShell />)
    expect(
      screen.getAllByRole('radiogroup', { name: msg('settings.categories.aria') })
    ).toHaveLength(1)
    expect(screen.queryByRole('radiogroup', { name: msg('shell.seg.aria') })).toBeNull()
  })

  it('on a content view the shell renders exactly ONE platform filter and no category selector', () => {
    render(<AppShell />)
    expect(screen.getAllByRole('radiogroup', { name: msg('shell.seg.aria') })).toHaveLength(1)
    expect(screen.queryByRole('radiogroup', { name: msg('settings.categories.aria') })).toBeNull()
  })
})

describe('AppShell optional pages (owner, 2026-10-20)', () => {
  it('falls back to the Dashboard when the open page is turned off', () => {
    useUiStore.setState({ activeTab: 'explore' })
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, showExplorePage: false } })
    render(<AppShell />)
    expect(useUiStore.getState().activeTab).toBe('dashboard')
    expect(screen.getByRole('main', { name: msg('shell.nav.dashboard') })).toBeTruthy()
  })

  it('falls back to the Dashboard when the Inbox page is turned off', () => {
    useUiStore.setState({ activeTab: 'inbox' })
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, showInboxPage: false } })
    render(<AppShell />)
    expect(useUiStore.getState().activeTab).toBe('dashboard')
  })

  it('opens the Inbox page under its own title', () => {
    useUiStore.setState({ activeTab: 'inbox' })
    render(<AppShell />)
    expect(screen.getByRole('main', { name: msg('shell.nav.inbox') })).toBeTruthy()
  })

  it('shows a hidden Hot Instances page when a hot alert opens it, until the user moves on', () => {
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, showHotInstancesPage: false } })
    render(<AppShell />)

    act(() => useUiStore.getState().openHotFromAlert())
    expect(useUiStore.getState().activeTab).toBe('hot')
    expect(screen.getByRole('main', { name: msg('shell.nav.hot') })).toBeTruthy()

    act(() => useUiStore.getState().setActiveTab('friends'))
    act(() => useUiStore.getState().setActiveTab('hot'))
    expect(useUiStore.getState().activeTab).toBe('dashboard')
  })
})

describe('AppShell view switching', () => {
  it('opens each new view at the top instead of the previous view’s scroll offset', () => {
    render(<AppShell />)
    const main = screen.getByRole('main')
    main.scrollTop = 640
    act(() => useUiStore.setState({ activeTab: 'hot' }))
    expect(main.scrollTop).toBe(0)
  })
})

describe('AppShell stacked glass pages', () => {
  it('puts the Dashboard on a Friends-padded back panel that hugs its content', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <AppShell />
      </QueryClientProvider>
    )
    const panel = document.querySelector('[data-page-panel]')
    expect(panel?.className).toContain('glass-panel')
    expect(panel?.className).toContain('p-[var(--space-4)]')
    expect(panel?.className).not.toContain('flex-1')
  })

  it('gives Hot Instances the same padded back panel as Friends', () => {
    useUiStore.setState({ activeTab: 'hot' })
    render(<AppShell />)
    const panel = document.querySelector('[data-page-panel]')
    expect(panel?.className).toContain('glass-panel')
    expect(panel?.className).toContain('p-[var(--space-4)]')
  })

  it('leaves Friends on its own list panel', () => {
    useUiStore.setState({ activeTab: 'friends' })
    render(<AppShell />)
    expect(document.querySelector('[data-page-panel]')).toBeNull()
    expect(document.querySelector('.glass-panel')).not.toBeNull()
  })
})

describe('AppShell glass edge reach', () => {
  // Glass blur layers reach past their cards' right and bottom edges and are
  // trimmed back by clip-path (main.css "Edge reach"). The hidden part still
  // counts as content, so the views sit in a wrapper that clips at main's
  // padding edge: no sideways scrollbar, and no blank scroll under Settings.
  it('clips the views sideways so the hidden blur reach never adds a scrollbar', () => {
    render(<AppShell />)
    const wrapper = screen.getByRole('main').firstElementChild as HTMLElement
    expect(wrapper.style.overflowX).toBe('clip')
    // Other views keep vertical overflow visible for menus that open downward.
    expect(wrapper.style.overflowY).toBe('visible')
  })

  it('also clips downward on Settings, whose bottom padding is thinner than the reach', () => {
    useUiStore.setState({ activeTab: 'settings' })
    render(<AppShell />)
    const wrapper = screen.getByRole('main').firstElementChild as HTMLElement
    expect(wrapper.style.overflowX).toBe('clip')
    expect(wrapper.style.overflowY).toBe('clip')
  })
})
