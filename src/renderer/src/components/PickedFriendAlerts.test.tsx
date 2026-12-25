// @vitest-environment jsdom
/**
 * Alerts for picked friends: the Settings scope control, the review list
 * behind Show, and the details panel bell with its "Alert me about this
 * friend" switch. Both platforms get the same controls.
 */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
  type RenderResult
} from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlertChoice, AlertPicks } from '@shared/alertPicks'
import type { IpcInvoke } from '@shared/ipc'
import type { AccountRef, AccountSaveResult, Friend, Platform } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { translate as msg } from '../i18n/translate'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { friendsQueryKey } from '../queries/friends'
import SettingsView from './SettingsView'
import FriendDrawer from './FriendDrawer'
import FriendAlertBell from './FriendAlertBell'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'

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
    trustRank: null
  } as Friend
}

const ALEX = friend('vrchat', 'usr_alex', 'Alex')
const ALEX_CVR = friend('chilloutvr', 'cvr_alex', 'Alex')
const NOVA = friend('chilloutvr', 'cvr_new', 'Nova')

type SetRequest = IpcInvoke['set-alert-pick']['req']

/** What main has saved. */
let stored: Record<Platform, AlertPicks>
let client: QueryClient
const setAlertPick = vi.fn<(request: SetRequest) => Promise<AccountSaveResult>>()
const getAlertPicks = vi.fn<(account: AccountRef) => Promise<AlertPicks | null>>()

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (): void {
    this.removeAttribute('open')
  }
  stored = {
    vrchat: { picked: ['usr_alex', 'usr_gone'], bypass: [], off: {} },
    chilloutvr: { picked: ['cvr_mika'], bypass: [], off: {} }
  }
  setAlertPick.mockReset()
  setAlertPick.mockImplementation(async ({ platform, friendIds, choice, on }) => {
    const list = stored[platform]
    if (choice === 'picked' || choice === 'bypass') {
      const others = list[choice].filter((id) => !friendIds.includes(id))
      list[choice] = on ? [...others, ...friendIds] : others
    } else {
      for (const id of friendIds) {
        const others = (list.off[id] ?? []).filter((kind) => kind !== choice)
        list.off[id] = on ? others : [...others, choice]
      }
    }
    return { ok: true }
  })
  getAlertPicks.mockReset()
  getAlertPicks.mockImplementation(async ({ platform }) => structuredClone(stored[platform]))
  window.vrx = stubBridge({ getAlertPicks, setAlertPick, getAvatar: vi.fn(async () => null) })
  client = newClient()
  client.setQueryData(friendsQueryKey('vrchat'), [ALEX])
  client.setQueryData(friendsQueryKey('chilloutvr'), [friend('chilloutvr', 'cvr_mika', 'Mika')])
})

afterEach(() => {
  cleanup()
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, unsaved: null })
  useUiStore.setState({ settingsCategory: 'appearance', activeTab: 'dashboard' })
})

const withScope = (scope: 'everyone' | 'picked', alertsOn = true): void =>
  act(() =>
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        friendAlertScope: scope,
        notifyFriendOnline: alertsOn,
        notifyFriendInGame: alertsOn
      },
      unsaved: null
    })
  )

