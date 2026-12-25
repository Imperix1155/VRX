// @vitest-environment jsdom
/**
 * Activity page (owner, 2026-10-27): friends coming online, joining worlds and
 * going offline, newest first, with the same row on both platforms.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ActivityEntry, ActivityListRequest } from '@shared/activity'
import { HISTORY_LIST_STEP, SEARCH_DEBOUNCE_MS } from '@shared/constants'
import { DEFAULT_SETTINGS } from '@shared/settings'
import i18n from '../i18n'
import { translate as msg } from '../i18n/translate'
import { subscribeHistory } from '../queries/history'
import { useSettingsStore } from '../stores/settings'
import { useFriendsStore } from '../stores/friends'
import { useUiStore } from '../stores/ui'
import { useProfileSelection } from '../stores/profileSelection'
import { fullFriend } from '../test-utils/friendFixture'
import { activityListOf } from '../test-utils/historyFixture'
import { activityDateBounds } from '../utils/activityRange'
import ActivityView from './ActivityView'
import { stubBridge } from '../test-utils/stubBridge'

const useFriendsMock = vi.hoisted(() => vi.fn())
const authState = vi.hoisted(() => ({ value: 'authenticated', pending: false }))
vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: useFriendsMock
}))
vi.mock('../hooks/useAvatar', () => ({ useAvatar: () => null }))
vi.mock('../queries/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/auth')>()),
  useAuthStatus: (platform: 'vrchat' | 'chilloutvr') =>
    authState.pending
      ? { data: undefined, isSuccess: false, isFetching: true, isPending: true }
      : {
          data: { platform, state: authState.value, accountId: null, displayName: null },
          isSuccess: true,
          isFetching: false,
          isPending: false
        }
}))

// jsdom has no ResizeObserver; the segmented control's bubble hook needs one.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
)

const alice = fullFriend('Alice', 'vrchat')
const kai = fullFriend('Kai', 'chilloutvr')
const now = Date.now()

const kaiOffline: ActivityEntry = {
  id: 4,
  kind: 'offline',
  platform: 'chilloutvr',
  platformUserId: kai.platformUserId,
  displayName: 'Kai',
  worldName: null,
  at: now - 1_000
}
const aliceInMarket: ActivityEntry = {
  id: 3,
  kind: 'world',
  platform: 'vrchat',
  platformUserId: alice.platformUserId,
  displayName: 'Alice',
  worldName: 'Night Market',
  at: now - 2_000
}
const entries: ActivityEntry[] = [
  kaiOffline,
  aliceInMarket,
  {
    id: 2,
    kind: 'online',
    platform: 'chilloutvr',
    platformUserId: kai.platformUserId,
    displayName: 'Kai',
    worldName: 'Sunset Bay (#42)',
    at: now - 3_000
  },
  {
    id: 1,
    kind: 'online',
    platform: 'vrchat',
    platformUserId: 'usr_gone',
    displayName: 'Former Friend',
    worldName: null,
    at: now - 4_000
  }
]

/** Main: what it has saved, and its notice that this changed. */
let saved: ActivityEntry[]
let notify: () => void
function saveInMain(rows: ActivityEntry[]): void {
  saved = rows
  act(() => notify())
}
const getActivity = vi.fn((request: ActivityListRequest) =>
  Promise.resolve(activityListOf(saved, request))
)
const clearActivity = vi.fn((scope: Pick<ActivityListRequest, 'platforms' | 'filter'>) => {
  const cleared = activityListOf(saved, { ...scope, count: Infinity }).rows
  saveInMain(saved.filter((entry) => !cleared.includes(entry)))
  return Promise.resolve()
})
/** Everything on both platforms, as the page asks for it when it opens. */
const everything: ActivityListRequest = {
  platforms: ['vrchat', 'chilloutvr'],
  filter: 'all',
  query: { text: '' },
  count: HISTORY_LIST_STEP
}
/** Nothing saved: the list lasts until VRX closes, and Clear acts at once. */
const SESSION_ONLY = { ...DEFAULT_SETTINGS, activityKeepFor: 'session' as const }

