// @vitest-environment jsdom
/** What the window does with main's pushes, next to the lists it shows. How a push
 *  and an answer that cross come together is in `queries/friends.test.tsx`. */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { cvrFriend, vrcFriend } from '@shared/__testutils__/friends'
import type { BroadcastAdapterEvent, FriendEvent, FriendsAnswer } from '@shared/ipc'
import type { AuthState, Friend, Platform } from '@shared/types'
import FriendsList from '../components/FriendsList'
import i18n from '../i18n'
import { appStatusQueryKey } from '../queries/appStatus'
import { QUERY_CACHE_STORAGE_KEY } from '../queries/cache'
import { friendsQueryKey, useFriends } from '../queries/friends'
import { useFriendsStore } from '../stores/friends'
import { useProfileSelection } from '../stores/profileSelection'
import { friendsAnswer, withPresence } from '../test-utils/friendFixture'
import { emptyClient, newClient, render, setAuth } from '../test-utils/render'
import { pushChannel, stubBridge } from '../test-utils/stubBridge'
import {
  ROSTER_CHANGED_MAX_WAIT_MS,
  ROSTER_CHANGED_SETTLE_MS,
  ROSTER_SLOW_DOWN_RETRY_MAX_MS,
  ROSTER_SLOW_DOWN_RETRY_MS,
  rosterSlowDownRetryMs,
  useLiveFriendEvents
} from './useLiveFriendEvents'

const ada = vrcFriend({ platformUserId: 'ada', displayName: 'Ada' })
const kai = cvrFriend({ platformUserId: 'kai', displayName: 'Kai' })
const kaiInGame = withPresence(kai, 'in-game')
const kaiIsInGame: BroadcastAdapterEvent = {
  type: 'presence-snapshot',
  platform: 'chilloutvr',
  entries: [{ platformUserId: 'kai', presence: { state: 'in-game' }, instance: null }]
}

let getFriends: Mock<(request: { platform: Platform }) => Promise<FriendsAnswer>>
let getAuthStatus: Mock
let events: ReturnType<typeof pushChannel<FriendEvent>>
let boundary: ReturnType<typeof pushChannel<{ platform: Platform }>>
let revision: number

const push = (event: BroadcastAdapterEvent): void =>
  act(() => events.push({ ...event, revision: (revision += 1) }))
const sessionDied = (platform: Platform): void => push({ type: 'auth-invalidated', platform })
const live = (platform: Platform): void => push({ type: 'connection', platform, health: 'live' })
const otherAccount = (platform: Platform): void => act(() => boundary.push({ platform }))

const reads = (platform: Platform): number =>
  getFriends.mock.calls.filter(([request]) => request.platform === platform).length
const list = (client: QueryClient, platform: Platform): Friend[] | undefined =>
  client.getQueryData(friendsQueryKey(platform))
const saved = (): string | null => window.localStorage.getItem(QUERY_CACHE_STORAGE_KEY)
/** Lets answers and what waits on them through. Works with fake timers too. */
const settle = (): Promise<void> =>
  act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })

/** The app as far as the friends lists go. */
function App(): null {
  useLiveFriendEvents()
  useFriends('vrchat')
  useFriends('chilloutvr')
  return null
}

/** The app with these lists already in it, so that nothing is read at first. */
function open(lists: Partial<Record<Platform, Friend[]>>, client = newClient()): QueryClient {
  for (const [platform, friends] of Object.entries(lists)) {
    client.setQueryData(['friends', platform], friends)
  }
  render(<App />, client)
  return client
}

