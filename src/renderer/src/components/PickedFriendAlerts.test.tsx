// @vitest-environment jsdom
/**
 * Alerts for picked friends: the Settings scope control, the review list
 * behind Show, and the details panel bell with its "Alert me about this
 * friend" switch. Both platforms get the same controls.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Friend, Platform } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { translate as msg } from '../i18n/translate'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { friendsQueryKey } from '../queries/friends'
import SettingsView from './SettingsView'
import AlertPickRow from './AlertPickRow'
import FriendDrawer from './FriendDrawer'
import FriendAlertBell from './FriendAlertBell'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)
vi.mock('../hooks/useUpdater', () => ({
  useUpdater: () => ({
    state: {
      state: 'idle',
      currentVersion: '1.0.0',
      availableVersion: null,
      progressPercent: 0,
      failure: null
    },
    check: vi.fn(),
    download: vi.fn(),
    install: vi.fn()
  })
}))

function friend(platform: Platform, platformUserId: string, displayName: string): Friend {
  return {
    platformUserId,
    platform,
    displayName,
    avatarUrl: null,
    presence: { state: 'active' },
    status: platform === 'vrchat' ? 'online' : null,
    statusDescription: null,
    instance: null,
    trustRank: null,
    isFavorite: false,
    favoriteGroupIds: [],
    linkedPersonId: null
  } as Friend
}

let stored: Record<Platform, Set<string>>
let setAlertPick: ReturnType<typeof vi.fn>

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (): void {
    this.removeAttribute('open')
  }
  stored = { vrchat: new Set(['usr_alex', 'usr_gone']), chilloutvr: new Set(['cvr_mika']) }
  setAlertPick = vi.fn(
    async ({
      platform,
      friendIds,
      picked
    }: {
      platform: Platform
      friendIds: string[]
      picked: boolean
    }) => {
      for (const friendId of friendIds) {
        if (picked) stored[platform].add(friendId)
        else stored[platform].delete(friendId)
      }
      return { ok: true }
    }
  )
  window.vrx = {
    getAuthStatus: vi.fn(async ({ platform }: { platform: Platform }) => ({
      platform,
      state: 'authenticated',
      accountId: `${platform}-me`,
      displayName: 'Me'
    })),
    getAlertPicks: vi.fn(async ({ platform }: { platform: Platform }) => ({
      friendIds: [...stored[platform]],
      revision: { platformAccountId: `${platform}-me`, epoch: 1 }
    })),
    setAlertPick,
    getFriendNote: vi.fn(async () => ({ note: null })),
    getAvatar: vi.fn(async () => null)
  } as unknown as Window['vrx']
})

afterEach(() => {
  cleanup()
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, dirty: false })
  useUiStore.setState({ settingsCategory: 'appearance', activeTab: 'dashboard' })
})

function withClient(node: React.ReactNode): QueryClient {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(friendsQueryKey('vrchat'), [friend('vrchat', 'usr_alex', 'Alex')])
  queryClient.setQueryData(friendsQueryKey('chilloutvr'), [
    friend('chilloutvr', 'cvr_mika', 'Mika')
  ])
  render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>)
  return queryClient
}

describe('Settings → Notifications: who alerts you', () => {
  it('defaults to everyone with the picked list folded away', () => {
    useUiStore.setState({ settingsCategory: 'notifications' })
    withClient(<SettingsView />)
    const scope = screen.getByRole('radiogroup', { name: msg('settings.notifications.scope.aria') })
    expect(
      within(scope)
        .getByRole('radio', { name: msg('settings.notifications.scope.everyone') })
        .getAttribute('aria-checked')
    ).toBe('true')
    expect(screen.queryByText(msg('settings.notifications.picked.show'))).toBeNull()

    fireEvent.click(
      within(scope).getByRole('radio', { name: msg('settings.notifications.scope.picked') })
    )
    expect(useSettingsStore.getState().settings.friendAlertScope).toBe('picked')
  })

  it('counts both platforms and lists picks with a Remove for each', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, friendAlertScope: 'picked' },
      dirty: false
    })
    useUiStore.setState({ settingsCategory: 'notifications' })
    withClient(<SettingsView />)

    await screen.findByText(
      msg('settings.notifications.picked.description', { vrchat: 2, chilloutvr: 1 })
    )
    fireEvent.click(
      screen.getByRole('button', { name: msg('settings.notifications.picked.showAria') })
    )

    const list = screen.getByRole('dialog', { name: msg('settings.notifications.picked.title') })
    const vrc = list.querySelector<HTMLElement>('[data-picked-platform="vrchat"]')!
    const cvr = list.querySelector<HTMLElement>('[data-picked-platform="chilloutvr"]')!
    expect(within(vrc).getByText('VRChat')).toBeTruthy()
    expect(within(vrc).getByText('Alex')).toBeTruthy()
    expect(
      within(vrc).getByText(msg('settings.notifications.picked.notInList', { count: 1 }))
    ).toBeTruthy()
    expect(within(cvr).getByText('ChilloutVR')).toBeTruthy()
    expect(within(cvr).getByText('Mika')).toBeTruthy()

    fireEvent.click(
      within(cvr).getByRole('button', {
        name: msg('settings.notifications.picked.removeOne', { name: 'Mika' })
      })
    )
    await waitFor(() =>
      expect(setAlertPick).toHaveBeenCalledWith({
        platform: 'chilloutvr',
        friendIds: ['cvr_mika'],
        picked: false,
        revision: { platformAccountId: 'chilloutvr-me', epoch: 1 }
      })
    )
    await within(cvr).findByText(msg('settings.notifications.picked.none'))
  })

  it('moves keyboard focus to the next Remove after one, not to ✕', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, friendAlertScope: 'picked' },
      dirty: false
    })
    useUiStore.setState({ settingsCategory: 'notifications' })
    withClient(<SettingsView />)
    await screen.findByText(
      msg('settings.notifications.picked.description', { vrchat: 2, chilloutvr: 1 })
    )
    fireEvent.click(
      screen.getByRole('button', { name: msg('settings.notifications.picked.showAria') })
    )
    const list = screen.getByRole('dialog', { name: msg('settings.notifications.picked.title') })
    const vrc = list.querySelector<HTMLElement>('[data-picked-platform="vrchat"]')!
    const alex = within(vrc).getByRole('button', {
      name: msg('settings.notifications.picked.removeOne', { name: 'Alex' })
    })
    alex.focus()
    fireEvent.click(alex)
    const missing = within(vrc).getByRole('button', {
      name: msg('settings.notifications.picked.removeMissing')
    })
    await waitFor(() => expect(document.activeElement).toBe(missing))
    expect(within(vrc).queryByText('Alex')).toBeNull()

    // VRChat's list empties: focus goes on to ChilloutVR's first Remove.
    fireEvent.click(missing)
    const cvr = list.querySelector<HTMLElement>('[data-picked-platform="chilloutvr"]')!
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(cvr).getByRole('button', {
          name: msg('settings.notifications.picked.removeOne', { name: 'Mika' })
        })
      )
    )
  })
})

describe('Picked friends: a Remove that fails', () => {
  it('puts keyboard focus back on that friend, not on the next one', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, friendAlertScope: 'picked' },
      dirty: false
    })
    useUiStore.setState({ settingsCategory: 'notifications' })
    withClient(<SettingsView />)
    await screen.findByText(
      msg('settings.notifications.picked.description', { vrchat: 2, chilloutvr: 1 })
    )
    fireEvent.click(
      screen.getByRole('button', { name: msg('settings.notifications.picked.showAria') })
    )
    const list = screen.getByRole('dialog', { name: msg('settings.notifications.picked.title') })
    const vrc = list.querySelector<HTMLElement>('[data-picked-platform="vrchat"]')!
    // Main keeps the pick, and its answer to the reread takes a moment.
    setAlertPick.mockResolvedValueOnce({ ok: false, reason: 'stale' })
    const read = vi.mocked(window.vrx!.getAlertPicks)
    const kept = read.getMockImplementation()!
    read.mockImplementation(async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return kept(request)
    })
    const removeAlex = msg('settings.notifications.picked.removeOne', { name: 'Alex' })
    const alex = within(vrc).getByRole('button', { name: removeAlex })
    alex.focus()
    fireEvent.click(alex)
    await waitFor(() =>
      expect(document.activeElement).toBe(within(vrc).getByRole('button', { name: removeAlex }))
    )
    // Still there once everything has settled.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(document.activeElement).toBe(within(vrc).getByRole('button', { name: removeAlex }))
  })
})

describe('Picked friends list before the roster loads', () => {
  it('shows a count and no Remove instead of calling every pick missing', async () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, friendAlertScope: 'picked' },
      dirty: false
    })
    useUiStore.setState({ settingsCategory: 'notifications' })
    const queryClient = withClient(<SettingsView />)
    act(() => queryClient.removeQueries({ queryKey: friendsQueryKey('vrchat') }))
    await screen.findByText(
      msg('settings.notifications.picked.description', { vrchat: 2, chilloutvr: 1 })
    )
    fireEvent.click(
      screen.getByRole('button', { name: msg('settings.notifications.picked.showAria') })
    )
    const vrc = document.querySelector<HTMLElement>('[data-picked-platform="vrchat"]')!
    expect(
      within(vrc).getByText(msg('settings.notifications.picked.loading', { count: 2 }))
    ).toBeTruthy()
    expect(within(vrc).queryByRole('button')).toBeNull()

    act(() => {
      queryClient.setQueryData(friendsQueryKey('vrchat'), [friend('vrchat', 'usr_alex', 'Alex')])
    })
    expect(await within(vrc).findByText('Alex')).toBeTruthy()
  })
})

describe('AlertPickRow', () => {
  it('picks one friend on their own platform', async () => {
    withClient(<AlertPickRow accounts={[friend('chilloutvr', 'cvr_new', 'Nova')]} name="Nova" />)
    const toggle = screen.getByRole('radiogroup', {
      name: msg('drawer.alerts.aria', { name: 'Nova' })
    })
    await waitFor(() =>
      expect(
        within(toggle)
          .getByRole('radio', { name: msg('settings.boolean.on') })
          .getAttribute('aria-disabled')
      ).not.toBe('true')
    )
    fireEvent.click(within(toggle).getByRole('radio', { name: msg('settings.boolean.on') }))
    await waitFor(() =>
      expect(setAlertPick).toHaveBeenCalledWith(
        expect.objectContaining({ platform: 'chilloutvr', friendIds: ['cvr_new'], picked: true })
      )
    )
    expect(
      within(toggle)
        .getByRole('radio', { name: msg('settings.boolean.on') })
        .getAttribute('aria-checked')
    ).toBe('true')
  })

  it('treats a linked person as one pick across both platforms', async () => {
    withClient(
      <AlertPickRow
        accounts={[friend('vrchat', 'usr_alex', 'Alex'), friend('chilloutvr', 'cvr_alex', 'Alex')]}
        name="Alex"
      />
    )
    const toggle = screen.getByRole('radiogroup', {
      name: msg('drawer.alerts.aria', { name: 'Alex' })
    })
    // Only the VRChat account is picked. Its alerts still fire, so the
    // person reads On, and Off stops both accounts.
    await waitFor(() =>
      expect(
        within(toggle)
          .getByRole('radio', { name: msg('settings.boolean.on') })
          .getAttribute('aria-checked')
      ).toBe('true')
    )
    fireEvent.click(within(toggle).getByRole('radio', { name: msg('settings.boolean.off') }))
    await waitFor(() => expect(stored.vrchat.has('usr_alex')).toBe(false))
    expect(stored.chilloutvr.has('cvr_alex')).toBe(false)

    fireEvent.click(within(toggle).getByRole('radio', { name: msg('settings.boolean.on') }))
    await waitFor(() => expect(stored.chilloutvr.has('cvr_alex')).toBe(true))
    expect(stored.vrchat.has('usr_alex')).toBe(true)
  })

  it('still updates the other platform when the first pick save is refused', async () => {
    setAlertPick.mockImplementationOnce(async () => ({ ok: false, reason: 'stale' }))
    withClient(
      <AlertPickRow
        accounts={[friend('vrchat', 'usr_alex', 'Alex'), friend('chilloutvr', 'cvr_alex', 'Alex')]}
        name="Alex"
      />
    )
    const toggle = screen.getByRole('radiogroup', {
      name: msg('drawer.alerts.aria', { name: 'Alex' })
    })
    await waitFor(() =>
      expect(
        within(toggle)
          .getByRole('radio', { name: msg('settings.boolean.off') })
          .getAttribute('aria-disabled')
      ).not.toBe('true')
    )
    fireEvent.click(within(toggle).getByRole('radio', { name: msg('settings.boolean.off') }))
    await screen.findByText(msg('drawer.alerts.saveFailed'))
    await waitFor(() => expect(setAlertPick).toHaveBeenCalledTimes(2))
    expect(setAlertPick).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ platform: 'chilloutvr', friendIds: ['cvr_alex'], picked: false })
    )
  })

  it('never keeps picks that main reports for a different account', async () => {
    const getAlertPicks = vi.fn(async () => ({
      friendIds: ['usr_new'],
      revision: { platformAccountId: 'someone-else', epoch: 2 }
    }))
    Object.assign(window.vrx ?? {}, { getAlertPicks })
    withClient(<AlertPickRow accounts={[friend('vrchat', 'usr_new', 'Nova')]} name="Nova" />)
    const toggle = screen.getByRole('radiogroup', {
      name: msg('drawer.alerts.aria', { name: 'Nova' })
    })
    await waitFor(() => expect(getAlertPicks).toHaveBeenCalled())
    await act(async () => {})
    const on = within(toggle).getByRole('radio', { name: msg('settings.boolean.on') })
    expect(on.getAttribute('aria-checked')).toBe('false')
    expect(on.getAttribute('aria-disabled')).toBe('true')
  })

  it('shows a plain failure line and rolls back when saving is refused', async () => {
    setAlertPick.mockResolvedValue({ ok: false, reason: 'stale' })
    withClient(<AlertPickRow accounts={[friend('vrchat', 'usr_new', 'Nova')]} name="Nova" />)
    const toggle = screen.getByRole('radiogroup', {
      name: msg('drawer.alerts.aria', { name: 'Nova' })
    })
    await waitFor(() =>
      expect(
        within(toggle)
          .getByRole('radio', { name: msg('settings.boolean.on') })
          .getAttribute('aria-disabled')
      ).not.toBe('true')
    )
    await act(async () => {
      fireEvent.click(within(toggle).getByRole('radio', { name: msg('settings.boolean.on') }))
    })
    await screen.findByText(msg('drawer.alerts.saveFailed'))
    await waitFor(() =>
      expect(
        within(toggle)
          .getByRole('radio', { name: msg('settings.boolean.off') })
          .getAttribute('aria-checked')
      ).toBe('true')
    )
  })
})

describe('FriendDrawer alerts bell', () => {
  const bell = (state: 'bellOn' | 'bellOff', name: string): HTMLElement =>
    screen.getByRole('button', { name: msg(`drawer.alerts.${state}`, { name }) })
  const withScope = (scope: 'everyone' | 'picked', alertsOn = true): void =>
    act(() =>
      useSettingsStore.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          friendAlertScope: scope,
          notifyFriendOnline: alertsOn,
          notifyFriendInGame: alertsOn
        },
        dirty: false
      })
    )

  for (const platform of ['vrchat', 'chilloutvr'] as const) {
    it(`opens the ${platform} switch from the bell only while alerts are limited to picked friends`, async () => {
      const shown = friend(platform, platform === 'vrchat' ? 'usr_x' : 'cvr_x', 'Sam')
      withScope('everyone')
      withClient(<FriendDrawer friend={shown} onClose={vi.fn()} />)
      const name = msg('drawer.alerts.aria', { name: 'Sam' })
      // Everyone can alert, so the bell reads On and the panel has no switch.
      fireEvent.click(bell('bellOn', 'Sam'))
      expect(bell('bellOn', 'Sam').getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByText(msg('drawer.alerts.everyone'))).toBeTruthy()
      expect(screen.queryByRole('radiogroup', { name })).toBeNull()

      withScope('picked')
      // Sam isn't picked yet, so the bell turns Off and the switch appears.
      const toggle = screen.getByRole('radiogroup', { name })
      expect(bell('bellOff', 'Sam')).toBeTruthy()
      const on = within(toggle).getByRole('radio', { name: msg('settings.boolean.on') })
      await waitFor(() => expect(on.getAttribute('aria-disabled')).not.toBe('true'))
      fireEvent.click(on)
      await waitFor(() => expect(bell('bellOn', 'Sam')).toBeTruthy())
      expect(stored[platform].has(shown.platformUserId)).toBe(true)
    })
  }

  it('hides the panel from assistive tech until the bell opens it', () => {
    withScope('picked')
    withClient(<FriendDrawer friend={friend('vrchat', 'usr_alex', 'Alex')} onClose={vi.fn()} />)
    const name = msg('drawer.alerts.aria', { name: 'Alex' })
    expect(screen.queryByRole('radiogroup', { name })).toBeNull()
    fireEvent.click(bell('bellOff', 'Alex'))
    expect(screen.getByRole('radiogroup', { name })).toBeTruthy()
  })

  it('reads Off when every friend alert is off, whoever is picked', async () => {
    withScope('picked', false)
    withClient(<FriendDrawer friend={friend('vrchat', 'usr_alex', 'Alex')} onClose={vi.fn()} />)
    await act(async () => {})
    fireEvent.click(bell('bellOff', 'Alex'))
    expect(screen.getByText(msg('drawer.alerts.kinds.hint'))).toBeTruthy()
    expect(
      screen
        .getByRole('checkbox', {
          name: msg('drawer.alerts.kinds.aria', {
            kind: msg('drawer.alerts.kinds.online'),
            name: 'Alex'
          })
        })
        .getAttribute('aria-checked')
    ).toBe('true')
  })

  it('reads Off when no single account of a linked person can alert', async () => {
    // Picked on VRChat, where every type is off. ChilloutVR is not picked.
    Object.assign(window.vrx ?? {}, {
      getAlertPicks: vi.fn(async ({ platform }: { platform: Platform }) => ({
        friendIds: platform === 'vrchat' ? ['usr_x'] : [],
        bypassFriendIds: [],
        optOuts: platform === 'vrchat' ? { usr_x: ['online', 'in-game', 'offline'] } : {},
        revision: { platformAccountId: `${platform}-me`, epoch: 1 }
      }))
    })
    withScope('picked')
    withClient(
      <FriendAlertBell
        accounts={[friend('vrchat', 'usr_x', 'Sam'), friend('chilloutvr', 'cvr_x', 'Sam')]}
        name="Sam"
        drawerOpen
        onLeave={vi.fn()}
      />
    )
    const pick = await screen.findByRole('radiogroup', {
      name: msg('drawer.alerts.aria', { name: 'Sam' }),
      hidden: true
    })
    await waitFor(() =>
      expect(
        within(pick)
          .getByRole('radio', { name: msg('settings.boolean.on'), hidden: true })
          .getAttribute('aria-checked')
      ).toBe('true')
    )
    expect(bell('bellOff', 'Sam')).toBeTruthy()
  })

  it('turns Comes online off for this friend', async () => {
    const setFriendAlert = vi.fn(async () => ({ ok: true as const }))
    Object.assign(window.vrx ?? {}, { setFriendAlert })
    withScope('picked')
    withClient(<FriendDrawer friend={friend('vrchat', 'usr_alex', 'Alex')} onClose={vi.fn()} />)
    await waitFor(() => expect(bell('bellOn', 'Alex')).toBeTruthy())
    fireEvent.click(bell('bellOn', 'Alex'))
    const online = screen.getByRole('checkbox', {
      name: msg('drawer.alerts.kinds.aria', {
        kind: msg('drawer.alerts.kinds.online'),
        name: 'Alex'
      })
    })
    await waitFor(() => expect(online.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(online)
    await waitFor(() =>
      expect(setFriendAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'vrchat',
          friendIds: ['usr_alex'],
          kind: 'type',
          type: 'online',
          enabled: false
        })
      )
    )
  })

  it('keeps the keyboard on a type while it saves, and takes no second press', async () => {
    let answer: (result: { ok: true }) => void = () => undefined
    const setFriendAlert = vi.fn(() => new Promise<{ ok: true }>((resolve) => (answer = resolve)))
    Object.assign(window.vrx ?? {}, { setFriendAlert })
    withScope('everyone')
    withClient(<FriendDrawer friend={friend('vrchat', 'usr_alex', 'Alex')} onClose={vi.fn()} />)
    fireEvent.click(bell('bellOn', 'Alex'))
    const online = screen.getByRole('checkbox', {
      name: msg('drawer.alerts.kinds.aria', {
        kind: msg('drawer.alerts.kinds.online'),
        name: 'Alex'
      })
    })
    await waitFor(() => expect(online.getAttribute('aria-disabled')).toBe('false'))
    online.focus()
    fireEvent.click(online)
    await waitFor(() => expect(online.getAttribute('aria-disabled')).toBe('true'))
    // A disabled button would have lost its place.
    expect(online.hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(online)
    fireEvent.click(online)
    await act(async () => answer({ ok: true }))
    expect(setFriendAlert).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed save on the friend it belongs to', async () => {
    const setFriendAlert = vi.fn(async () => ({ ok: false as const, reason: 'stale' as const }))
    Object.assign(window.vrx ?? {}, { setFriendAlert })
    withScope('everyone')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const panel = (id: string, name: string): React.JSX.Element => (
      <QueryClientProvider client={client}>
        <FriendAlertBell
          accounts={[friend('vrchat', id, name)]}
          name={name}
          drawerOpen
          onLeave={() => undefined}
        />
      </QueryClientProvider>
    )
    const { rerender } = render(panel('usr_alex', 'Alex'))
    fireEvent.click(bell('bellOn', 'Alex'))
    const online = screen.getByRole('checkbox', {
      name: msg('drawer.alerts.kinds.aria', {
        kind: msg('drawer.alerts.kinds.online'),
        name: 'Alex'
      })
    })
    await waitFor(() => expect(online.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(online)
    await screen.findByText(msg('drawer.alerts.saveFailed'))

    rerender(panel('usr_bea', 'Bea'))
    fireEvent.click(bell('bellOn', 'Bea'))
    expect(screen.queryByText(msg('drawer.alerts.saveFailed'))).toBeNull()
  })

  it('saves the other platform after the first alert save is refused', async () => {
    const setFriendAlert = vi.fn(async ({ platform }: { platform: Platform }) =>
      platform === 'vrchat'
        ? { ok: false as const, reason: 'stale' as const }
        : { ok: true as const }
    )
    Object.assign(window.vrx ?? {}, { setFriendAlert })
    withScope('everyone')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <FriendAlertBell
          accounts={[
            friend('vrchat', 'usr_alex', 'Alex'),
            friend('chilloutvr', 'cvr_alex', 'Alex')
          ]}
          name="Alex"
          drawerOpen
          onLeave={() => undefined}
        />
      </QueryClientProvider>
    )
    fireEvent.click(bell('bellOn', 'Alex'))
    const online = screen.getByRole('checkbox', {
      name: msg('drawer.alerts.kinds.aria', {
        kind: msg('drawer.alerts.kinds.online'),
        name: 'Alex'
      })
    })
    await waitFor(() => expect(online.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(online)
    await screen.findByText(msg('drawer.alerts.saveFailed'))
    await waitFor(() =>
      expect(setFriendAlert.mock.calls.map((call) => call[0].platform)).toEqual([
        'vrchat',
        'chilloutvr'
      ])
    )
  })

  it('folds on Esc without closing the drawer, then Esc closes the drawer', () => {
    const onClose = vi.fn()
    withClient(<FriendDrawer friend={friend('chilloutvr', 'cvr_mika', 'Mika')} onClose={onClose} />)
    const button = bell('bellOff', 'Mika')
    fireEvent.click(button)
    fireEvent.keyDown(screen.getByText(msg('drawer.alerts.kinds.hint')), { key: 'Escape' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('folds on a press outside the bell and its panel', () => {
    withClient(<FriendDrawer friend={friend('vrchat', 'usr_alex', 'Alex')} onClose={vi.fn()} />)
    const button = bell('bellOff', 'Alex')
    fireEvent.click(button)
    fireEvent.pointerDown(screen.getByText(msg('drawer.alerts.heading')))
    expect(button.getAttribute('aria-expanded')).toBe('true')
    fireEvent.pointerDown(screen.getByRole('button', { name: msg('drawer.close') }))
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('takes Alert settings to Settings → Notifications', () => {
    withClient(<FriendDrawer friend={friend('vrchat', 'usr_alex', 'Alex')} onClose={vi.fn()} />)
    fireEvent.click(bell('bellOff', 'Alex'))
    fireEvent.click(screen.getByRole('button', { name: msg('drawer.alerts.settings') }))
    expect(useUiStore.getState().activeTab).toBe('settings')
    expect(useUiStore.getState().settingsCategory).toBe('notifications')
  })
})