/** Open the page on what main has saved, up to its first answer. */
async function openView(rows: ActivityEntry[] = entries): Promise<{ rerender: () => void }> {
  saved = rows
  const client = new QueryClient()
  const tree = (): React.JSX.Element => (
    <QueryClientProvider client={client}>
      <ActivityView />
    </QueryClientProvider>
  )
  const view = render(tree())
  subscribeHistory(client)
  if (!authState.pending) {
    await waitFor(() => expect(screen.queryByText(msg('activity.loading'))).toBeNull())
  }
  return { rerender: () => view.rerender(tree()) }
}

const rowTexts = (): string[] =>
  screen.queryAllByRole('listitem').map((item) => item.textContent ?? '')
const button = (key: string): HTMLElement => screen.getByRole('button', { name: msg(key) })
const keepButton = (choice: string): HTMLElement =>
  screen.getByRole('button', {
    name: msg('activity.keep.buttonAria', { choice: msg(`activity.keep.options.${choice}`) })
  })
const searchField = (): HTMLElement =>
  screen.getByRole('textbox', { name: msg('activity.search.aria') })
const joined = (world: string): string => msg('activity.joined', { world })

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (): void {
    this.removeAttribute('open')
  }
  useFriendsMock.mockImplementation((platform: string) => ({
    data: platform === 'vrchat' ? [alice] : [kai],
    isPending: false
  }))
  window.vrx = stubBridge({
    getActivity,
    clearActivity,
    onHistoryChanged: (callback: () => void) => {
      notify = callback
      return () => undefined
    },
    onIdentityBoundary: () => () => undefined
  })
})

afterEach(() => {
  cleanup()
  useFriendsMock.mockReset()
  getActivity.mockClear()
  clearActivity.mockClear()
  authState.value = 'authenticated'
  authState.pending = false
  useFriendsStore.setState({ platformFilter: 'all' })
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, unsaved: null, saveError: false })
  useUiStore.setState({ activeTab: 'activity' })
  useProfileSelection.setState({ target: null })
})