describe('Settings → Notifications: who alerts you', () => {
  const removeButton = (name: string): string =>
    msg('settings.notifications.picked.removeOne', { name })

  /** Settings → Notifications with the list behind Show open. */
  async function openList(): Promise<Record<Platform, HTMLElement>> {
    withScope('picked')
    useUiStore.setState({ settingsCategory: 'notifications' })
    render(<SettingsView />, client)
    await screen.findByText(
      msg('settings.notifications.picked.description', { vrchat: 2, chilloutvr: 1 })
    )
    fireEvent.click(
      screen.getByRole('button', { name: msg('settings.notifications.picked.showAria') })
    )
    const list = screen.getByRole('dialog', { name: msg('settings.notifications.picked.title') })
    const section = (platform: Platform): HTMLElement =>
      list.querySelector<HTMLElement>(`[data-picked-platform="${platform}"]`)!
    return { vrchat: section('vrchat'), chilloutvr: section('chilloutvr') }
  }

  it('defaults to everyone with the picked list folded away', () => {
    useUiStore.setState({ settingsCategory: 'notifications' })
    render(<SettingsView />, client)
    const scope = screen.getByRole('radiogroup', {
      name: msg('settings.notifications.scope.label')
    })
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
    const list = await openList()
    const vrc = within(list.vrchat)
    const cvr = within(list.chilloutvr)
    expect(vrc.getByText('VRChat')).toBeTruthy()
    expect(vrc.getByText('Alex')).toBeTruthy()
    expect(vrc.getByText(msg('settings.notifications.picked.notInList', { count: 1 }))).toBeTruthy()
    expect(cvr.getByText('ChilloutVR')).toBeTruthy()
    expect(cvr.getByText('Mika')).toBeTruthy()

    fireEvent.click(cvr.getByRole('button', { name: removeButton('Mika') }))
    await waitFor(() =>
      expect(setAlertPick).toHaveBeenCalledWith({
        platform: 'chilloutvr',
        accountId: 'chilloutvr-me',
        friendIds: ['cvr_mika'],
        choice: 'picked',
        on: false
      })
    )
    await cvr.findByText(msg('settings.notifications.picked.none'))
  })

  it('moves keyboard focus to the next Remove after one, not to ✕', async () => {
    const list = await openList()
    const vrc = within(list.vrchat)
    const alex = vrc.getByRole('button', { name: removeButton('Alex') })
    alex.focus()
    fireEvent.click(alex)
    const missing = vrc.getByRole('button', {
      name: msg('settings.notifications.picked.removeMissing')
    })
    await waitFor(() => expect(document.activeElement).toBe(missing))
    expect(vrc.queryByText('Alex')).toBeNull()

    // VRChat's list empties: focus goes on to ChilloutVR's first Remove.
    fireEvent.click(missing)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(list.chilloutvr).getByRole('button', { name: removeButton('Mika') })
      )
    )
  })

  it('keeps keyboard focus on a friend whose Remove failed', async () => {
    const vrc = within((await openList()).vrchat)
    // Main keeps the pick, and its answer to the reread takes a moment.
    setAlertPick.mockResolvedValueOnce({ ok: false, reason: 'stale' })
    getAlertPicks.mockImplementation(async ({ platform }) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return structuredClone(stored[platform])
    })
    const alex = vrc.getByRole('button', { name: removeButton('Alex') })
    alex.focus()
    fireEvent.click(alex)
    await screen.findByText(msg('common.saveFailed'))
    // Still there once everything has settled.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(document.activeElement).toBe(vrc.getByRole('button', { name: removeButton('Alex') }))
  })

  it('shows a count and no Remove before the roster loads', async () => {
    client.removeQueries({ queryKey: friendsQueryKey('vrchat') })
    const vrc = within((await openList()).vrchat)
    expect(vrc.getByText(msg('settings.notifications.picked.loading', { count: 2 }))).toBeTruthy()
    expect(vrc.queryByRole('button')).toBeNull()

    act(() => void client.setQueryData(friendsQueryKey('vrchat'), [ALEX]))
    expect(await vrc.findByText('Alex')).toBeTruthy()
  })
})

const bell = (state: 'bellOn' | 'bellOff', name: string): HTMLElement =>
  screen.getByRole('button', { name: msg(`drawer.alerts.${state}`, { name }) })

function Bell({ accounts }: { accounts: Friend[] }): React.JSX.Element {
  const name = accounts[0]!.displayName
  return <FriendAlertBell accounts={accounts} name={name} drawerOpen onLeave={vi.fn()} />
}

/** The bell's panel for these accounts, open and ready to change. */
async function openBell(...accounts: Friend[]): Promise<RenderResult> {
  const view = render(<Bell accounts={accounts} />, client)
  fireEvent.click(screen.getByRole('button', { name: /alert/i }))
  await waitFor(() => expect(online().getAttribute('aria-disabled')).toBe('false'))
  return view
}

/** One of a switch's two options, by the switch's own label. */
function option(label: 'picked' | 'bypass', side: 'on' | 'off', name = 'Alex'): HTMLElement {
  const key = label === 'picked' ? 'drawer.alerts.aria' : 'drawer.alerts.bypass.aria'
  return within(screen.getByRole('radiogroup', { name: msg(key, { name }) })).getByRole('radio', {
    name: msg(`common.${side}`)
  })
}
const isChosen = (radio: HTMLElement): boolean => radio.getAttribute('aria-checked') === 'true'
const online = (): HTMLElement =>
  screen.getByRole('checkbox', { name: new RegExp(`^${msg('drawer.alerts.kinds.online')}`) })
const sent = (): [Platform, string[], AlertChoice, boolean][] =>
  setAlertPick.mock.calls.map(([{ platform, friendIds, choice, on }]) => [
    platform,
    friendIds,
    choice,
    on
  ])