beforeEach(() => {
  revision = 0
  events = pushChannel()
  boundary = pushChannel()
  getFriends = vi.fn(({ platform }) =>
    Promise.resolve(friendsAnswer(platform === 'vrchat' ? [ada] : [kai]))
  )
  getAuthStatus = vi.fn(() => new Promise(() => undefined))
  window.vrx = stubBridge({
    getFriends,
    getAuthStatus,
    onFriendEvent: events.on,
    onIdentityBoundary: boundary.on
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.localStorage.clear()
  useFriendsStore.setState({ search: '', platformFilter: 'all' })
  useProfileSelection.getState().select(null)
})

describe('live events and the connection', () => {
  it('puts an event on the list it is about', () => {
    const client = open({ vrchat: [ada], chilloutvr: [kai] })
    push(kaiIsInGame)
    expect(list(client, 'chilloutvr')).toEqual([kaiInGame])
    expect(list(client, 'vrchat')).toEqual([ada])
  })

  it('shows each change of a connection in the top bar at once', () => {
    const client = open({ vrchat: [ada], chilloutvr: [kai] })
    live('vrchat')
    // Nothing said about the other platform yet: it is still connecting.
    expect(client.getQueryData(appStatusQueryKey)).toEqual({
      vrchat: 'live',
      chilloutvr: 'reconnecting'
    })
    push({ type: 'connection', platform: 'chilloutvr', health: 'down' })
    expect(client.getQueryData(appStatusQueryKey)).toEqual({ vrchat: 'live', chilloutvr: 'down' })
  })

  it('reads the list again once the connection is live, and not when it is lost', async () => {
    open({ vrchat: [ada], chilloutvr: [kai] })
    push({ type: 'connection', platform: 'vrchat', health: 'reconnecting' })
    await settle()
    expect(reads('vrchat')).toBe(0)
    live('vrchat')
    await waitFor(() => expect(reads('vrchat')).toBe(1))
    expect(reads('chilloutvr')).toBe(0)
  })

  it('asks again also while the first list is still being read, which may miss the change', async () => {
    getFriends.mockReturnValue(new Promise(() => undefined))
    open({})
    expect(reads('vrchat')).toBe(1)
    live('vrchat')
    await waitFor(() => expect(reads('vrchat')).toBe(2))
  })
})

describe('"the friends list changed"', () => {
  const change = (): void => push({ type: 'roster-changed', platform: 'chilloutvr' })

  it('is one read for a burst, and one now and then while they keep coming', async () => {
    vi.useFakeTimers()
    open({ vrchat: [ada], chilloutvr: [kai] })
    for (let i = 0; i < 60; i++) change()
    await settle()
    expect(reads('chilloutvr')).toBe(0)
    act(() => void vi.advanceTimersByTime(ROSTER_CHANGED_SETTLE_MS))
    await settle()
    expect(reads('chilloutvr')).toBe(1)

    for (let t = 0; t < ROSTER_CHANGED_MAX_WAIT_MS + 1_000; t += 200) {
      change()
      act(() => void vi.advanceTimersByTime(200))
    }
    await settle()
    expect(reads('chilloutvr')).toBe(2)
    act(() => void vi.advanceTimersByTime(ROSTER_CHANGED_SETTLE_MS))
    await settle()
    expect(reads('chilloutvr')).toBe(3)
  })

  it('is no read any more once the session is gone', async () => {
    vi.useFakeTimers()
    open({ vrchat: [ada], chilloutvr: [kai] })
    change()
    sessionDied('chilloutvr')
    act(() => void vi.advanceTimersByTime(ROSTER_CHANGED_MAX_WAIT_MS))
    await settle()
    expect(reads('chilloutvr')).toBe(0)
  })
})

describe('a read refused for a slow-down', () => {
  const later = async (ms: number): Promise<void> => {
    act(() => void vi.advanceTimersByTime(ms))
    await settle()
  }
  /** Refused, until told otherwise. */
  async function openRefused(): Promise<QueryClient> {
    vi.useFakeTimers()
    getFriends.mockRejectedValue(new Error('rate_limited'))
    const client = open({ chilloutvr: [kai] })
    await settle()
    expect(reads('vrchat')).toBe(1)
    return client
  }

  it('is made again after a while, twice as long after each refusal, until one lands', async () => {
    expect([0, 1, 2, 3, 4, 5, 30].map(rosterSlowDownRetryMs)).toEqual([
      30_000,
      60_000,
      120_000,
      240_000,
      480_000,
      ROSTER_SLOW_DOWN_RETRY_MAX_MS,
      ROSTER_SLOW_DOWN_RETRY_MAX_MS
    ])
    const client = await openRefused()
    await later(ROSTER_SLOW_DOWN_RETRY_MS - 1)
    expect(reads('vrchat')).toBe(1)
    await later(1)
    expect(reads('vrchat')).toBe(2)

    await later(ROSTER_SLOW_DOWN_RETRY_MS * 2 - 1)
    expect(reads('vrchat')).toBe(2)
    getFriends.mockResolvedValueOnce(friendsAnswer([ada]))
    await later(1)
    expect(reads('vrchat')).toBe(3)
    expect(list(client, 'vrchat')).toEqual([ada])

    // It landed, so nothing waits any more, and the next refusal waits 30 s again.
    await later(ROSTER_SLOW_DOWN_RETRY_MAX_MS / 10)
    expect(reads('vrchat')).toBe(3)
    live('vrchat')
    await settle()
    expect(reads('vrchat')).toBe(4)
    await later(ROSTER_SLOW_DOWN_RETRY_MS)
    expect(reads('vrchat')).toBe(5)
  })

  it('is not made again once a read landed some other way', async () => {
    const client = await openRefused()
    getFriends.mockResolvedValue(friendsAnswer([ada]))
    live('vrchat')
    await settle()
    expect(list(client, 'vrchat')).toEqual([ada])
    await later(ROSTER_SLOW_DOWN_RETRY_MS)
    expect(reads('vrchat')).toBe(2)
  })

  it('still waits its turn when something else about the platform comes in', async () => {
    const client = await openRefused()
    act(() => void client.setQueryData(['players-online', 'vrchat', 'vrchat-me'], { ok: true }))
    await later(ROSTER_SLOW_DOWN_RETRY_MS)
    expect(reads('vrchat')).toBe(2)
  })

  it('is not made for the next account, which starts with a short wait again', async () => {
    const client = await openRefused()
    await later(ROSTER_SLOW_DOWN_RETRY_MS)
    expect(reads('vrchat')).toBe(2)
    otherAccount('vrchat')
    await later(ROSTER_SLOW_DOWN_RETRY_MS * 2)
    expect(reads('vrchat')).toBe(2)

    act(() => setAuth(client, 'vrchat'))
    await settle()
    expect(reads('vrchat')).toBe(3)
    await later(ROSTER_SLOW_DOWN_RETRY_MS)
    expect(reads('vrchat')).toBe(4)
  })

  it('is the only one that is: any other failure waits for the user', async () => {
    vi.useFakeTimers()
    getFriends.mockRejectedValue(new Error('read failed'))
    open({ chilloutvr: [kai] })
    await settle()
    await later(ROSTER_SLOW_DOWN_RETRY_MS)
    expect(reads('vrchat')).toBe(1)
  })
})

describe('a session that died', () => {
  it('takes the list with it at once, on disk too, and has the sign-in checked', () => {
    const client = open({ vrchat: [ada], chilloutvr: [kai] })
    sessionDied('chilloutvr')
    expect(list(client, 'chilloutvr')).toBeUndefined()
    expect(list(client, 'vrchat')).toEqual([ada])
    expect(saved()).toContain('Ada')
    expect(saved()).not.toContain('Kai')
    expect(getAuthStatus.mock.calls).toEqual([[{ platform: 'chilloutvr' }]])
  })

  it('lets nothing back in until somebody is signed in again', async () => {
    let answer!: (friends: FriendsAnswer) => void
    getFriends.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const client = open({ vrchat: [ada] })
    sessionDied('chilloutvr')
    await act(async () => answer(friendsAnswer([kai])))
    push(kaiIsInGame)
    act(() => setAuth(client, 'chilloutvr', 'error'))
    await settle()
    expect(list(client, 'chilloutvr')).toBeUndefined()
    expect(reads('chilloutvr')).toBe(1)

    act(() => setAuth(client, 'chilloutvr'))
    await waitFor(() => expect(list(client, 'chilloutvr')).toEqual([kai]))
    push(kaiIsInGame)
    expect(list(client, 'chilloutvr')).toEqual([kaiInGame])
  })

  it('has all that was read through it read again, once, when the account is back', () => {
    const client = newClient()
    const search = ['community-search', 'vrchat', 'vrchat-me', 'tea']
    client.setQueryData(search, { ok: true })
    open({ vrchat: [ada], chilloutvr: [kai] }, client)
    sessionDied('vrchat')
    expect(client.getQueryData(search)).toBeUndefined()

    // Asked before the sign-in was back, so it was turned away.
    client.setQueryData(search, { ok: false, reason: 'not-authenticated' })
    act(() => setAuth(client, 'vrchat'))
    expect(client.getQueryData(search)).toBeUndefined()

    // A later check of the sign-in leaves the new answers alone.
    client.setQueryData(search, { ok: true })
    act(() => setAuth(client, 'vrchat'))
    expect(client.getQueryData(search)).toEqual({ ok: true })
  })
})

describe('another account', () => {
  it('starts with nothing of the one before, and leaves the other platform alone', () => {
    const client = newClient()
    const kept = ['friend-note', 'alert-picks', 'avatar-library', 'favorite-worlds', 'profile']
    for (const name of kept) {
      for (const platform of ['vrchat', 'chilloutvr'] as const) {
        client.setQueryData([name, platform, `${platform}-me`], { name })
      }
    }
    open({ vrchat: [ada], chilloutvr: [kai] }, client)
    otherAccount('vrchat')
    for (const name of kept) {
      expect(client.getQueryData([name, 'vrchat', 'vrchat-me']), name).toBeUndefined()
      expect(client.getQueryData([name, 'chilloutvr', 'chilloutvr-me']), name).toEqual({ name })
    }
    expect(list(client, 'vrchat')).toBeUndefined()
    expect(list(client, 'chilloutvr')).toEqual([kai])
    expect(saved()).not.toContain('Ada')
    expect(saved()).toContain('Kai')
    // Its sign-in says so itself, and Explore looks after its own worlds.
    expect(client.getQueryData(['auth-status', 'vrchat'])).toBeTruthy()
  })

  it('never sees the list that was read for the one before', async () => {
    const answers: ((answer: FriendsAnswer) => void)[] = []
    getFriends.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const client = open({ chilloutvr: [kai] })
    otherAccount('vrchat')
    act(() => setAuth(client, 'vrchat'))
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => answers[0]!(friendsAnswer([ada])))
    expect(list(client, 'vrchat')).toBeUndefined()
    const bea = vrcFriend({ platformUserId: 'bea', displayName: 'Bea' })
    await act(async () => answers[1]!(friendsAnswer([bea])))
    expect(list(client, 'vrchat')).toEqual([bea])
  })

  it('is nothing to a window that is gone', async () => {
    vi.useFakeTimers()
    getFriends.mockRejectedValue(new Error('rate_limited'))
    const client = newClient()
    client.setQueryDefaults(['friends'], { gcTime: Infinity })
    client.setQueryData(friendsQueryKey('chilloutvr'), [kai])
    const { unmount } = render(<App />, client)
    await settle()
    push({ type: 'roster-changed', platform: 'chilloutvr' })
    unmount()
    otherAccount('chilloutvr')
    sessionDied('chilloutvr')
    act(() => setAuth(client, 'chilloutvr', 'unauthenticated'))
    act(() => void vi.advanceTimersByTime(0))
    expect(list(client, 'chilloutvr')).toEqual([kai])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the sign-in', () => {
  it('has a list that failed read again once it can be checked, and only then', async () => {
    const client = open({ chilloutvr: [kai] })
    await waitFor(() => expect(list(client, 'vrchat')).toEqual([ada]))
    act(() => setAuth(client, 'vrchat', 'error'))
    act(() => setAuth(client, 'vrchat'))
    await settle()
    expect(reads('vrchat')).toBe(1)

    getFriends.mockRejectedValueOnce(new Error('read failed'))
    live('vrchat')
    await waitFor(() => expect(client.getQueryState(['friends', 'vrchat'])?.status).toBe('error'))
    act(() => setAuth(client, 'vrchat', 'error'))
    await settle()
    expect(reads('vrchat')).toBe(2)
    act(() => setAuth(client, 'vrchat'))
    await waitFor(() => expect(reads('vrchat')).toBe(3))
  })

  it.each(['needs-2fa', 'unauthenticated'] as AuthState[])(
    'takes a list from disk away when it turns out to be %s',
    (state) => {
      const client = emptyClient()
      open({ vrchat: [ada] }, client)
      expect(list(client, 'vrchat')).toEqual([ada])
      act(() => setAuth(client, 'vrchat', state))
      expect(list(client, 'vrchat')).toBeUndefined()
      expect(saved()).not.toContain('Ada')
    }
  )
})

describe('the friends page with one platform signed out', () => {
  function Page(): React.JSX.Element {
    useLiveFriendEvents()
    return <FriendsList />
  }
  const other = { vrchat: 'chilloutvr', chilloutvr: 'vrchat' } as const

  it('keeps loading while the other list is on its way', async () => {
    getFriends.mockReturnValue(new Promise(() => undefined))
    render(<Page />, newClient({ chilloutvr: 'unauthenticated' }))
    expect(await screen.findByText(i18n.t('common.loading'))).toBeTruthy()
    expect(screen.queryByText(i18n.t('friends.empty'))).toBeNull()
  })

  it.each(['vrchat', 'chilloutvr'] as const)(
    'says when the %s list failed, and reads only that one again',
    async (platform) => {
      getFriends.mockRejectedValue(new Error('read failed'))
      const client = newClient({ [other[platform]]: 'unauthenticated' })
      render(<Page />, client)
      expect(await screen.findByText(i18n.t('friends.error'))).toBeTruthy()
      expect(screen.queryByText(i18n.t('common.loading'))).toBeNull()

      getFriends.mockResolvedValue(friendsAnswer([]))
      fireEvent.click(screen.getByRole('button', { name: i18n.t('common.refresh') }))
      expect(await screen.findByText(i18n.t('friends.empty'))).toBeTruthy()
      expect(screen.queryByText(i18n.t('friends.error'))).toBeNull()
      expect(getFriends.mock.calls).toEqual([[{ platform }], [{ platform }]])
      expect(list(client, other[platform])).toBeUndefined()
    }
  )
})