describe('ActivityView', () => {
  it('lists both platforms newest first, in words, with each platform named', async () => {
    await openView()
    expect(getActivity).toHaveBeenCalledExactlyOnceWith(everything)
    const rows = rowTexts()
    expect(rows).toHaveLength(4)
    expect(rows[0]).toContain('Kai')
    expect(rows[0]).toContain(msg('activity.offline'))
    expect(rows[0]).toContain('ChilloutVR')
    expect(rows[1]).toContain(joined('Night Market'))
    expect(rows[1]).toContain('VRChat')
    // ChilloutVR's "(#…)" instance tag is trimmed from the world name.
    expect(rows[2]).toContain(msg('activity.onlineIn', { world: 'Sunset Bay' }))
    expect(rows[3]).toContain(msg('activity.online'))
    // Everything saved is listed.
    expect(screen.queryByRole('button', { name: msg('activity.showOlder') })).toBeNull()
  })

  it('keeps the full world name on hover, a "(#…)" tag included (owner rule VRX-199)', async () => {
    await openView()
    const line = screen.getByText(msg('activity.onlineIn', { world: 'Sunset Bay' }))
    expect(line.getAttribute('title')).toBe('Sunset Bay (#42)')
  })

  it("names each row's platform when it is read out, in the language's own punctuation", async () => {
    const aliceCvr = fullFriend('Alice', 'chilloutvr')
    useFriendsMock.mockImplementation((platform: string) => ({
      data: platform === 'vrchat' ? [alice] : [kai, aliceCvr],
      isPending: false
    }))
    const both: ActivityEntry[] = (['chilloutvr', 'vrchat'] as const).map((platform, index) => ({
      id: 11 - index,
      kind: 'online',
      platform,
      platformUserId: platform === 'vrchat' ? alice.platformUserId : aliceCvr.platformUserId,
      displayName: 'Alice',
      worldName: null,
      at: now - 1_000 * (index + 1)
    }))
    await openView(both)
    const [cvrRow, vrcRow] = screen.getAllByRole('button', { name: /^Alice, / })
    // One person's two rows no longer sound the same: each says its platform.
    expect(cvrRow!.getAttribute('aria-label')).toContain('ChilloutVR')
    expect(vrcRow!.getAttribute('aria-label')).toContain('VRChat')
    expect(cvrRow!.getAttribute('aria-label')).not.toBe(vrcRow!.getAttribute('aria-label'))

    await act(() => i18n.changeLanguage('ja'))
    try {
      const label = screen
        .getAllByRole('button', { name: /^Alice、/ })[0]!
        .getAttribute('aria-label')
      // Japanese joins the parts with its own marks, not ", " and ". ".
      expect(label).not.toMatch(/, |\. /)
      expect(label).toContain('ChilloutVR')
    } finally {
      await act(() => i18n.changeLanguage('en'))
    }
  })

  it('tints each entry with its own platform, the same recipe on both', async () => {
    await openView()
    const items = screen.getAllByRole('listitem')
    expect(items.map((item) => item.className)).toEqual([
      'platform-row platform-row--chilloutvr',
      'platform-row platform-row--vrchat',
      'platform-row platform-row--chilloutvr',
      'platform-row platform-row--vrchat'
    ])
    // Both pills fill the same fixed column, so they are the same size.
    for (const item of items) {
      expect(item.querySelector('[data-platform-pill]')?.classList).toContain('w-full')
    }
  })

  it('filters by kind through the saved Show setting', async () => {
    await openView()
    const show = screen.getByRole('radiogroup', { name: msg('activity.filterAria') })
    fireEvent.click(within(show).getByRole('radio', { name: msg('activity.kinds.online') }))
    expect(useSettingsStore.getState().settings.activityFilter).toBe('online')
    await waitFor(() => expect(rowTexts()).toHaveLength(2))

    fireEvent.click(within(show).getByRole('radio', { name: msg('activity.kinds.world') }))
    await waitFor(() => expect(rowTexts()).toEqual([expect.stringContaining('Night Market')]))
  })

  it('follows the platform filter', async () => {
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    await openView()
    expect(getActivity).toHaveBeenCalledExactlyOnceWith({
      ...everything,
      platforms: ['chilloutvr']
    })
    const rows = rowTexts()
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toContain('ChilloutVR')
  })

  it('opens a friend on the Friends page, and leaves a removed friend as plain text', async () => {
    await openView()
    const items = screen.getAllByRole('listitem')
    expect(within(items[3]!).queryByRole('button')).toBeNull()

    fireEvent.click(within(items[1]!).getByRole('button'))
    expect(useUiStore.getState().activeTab).toBe('friends')
    expect(useProfileSelection.getState().target).toEqual({
      kind: 'account',
      account: { platform: 'vrchat', friendId: alice.platformUserId },
      personId: null
    })
  })

  it('shows a short empty state, and a different line when only the filter hides rows', async () => {
    await openView([])
    expect(screen.getByText(msg('activity.emptyHeading'))).toBeTruthy()
    // The hint wraps into even lines, never leaving one word alone.
    expect(screen.getByText(msg('activity.emptyHint')).className).toContain('text-balance')
    expect(button('activity.clearAria').getAttribute('aria-disabled')).toBe('true')
    cleanup()

    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, activityFilter: 'world' } })
    await openView([kaiOffline])
    expect(screen.getByText(msg('activity.filteredEmpty'))).toBeTruthy()
    // Nothing on screen, so there is nothing for Clear to take away.
    expect(button('activity.clearAria').getAttribute('aria-disabled')).toBe('true')
  })

  it('says it is loading, never "No activity yet", until the list is read after the sign-in check', async () => {
    // Launch: main does not know yet whose activity to bring back, so it
    // answers with nothing. It has the saved rows once it knows.
    authState.pending = true
    const view = await openView([])
    await waitFor(() => expect(getActivity).toHaveBeenCalled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(screen.getByText(msg('activity.loading'))).toBeTruthy()
    expect(screen.queryByText(msg('activity.emptyHeading'))).toBeNull()

    authState.pending = false
    saved = entries
    view.rerender()
    expect(screen.queryByText(msg('activity.emptyHeading'))).toBeNull()
    await waitFor(() => expect(rowTexts()).toHaveLength(4))
  })

  it('shows "No activity yet" once the list read after the sign-in check is empty', async () => {
    authState.pending = true
    const view = await openView([])
    expect(screen.queryByText(msg('activity.emptyHeading'))).toBeNull()
    authState.pending = false
    view.rerender()
    expect(await screen.findByText(msg('activity.emptyHeading'))).toBeTruthy()
  })

  it('offers Retry when the list cannot be read', async () => {
    getActivity.mockRejectedValueOnce(new Error('no answer'))
    await openView()
    expect(screen.getByText(msg('activity.error'))).toBeTruthy()
    expect(rowTexts()).toHaveLength(0)
    fireEvent.click(button('common.retry'))
    await waitFor(() => expect(rowTexts()).toHaveLength(4))
  })

  it('shows older rows by asking for more of the same list, and keeps them when something happens', async () => {
    const all: ActivityEntry[] = Array.from({ length: HISTORY_LIST_STEP + 1 }, (_, index) => ({
      ...aliceInMarket,
      id: 1_000 - index,
      worldName: index === HISTORY_LIST_STEP ? 'Oldest Lounge' : null,
      at: now - index * 1_000
    }))
    await openView(all)
    expect(document.querySelectorAll('li')).toHaveLength(HISTORY_LIST_STEP)
    fireEvent.click(button('activity.showOlder'))
    expect(await screen.findByText(joined('Oldest Lounge'))).toBeTruthy()
    expect(getActivity).toHaveBeenLastCalledWith({ ...everything, count: 2 * HISTORY_LIST_STEP })
    // Nothing older is left: the button goes away.
    expect(screen.queryByText(msg('activity.showOlder'))).toBeNull()

    saveInMain([{ ...kaiOffline, id: 1_001, at: now + 1_000 }, ...all])
    expect(await screen.findByText(msg('activity.offline'))).toBeTruthy()
    expect(document.querySelectorAll('li')).toHaveLength(HISTORY_LIST_STEP + 2)
    expect(screen.getByText(joined('Oldest Lounge'))).toBeTruthy()
  })

  it('clears through main, which empties the list, and keeps the focus on Clear', async () => {
    useSettingsStore.setState({ settings: SESSION_ONLY })
    await openView()
    const clear = button('activity.clearAria') as HTMLButtonElement
    clear.focus()
    fireEvent.click(clear)
    expect(clearActivity).toHaveBeenCalledExactlyOnceWith({
      platforms: ['vrchat', 'chilloutvr'],
      filter: 'all'
    })
    expect(await screen.findByText(msg('activity.emptyHeading'))).toBeTruthy()
    // Keyboard focus stays on Clear: `disabled` would drop it to the page.
    expect(document.activeElement).toBe(clear)
    expect(clear.disabled).toBe(false)
    expect(clear.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(clear)
    expect(clearActivity).toHaveBeenCalledTimes(1)
  })

  it('leaves the list as it is when main could not clear it', async () => {
    useSettingsStore.setState({ settings: SESSION_ONLY })
    clearActivity.mockRejectedValueOnce(new Error('busy'))
    await openView()
    fireEvent.click(button('activity.clearAria'))
    await act(async () => undefined)
    expect(rowTexts()).toHaveLength(entries.length)
  })

  it('clears only what is on screen: the filtered platform and the shown kind', async () => {
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    useSettingsStore.setState({ settings: { ...SESSION_ONLY, activityFilter: 'online' } })
    await openView()
    expect(rowTexts()).toEqual([expect.stringContaining('Former Friend')])
    fireEvent.click(button('activity.clearAria'))
    expect(clearActivity).toHaveBeenCalledExactlyOnceWith({
      platforms: ['vrchat'],
      filter: 'online'
    })
    await waitFor(() => expect(rowTexts()).toHaveLength(0))
    // ChilloutVR's history and VRChat's other kinds are still there.
    expect(saved.map((entry) => entry.id)).toEqual([4, 3, 2])
  })

  it('clears nothing while the rows on screen are still the ones from another filter', async () => {
    useSettingsStore.setState({ settings: SESSION_ONLY })
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    await openView()
    let answer = (): void => undefined
    getActivity.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => (answer = () => resolve(activityListOf(saved, request))))
    )
    act(() => useFriendsStore.setState({ platformFilter: 'chilloutvr' }))
    const clear = button('activity.clearAria')
    expect(rowTexts()).toHaveLength(2)
    expect(clear.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(clear)
    expect(clearActivity).not.toHaveBeenCalled()

    act(() => answer())
    await waitFor(() => expect(clear.getAttribute('aria-disabled')).toBe('false'))
  })

  it('asks before Clear deletes saved activity, and Cancel deletes nothing', async () => {
    await openView()
    const clear = button('activity.clearAria')
    fireEvent.click(clear)
    const dialog = screen.getByRole('dialog', { name: msg('activity.clearConfirm.title') })
    expect(within(dialog).getByText(msg('activity.clearConfirm.body'))).toBeTruthy()
    expect(clearActivity).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: msg('common.cancel') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(clearActivity).not.toHaveBeenCalled()
    expect(rowTexts()).toHaveLength(entries.length)

    fireEvent.click(clear)
    fireEvent.click(button('activity.clearConfirm.confirm'))
    expect(clearActivity).toHaveBeenCalledExactlyOnceWith({
      platforms: ['vrchat', 'chilloutvr'],
      filter: 'all'
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(await screen.findByText(msg('activity.emptyHeading'))).toBeTruthy()
  })

  it('offers no Clear while the filtered platform has nothing stored', async () => {
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    await openView([kaiOffline])
    expect(screen.getByText(msg('activity.emptyHeading'))).toBeTruthy()
    expect(button('activity.clearAria').getAttribute('aria-disabled')).toBe('true')
  })

  it('says how long activity is kept and lets the user change it', async () => {
    await openView()
    expect(keepButton('90d').textContent).toBe(
      msg('activity.keep.button', { choice: msg('activity.keep.options.90d') })
    )
    fireEvent.click(keepButton('90d'))
    const dialog = screen.getByRole('dialog', { name: msg('activity.keep.title') })
    const options = within(dialog).getAllByRole<HTMLInputElement>('radio')
    expect(options.map((option) => option.value)).toEqual([
      'session',
      '30d',
      '90d',
      '1y',
      'forever'
    ])
    expect(options.find((option) => option.checked)?.value).toBe('90d')

    fireEvent.click(within(dialog).getByRole('radio', { name: msg('activity.keep.options.1y') }))
    expect(useSettingsStore.getState().settings.activityKeepFor).toBe('1y')
    fireEvent.click(within(dialog).getByRole('button', { name: msg('common.done') }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(keepButton('1y')).toBeTruthy()
  })

  it('asks before a shorter choice deletes saved history, and deletes nothing until the answer', async () => {
    await openView()
    fireEvent.click(keepButton('90d'))
    const dialog = screen.getByRole('dialog', { name: msg('activity.keep.title') })
    const radio = (key: string): HTMLInputElement =>
      within(dialog).getByRole<HTMLInputElement>('radio', { name: msg(key) })
    const keptFor = (): string => useSettingsStore.getState().settings.activityKeepFor

    // One arrow key lands here: the pick shows, the setting has not changed.
    fireEvent.click(radio('activity.keep.options.30d'))
    expect(radio('activity.keep.options.30d').checked).toBe(true)
    expect(keptFor()).toBe('90d')
    expect(
      within(dialog).getByText(
        msg('activity.keep.askShorter', { choice: msg('activity.keep.options.30d') })
      )
    ).toBeTruthy()

    // Cancel puts the radio back.
    fireEvent.click(within(dialog).getByRole('button', { name: msg('common.cancel') }))
    expect(radio('activity.keep.options.90d').checked).toBe(true)
    expect(keptFor()).toBe('90d')
    expect(within(dialog).queryByText(msg('activity.keep.askConfirm'))).toBeNull()

    // "Until VRX closes" says it takes everything, and only the answer applies it.
    fireEvent.click(radio('activity.keep.options.session'))
    expect(within(dialog).getByText(msg('activity.keep.askSession'))).toBeTruthy()
    expect(keptFor()).toBe('90d')
    fireEvent.click(within(dialog).getByRole('button', { name: msg('activity.keep.askConfirm') }))
    expect(keptFor()).toBe('session')
    expect(within(dialog).queryByText(msg('activity.keep.askSession'))).toBeNull()

    // From nothing saved, every choice is longer and applies at once.
    fireEvent.click(radio('activity.keep.options.forever'))
    expect(keptFor()).toBe('forever')
  })

  it('drops an unanswered shorter pick when the dialog closes', async () => {
    await openView()
    fireEvent.click(keepButton('90d'))
    const dialog = screen.getByRole('dialog', { name: msg('activity.keep.title') })
    fireEvent.click(
      within(dialog).getByRole('radio', { name: msg('activity.keep.options.session') })
    )
    fireEvent.click(within(dialog).getByRole('button', { name: msg('common.done') }))
    expect(useSettingsStore.getState().settings.activityKeepFor).toBe('90d')
    expect(keepButton('90d')).toBeTruthy()
  })

  it('asks main for a search a moment after the last letter, with the kind and the dates', async () => {
    await openView()
    vi.useFakeTimers()
    const pass = (ms: number): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms))
    try {
      fireEvent.change(searchField(), { target: { value: 'Ni' } })
      await pass(SEARCH_DEBOUNCE_MS - 1)
      expect(getActivity).toHaveBeenCalledTimes(1)
      fireEvent.change(searchField(), { target: { value: ' Night ' } })
      await pass(SEARCH_DEBOUNCE_MS)
      expect(getActivity).toHaveBeenLastCalledWith({ ...everything, query: { text: 'Night' } })
      await pass(0)
      expect(rowTexts()).toEqual([expect.stringContaining('Night Market')])

      const show = screen.getByRole('radiogroup', { name: msg('activity.filterAria') })
      fireEvent.click(within(show).getByRole('radio', { name: msg('activity.kinds.offline') }))
      await pass(0)
      expect(getActivity).toHaveBeenLastCalledWith({
        ...everything,
        filter: 'offline',
        query: { text: 'Night' }
      })
      expect(screen.getByText(msg('activity.noMatches'))).toBeTruthy()

      // Emptying the field takes the search away at once.
      fireEvent.click(button('common.clearSearch'))
      await pass(0)
      expect(rowTexts()).toEqual([expect.stringContaining(msg('activity.offline'))])
      expect(document.activeElement).toBe(searchField())
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends today as an inclusive local day and leaves Clear off while dates narrow the list', async () => {
    const lastWeek = { ...aliceInMarket, id: 0, at: now - 7 * 86_400_000 }
    await openView([lastWeek])
    fireEvent.click(screen.getByRole('radio', { name: msg('activity.range.today') }))
    expect(await screen.findByText(msg('activity.noMatches'))).toBeTruthy()
    expect(getActivity).toHaveBeenLastCalledWith({
      ...everything,
      query: { text: '', ...activityDateBounds('today', new Date(), '', '') }
    })
    expect(button('activity.clearFiltered').getAttribute('aria-disabled')).toBe('true')
  })

  it('turns Clear off from the first letter of a search, before the search is applied', async () => {
    await openView()
    fireEvent.change(searchField(), { target: { value: 'Night' } })
    // The search has not been applied yet: every row is still listed.
    expect(rowTexts()).toHaveLength(entries.length)
    fireEvent.click(button('activity.clearFiltered'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(clearActivity).not.toHaveBeenCalled()
    fireEvent.change(searchField(), { target: { value: '' } })
    fireEvent.click(button('activity.clearAria'))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('shows what main fills in or deletes while a search is open', async () => {
    const unnamed = { ...aliceInMarket, worldName: null }
    await openView([kaiOffline, unnamed])
    fireEvent.change(searchField(), { target: { value: 'Alice' } })
    await waitFor(() => expect(rowTexts()).toHaveLength(1))

    saveInMain([kaiOffline, { ...unnamed, worldName: 'Late Lounge' }])
    expect(await screen.findByText(joined('Late Lounge'))).toBeTruthy()
    // A shorter Kept choice, a restore, a Clear elsewhere.
    saveInMain([kaiOffline])
    expect(await screen.findByText(msg('activity.noMatches'))).toBeTruthy()
    expect(rowTexts()).toHaveLength(0)
  })

  it('asks to connect a single filtered platform that is signed out', async () => {
    authState.value = 'unauthenticated'
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    await openView()
    expect(screen.getByText(msg('activity.notConnected.vrchat'))).toBeTruthy()
    expect(rowTexts()).toHaveLength(0)
  })
})