describe('the alerts of one friend', () => {
  it('changes the pick, the bypass and each kind on the friend’s own platform', async () => {
    withScope('picked')
    await openBell(NOVA)
    expect(isChosen(option('picked', 'off', 'Nova'))).toBe(true)
    fireEvent.click(option('picked', 'on', 'Nova'))
    await waitFor(() => expect(isChosen(option('picked', 'on', 'Nova'))).toBe(true))
    expect(bell('bellOn', 'Nova')).toBeTruthy()

    fireEvent.click(option('bypass', 'on', 'Nova'))
    await waitFor(() => expect(isChosen(option('bypass', 'on', 'Nova'))).toBe(true))

    fireEvent.click(online())
    await waitFor(() => expect(online().getAttribute('aria-checked')).toBe('false'))
    fireEvent.click(online())
    await waitFor(() => expect(online().getAttribute('aria-checked')).toBe('true'))

    expect(setAlertPick.mock.calls[0]![0]).toEqual({
      platform: 'chilloutvr',
      accountId: 'chilloutvr-me',
      friendIds: ['cvr_new'],
      choice: 'picked',
      on: true
    })
    expect(sent().slice(1)).toEqual([
      ['chilloutvr', ['cvr_new'], 'bypass', true],
      ['chilloutvr', ['cvr_new'], 'online', false],
      ['chilloutvr', ['cvr_new'], 'online', true]
    ])
  })

  it('treats a linked person as one across both platforms', async () => {
    withScope('picked')
    await openBell(ALEX, ALEX_CVR)
    // Only the VRChat account is picked. Its alerts still fire, so the
    // person reads On, and Off stops both accounts.
    expect(isChosen(option('picked', 'on'))).toBe(true)
    fireEvent.click(option('picked', 'off'))
    await waitFor(() => expect(isChosen(option('picked', 'off'))).toBe(true))
    fireEvent.click(option('picked', 'on'))
    await waitFor(() => expect(isChosen(option('picked', 'on'))).toBe(true))
    expect(sent()).toEqual([
      ['vrchat', ['usr_alex'], 'picked', false],
      ['chilloutvr', ['cvr_alex'], 'picked', false],
      ['vrchat', ['usr_alex'], 'picked', true],
      ['chilloutvr', ['cvr_alex'], 'picked', true]
    ])
  })

  it('saves the other platform when one refuses, and shows what each kept', async () => {
    withScope('picked')
    setAlertPick.mockResolvedValueOnce({ ok: false, reason: 'stale' })
    await openBell(ALEX, ALEX_CVR)
    fireEvent.click(option('picked', 'off'))
    await screen.findByText(msg('common.saveFailed'))
    expect(sent().map(([platform]) => platform)).toEqual(['vrchat', 'chilloutvr'])
    // VRChat still has its pick.
    expect(isChosen(option('picked', 'on'))).toBe(true)

    fireEvent.click(option('picked', 'off'))
    await waitFor(() => expect(isChosen(option('picked', 'off'))).toBe(true))
    expect(screen.queryByText(msg('common.saveFailed'))).toBeNull()
  })

  it('says when the list is full', async () => {
    withScope('picked')
    setAlertPick.mockResolvedValueOnce({ ok: false, reason: 'full' })
    await openBell(NOVA)
    fireEvent.click(option('picked', 'on', 'Nova'))
    expect((await screen.findByRole('alert')).textContent).toBe(msg('drawer.alerts.full'))
  })

  it('takes no change while main does not know the account', async () => {
    withScope('picked')
    getAlertPicks.mockResolvedValue(null)
    render(<Bell accounts={[ALEX]} />, client)
    fireEvent.click(bell('bellOff', 'Alex'))
    await waitFor(() => expect(getAlertPicks).toHaveBeenCalled())
    await act(async () => undefined)
    expect(isChosen(option('picked', 'on'))).toBe(false)
    expect(option('picked', 'on').getAttribute('aria-disabled')).toBe('true')
    expect(online().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(online())
    expect(setAlertPick).not.toHaveBeenCalled()
  })

  it('keeps the keyboard on a kind while it saves, and takes no second press', async () => {
    let answer: (result: AccountSaveResult) => void = () => undefined
    setAlertPick.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    withScope('everyone')
    await openBell(ALEX)
    online().focus()
    fireEvent.click(online())
    await waitFor(() => expect(online().getAttribute('aria-disabled')).toBe('true'))
    // A disabled button would have lost its place.
    expect(online().hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(online())
    fireEvent.click(online())
    await act(async () => answer({ ok: true }))
    expect(setAlertPick).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed save on the friend it belongs to', async () => {
    setAlertPick.mockResolvedValue({ ok: false, reason: 'stale' })
    withScope('everyone')
    const view = await openBell(ALEX)
    fireEvent.click(online())
    await screen.findByText(msg('common.saveFailed'))

    view.rerender(<Bell accounts={[friend('vrchat', 'usr_bea', 'Bea')]} />)
    expect(screen.queryByText(msg('common.saveFailed'))).toBeNull()
  })
})

describe('FriendDrawer alerts bell', () => {
  for (const platform of ['vrchat', 'chilloutvr'] as const) {
    it(`opens the ${platform} switch from the bell only while alerts are limited to picked friends`, async () => {
      const shown = friend(platform, platform === 'vrchat' ? 'usr_x' : 'cvr_x', 'Sam')
      withScope('everyone')
      render(<FriendDrawer friend={shown} onClose={vi.fn()} />, client)
      const name = msg('drawer.alerts.aria', { name: 'Sam' })
      // Everyone can alert, so the bell reads On and the panel has no switch.
      fireEvent.click(bell('bellOn', 'Sam'))
      expect(bell('bellOn', 'Sam').getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByText(msg('drawer.alerts.everyone'))).toBeTruthy()
      expect(screen.queryByRole('radiogroup', { name })).toBeNull()

      withScope('picked')
      // Sam isn't picked yet, so the bell turns Off and the switch appears.
      expect(bell('bellOff', 'Sam')).toBeTruthy()
      const on = option('picked', 'on', 'Sam')
      await waitFor(() => expect(on.getAttribute('aria-disabled')).not.toBe('true'))
      fireEvent.click(on)
      await waitFor(() => expect(bell('bellOn', 'Sam')).toBeTruthy())
      expect(stored[platform].picked).toContain(shown.platformUserId)
    })
  }

  it('hides the panel from assistive tech until the bell opens it', () => {
    withScope('picked')
    render(<FriendDrawer friend={ALEX} onClose={vi.fn()} />, client)
    const name = msg('drawer.alerts.aria', { name: 'Alex' })
    expect(screen.queryByRole('radiogroup', { name })).toBeNull()
    fireEvent.click(bell('bellOff', 'Alex'))
    expect(screen.getByRole('radiogroup', { name })).toBeTruthy()
  })

  it('reads Off when every friend alert is off, whoever is picked', async () => {
    withScope('picked', false)
    await openBell(ALEX)
    expect(bell('bellOff', 'Alex')).toBeTruthy()
    expect(screen.getByText(msg('drawer.alerts.kinds.hint'))).toBeTruthy()
    expect(online().getAttribute('aria-checked')).toBe('true')
  })

  it('reads Off when no single account of a linked person can alert', async () => {
    // Picked on VRChat, where every kind is off. ChilloutVR is not picked.
    stored.vrchat.off = { usr_alex: ['online', 'in-game', 'offline'] }
    withScope('picked')
    await openBell(ALEX, ALEX_CVR)
    expect(isChosen(option('picked', 'on'))).toBe(true)
    expect(bell('bellOff', 'Alex')).toBeTruthy()
  })

  it('folds on Esc without closing the drawer, then Esc closes the drawer', () => {
    const onClose = vi.fn()
    withScope('picked')
    render(<FriendDrawer friend={NOVA} onClose={onClose} />, client)
    const button = bell('bellOff', 'Nova')
    fireEvent.click(button)
    fireEvent.keyDown(screen.getByText(msg('drawer.alerts.kinds.hint')), { key: 'Escape' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('folds on a press outside the bell and its panel', () => {
    withScope('picked')
    render(<FriendDrawer friend={NOVA} onClose={vi.fn()} />, client)
    const button = bell('bellOff', 'Nova')
    fireEvent.click(button)
    fireEvent.pointerDown(screen.getByText(msg('drawer.alerts.heading')))
    expect(button.getAttribute('aria-expanded')).toBe('true')
    fireEvent.pointerDown(screen.getByRole('button', { name: msg('drawer.close') }))
    expect(button.getAttribute('aria-expanded')).toBe('false')
  })

  it('takes Alert settings to Settings → Notifications', () => {
    withScope('picked')
    render(<FriendDrawer friend={NOVA} onClose={vi.fn()} />, client)
    fireEvent.click(bell('bellOff', 'Nova'))
    fireEvent.click(screen.getByRole('button', { name: msg('drawer.alerts.settings') }))
    expect(useUiStore.getState().activeTab).toBe('settings')
    expect(useUiStore.getState().settingsCategory).toBe('notifications')
  })
})
