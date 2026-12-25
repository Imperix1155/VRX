// @vitest-environment jsdom
/**
 * Sidebar nav indicator + update button tests (VRX-172 / VRX-113).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { render } from '../test-utils/render'
import i18n from '../i18n'
import { useUiStore } from '../stores/ui'
import { useSettingsStore } from '../stores/settings'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { useFriendsStore, type PlatformFilter } from '../stores/friends'
import type { UpdaterSnapshot } from '@shared/ipc'
import type { InboxItem } from '@shared/inbox'
import Sidebar from './Sidebar'
import { stubBridge } from '../test-utils/stubBridge'

type MockFn = ReturnType<typeof vi.fn>

const updaterState: {
  state: UpdaterSnapshot
  check: MockFn
  download: MockFn
  install: MockFn
} = vi.hoisted(() => ({
  state: {
    state: 'idle',
    currentVersion: '0.14.0',
    availableVersion: null,
    progressPercent: 0,
    failure: null
  },
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn()
}))
vi.mock('../hooks/useUpdater', () => ({
  useUpdater: () => updaterState
}))

afterEach(() => {
  cleanup()
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS })
  useUiStore.setState({ activeTab: 'dashboard', settingsCategory: 'appearance' })
  useFriendsStore.setState({ platformFilter: 'all' })
  updaterState.state = {
    state: 'idle',
    currentVersion: '0.14.0',
    availableVersion: null,
    progressPercent: 0,
    failure: null
  }
  updaterState.check.mockReset()
  updaterState.download.mockReset()
  updaterState.install.mockReset()
})

describe('Sidebar destinations (VRX-281)', () => {
  it('uses the same frosted panel glass as the page panels', () => {
    render(<Sidebar />)
    const aside = screen.getByRole('complementary')
    const classes = aside.className.split(/\s+/)
    expect(classes).toContain('glass')
    expect(classes).toContain('glass-panel')
  })

  it('offers only the implemented views and activates each destination', () => {
    render(<Sidebar />)
    expect(screen.getByRole('img', { name: 'VRX' })).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: i18n.t('shell.nav.aria') })
    const tabs = [
      'dashboard',
      'friends',
      'hot',
      'activity',
      'inbox',
      'explore',
      'search',
      'groups',
      'avatars',
      'settings'
    ] as const
    const buttons = within(nav).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual(
      tabs.map((tab) => i18n.t(`shell.nav.${tab}`))
    )
    for (const tab of tabs) {
      const button = within(nav).getByRole('button', { name: i18n.t(`shell.nav.${tab}`) })
      fireEvent.click(button)
      expect(useUiStore.getState().activeTab).toBe(tab)
      expect(within(nav).getByRole('button', { current: 'page' })).toBe(button)
    }
  })
})

describe('Sidebar optional pages (owner, 2026-10-20)', () => {
  it('leaves out the pages the user turned off and keeps the rest in order', () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        showHotInstancesPage: false,
        showExplorePage: false,
        showActivityPage: false,
        showInboxPage: false,
        showSearchPage: false,
        showGroupsPage: false
      }
    })
    render(<Sidebar />)
    const nav = screen.getByRole('navigation', { name: i18n.t('shell.nav.aria') })
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(
      (['dashboard', 'friends', 'avatars', 'settings'] as const).map((tab) =>
        i18n.t(`shell.nav.${tab}`)
      )
    )
  })
})

describe('Sidebar inbox count (owner, 2026-10-27)', () => {
  const inboxItem = (platform: 'vrchat' | 'chilloutvr', receivedAt: number): InboxItem => ({
    id: `invite:${platform}-${receivedAt}`,
    platform,
    kind: 'invite',
    senderId: 'u',
    senderName: 'U',
    worldName: null,
    receivedAt
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    useUiStore.setState({ inboxSeenAt: { vrchat: 0, chilloutvr: 0 } })
  })

  function stubInbox(): void {
    window.vrx = stubBridge({
      getInbox: vi.fn(async () => ({
        items: [inboxItem('vrchat', 30), inboxItem('vrchat', 20), inboxItem('chilloutvr', 10)]
      }))
    })
  }

  it('shows a neutral count of new rows, worded for screen readers', async () => {
    stubInbox()
    useUiStore.setState({ inboxSeenAt: { vrchat: 20, chilloutvr: 0 } })
    render(<Sidebar />)
    const inbox = screen.getByRole('button', { name: new RegExp(i18n.t('shell.nav.inbox')) })
    await vi.waitFor(() => expect(inbox.querySelector('[data-inbox-new]')).not.toBeNull())
    expect(inbox.querySelector('[data-inbox-new] [aria-hidden="true"]')?.textContent).toBe('2')
    expect(inbox.textContent).toContain(i18n.t('shell.inboxNewAria', { count: 2 }))
  })

  it('counts only the filtered platform and hides while the Inbox is open', async () => {
    stubInbox()
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    const { unmount } = render(<Sidebar />)
    const inbox = screen.getByRole('button', { name: new RegExp(i18n.t('shell.nav.inbox')) })
    await vi.waitFor(() =>
      expect(inbox.querySelector('[data-inbox-new] [aria-hidden="true"]')?.textContent).toBe('1')
    )
    unmount()

    useUiStore.setState({ activeTab: 'inbox' })
    render(<Sidebar />)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(
      screen.getByRole('button', { current: 'page' }).querySelector('[data-inbox-new]')
    ).toBeNull()
  })
})

describe('Sidebar active indicator (VRX-172)', () => {
  const cases: Array<{ filter: PlatformFilter; binding: string }> = [
    { filter: 'all', binding: 'all' },
    { filter: 'vrchat', binding: 'vrchat' },
    { filter: 'chilloutvr', binding: 'chilloutvr' }
  ]

  it.each(cases)(
    'binds the active spine to the platform filter ($filter)',
    ({ filter, binding }) => {
      useFriendsStore.setState({ platformFilter: filter })
      render(<Sidebar />)

      const activeButton = screen.getByRole('button', { current: 'page' })
      const spine = activeButton.querySelector('[data-platform-filter]')

      expect(spine).not.toBeNull()
      expect(spine?.getAttribute('data-platform-filter')).toBe(binding)
    }
  )

  it('only renders the spine on the active nav item', () => {
    useUiStore.setState({ activeTab: 'friends' })
    render(<Sidebar />)

    const activeButton = screen.getByRole('button', { current: 'page' })
    expect(activeButton.textContent).toContain(i18n.t('shell.nav.friends'))
    expect(activeButton.querySelector('[data-platform-filter]')).not.toBeNull()

    const allButtons = screen.getAllByRole('button')
    expect(
      allButtons.filter((b) => b.querySelector('[data-platform-filter]') !== null)
    ).toHaveLength(1)
  })
})

describe('Sidebar update button (VRX-113)', () => {
  it('does not render when idle', () => {
    render(<Sidebar />)
    expect(screen.queryByRole('button', { name: /update/i })).toBeNull()
  })

  it('renders a collapsed circle for update-available with download aria-label', () => {
    updaterState.state = {
      state: 'update-available',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 0,
      failure: null
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', { name: i18n.t('updater.sidebar.downloadAria') })
    expect(button).toBeTruthy()
    // Collapsed width (36px, the footer text-block grid height) — the label is hidden.
    expect(button.className).toContain('w-[36px]')
    // VRX-255 revert tripwires: the grid anchor and height, and the retired
    // whole-block centering must stay gone.
    expect(button.className).toContain('top-[14px]')
    expect(button.className).toContain('h-[36px]')
    expect(button.className).not.toContain('-translate-y-1/2')
    expect(button.className).toContain('right-[10px]')
    expect(button.className).toContain('hover:w-[104px]')
    fireEvent.click(button)
    expect(updaterState.download).toHaveBeenCalledOnce()
  })

  it('keeps the footer text clear of the update button so a long version cannot run under it', () => {
    updaterState.state = {
      state: 'update-available',
      currentVersion: '1.0.0-beta.1',
      availableVersion: '1.0.0-beta.2',
      progressPercent: 0,
      failure: null
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', { name: i18n.t('updater.sidebar.downloadAria') })
    const footer = button.parentElement as HTMLElement
    // The reserve is right-[10px] + w-[36px] and applies only while the button is a child.
    expect(footer.className).toContain('has-[>button]:pr-[46px]')
    // The version wraps as one piece rather than splitting at its hyphens.
    expect(footer.querySelector(':scope > span.whitespace-nowrap')?.textContent).toMatch(/^v\S+$/)
  })

  it.each(['download-write', 'staged-install'] as const)(
    'appends localized retry guidance to update-available title/aria-label after a %s failure',
    (failure) => {
      updaterState.state = {
        state: 'update-available',
        currentVersion: '0.14.0',
        availableVersion: '0.15.0',
        progressPercent: 0,
        failure
      }
      render(<Sidebar />)

      const expectedAria = `${i18n.t('updater.sidebar.downloadAria')} ${i18n.t('updater.sidebar.retrySuffix')}`
      const expectedTitle = `${i18n.t('updater.sidebar.downloadTitle')} ${i18n.t('updater.sidebar.retrySuffix')}`
      const button = screen.getByRole('button', { name: expectedAria })
      expect(button.getAttribute('title')).toBe(expectedTitle)
    }
  )

  it('keeps the plain download label when only a background re-check failed', () => {
    // No download was tried, and the offer still stands.
    updaterState.state = {
      state: 'update-available',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 0,
      failure: 'check-network'
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', { name: i18n.t('updater.sidebar.downloadAria') })
    expect(button.getAttribute('title')).toBe(i18n.t('updater.sidebar.downloadTitle'))
  })

  it('expands to show the label on focus', () => {
    updaterState.state = {
      state: 'update-available',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 0,
      failure: null
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', { name: i18n.t('updater.sidebar.downloadAria') })
    expect(button.className).toContain('focus-visible:w-[104px]')
  })

  it('renders downloading state with progress and disables clicks', () => {
    updaterState.state = {
      state: 'downloading',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 42,
      failure: null
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', {
      name: i18n.t('updater.sidebar.downloadingAria', { percent: 42 })
    })
    expect(button).toBeTruthy()
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(updaterState.download).not.toHaveBeenCalled()
    expect(updaterState.install).not.toHaveBeenCalled()
  })

  it('renders downloading at 0% with the indeterminate label', () => {
    updaterState.state = {
      state: 'downloading',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 0,
      failure: null
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', {
      name: i18n.t('updater.sidebar.downloadingAria', { percent: 0 })
    })
    expect(button).toBeTruthy()
    expect(button.textContent).toContain(i18n.t('updater.sidebar.downloadingIndeterminate'))
    expect(button.textContent).not.toContain('0%')
  })

  it('renders downloaded state with restart action', () => {
    updaterState.state = {
      state: 'downloaded',
      currentVersion: '0.14.0',
      availableVersion: '0.15.0',
      progressPercent: 100,
      failure: null
    }
    render(<Sidebar />)

    const button = screen.getByRole('button', { name: i18n.t('updater.sidebar.restartAria') })
    expect(button).toBeTruthy()
    fireEvent.click(button)
    expect(updaterState.install).toHaveBeenCalledOnce()
  })
})

describe('Sidebar Do not disturb', () => {
  /** The line under the wordmark while a timed mute runs. */
  const mutedLine = (hours: number): HTMLElement =>
    screen.getByText(
      i18n.t('settings.doNotDisturb.sidebar.muted', {
        detail: i18n.t('settings.doNotDisturb.hours', { count: hours })
      })
    )

  it('names the mute under the wordmark, where the subtitle is otherwise', () => {
    render(<Sidebar />)
    expect(screen.getByText(i18n.t('shell.subtitle'))).toBeTruthy()
    act(() =>
      useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, doNotDisturb: 'until-off' } })
    )
    expect(screen.getByText(i18n.t('settings.doNotDisturb.sidebar.mutedUntilOff'))).toBeTruthy()
    expect(screen.queryByText(i18n.t('shell.subtitle'))).toBeNull()
  })

  it('hides the button and leaves the mute as it was', () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        doNotDisturb: 'until-off',
        showSidebarDoNotDisturb: false
      }
    })
    render(<Sidebar />)
    expect(screen.queryByRole('button', { name: /Do not disturb/ })).toBeNull()
    expect(useSettingsStore.getState().settings.doNotDisturb).toBe('until-off')
    expect(useSettingsStore.getState().settings.doNotDisturbUntil).toBeNull()
  })

  it('starts a three hour mute and turns it off again', () => {
    render(<Sidebar />)
    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('settings.doNotDisturb.sidebar.open') })
    )
    fireEvent.click(
      screen.getByRole('menuitem', { name: i18n.t('settings.doNotDisturb.threeHours') })
    )
    expect(useSettingsStore.getState().settings.doNotDisturb).toBe('3h')
    expect(useSettingsStore.getState().settings.doNotDisturbUntil).not.toBeNull()
    const off = screen.getByRole('button', { name: /Turn off/ })
    fireEvent.click(off)
    expect(useSettingsStore.getState().settings.doNotDisturb).toBe('off')
    expect(useSettingsStore.getState().settings.doNotDisturbUntil).toBeNull()
  })

  it('returns keyboard focus to the sidebar control after choosing a duration', () => {
    render(<Sidebar />)
    const opener = screen.getByRole('button', {
      name: i18n.t('settings.doNotDisturb.sidebar.open')
    })
    opener.focus()
    fireEvent.click(opener)
    const hour = screen.getByRole('menuitem', { name: i18n.t('settings.doNotDisturb.oneHour') })
    hour.focus()
    fireEvent.click(hour)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Turn off/ }))
  })

  it('counts down from the moment of the choice, however long VRX was open', () => {
    vi.useFakeTimers()
    try {
      render(<Sidebar />)
      act(() => void vi.advanceTimersByTime(5 * 60 * 60_000 + 20_000))
      fireEvent.click(
        screen.getByRole('button', { name: i18n.t('settings.doNotDisturb.sidebar.open') })
      )
      fireEvent.click(
        screen.getByRole('menuitem', { name: i18n.t('settings.doNotDisturb.threeHours') })
      )
      expect(mutedLine(3)).toBeTruthy()
      expect(screen.queryByText(i18n.t('shell.subtitle'))).toBeNull()
      act(() => void vi.advanceTimersByTime(60 * 60_000))
      expect(mutedLine(2)).toBeTruthy()
      act(() => void vi.advanceTimersByTime(2 * 60 * 60_000))
      expect(
        screen.getByRole('button', { name: i18n.t('settings.doNotDisturb.sidebar.open') })
      ).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('moves through the durations with the arrow keys and closes on Tab', () => {
    render(<Sidebar />)
    const opener = screen.getByRole('button', {
      name: i18n.t('settings.doNotDisturb.sidebar.open')
    })
    fireEvent.click(opener)
    const [hour, three, untilOff] = screen.getAllByRole('menuitem')
    expect(document.activeElement).toBe(hour)
    fireEvent.keyDown(hour!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(three)
    fireEvent.keyDown(three!, { key: 'ArrowUp' })
    fireEvent.keyDown(hour!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(untilOff)
    fireEvent.keyDown(untilOff!, { key: 'Tab' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('leaves an open sheet alone when Escape closes the durations', () => {
    const sheetEsc = vi.fn()
    document.addEventListener('keydown', sheetEsc)
    try {
      render(<Sidebar />)
      fireEvent.click(
        screen.getByRole('button', { name: i18n.t('settings.doNotDisturb.sidebar.open') })
      )
      fireEvent.keyDown(screen.getAllByRole('menuitem')[0]!, { key: 'Escape' })
      expect(screen.queryByRole('menu')).toBeNull()
      expect(sheetEsc).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', sheetEsc)
    }
  })

  it('returns keyboard focus to the sidebar control after Escape', () => {
    render(<Sidebar />)
    const opener = screen.getByRole('button', {
      name: i18n.t('settings.doNotDisturb.sidebar.open')
    })
    fireEvent.click(opener)
    const three = screen.getByRole('menuitem', {
      name: i18n.t('settings.doNotDisturb.threeHours')
    })
    three.focus()
    fireEvent.keyDown(three, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
