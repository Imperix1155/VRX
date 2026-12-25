// @vitest-environment jsdom
/**
 * TanStack Query cache persistence boundary tests (VRX-155).
 *
 * Reproduces the review finding: the sync storage persister throttles writes on
 * a 1s timer, so a boundary handler's own cache mutations can re-persist the
 * previous account's data AFTER the synchronous localStorage removeItem. These
 * tests fire a boundary event under fake timers, advance well past the throttle
 * window, and assert localStorage holds no account-owned data once quiescent.
 */
import { useEffect } from 'react'
import { cleanup, render, act, screen } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Friend, Platform } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { useSettingsStore } from '../stores/settings'
import { useLiveFriendEvents } from '../hooks/useLiveFriendEvents'
import { useProfileSelection } from '../stores/profileSelection'
import { useFriendsStore } from '../stores/friends'
import FriendsList from '../components/FriendsList'
import '../i18n'
import { friendsQueryKey, useFriends } from './friends'
import { buildPersistOptions, onPersistRestore, QUERY_CACHE_STORAGE_KEY } from './cache'
import { stubBridge, pushChannel } from '../test-utils/stubBridge'
import { newClient, setAuth } from '../test-utils/render'
import type { FriendsAnswer, FriendEvent } from '@shared/ipc'
import { friendsAnswer } from '../test-utils/friendFixture'

function seededFriend(platform: 'vrchat' | 'chilloutvr', name: string): Friend {
  return {
    platformUserId: `usr_${name.toLowerCase()}`,
    platform,
    displayName: name,
    avatarUrl: null,
    presence: { state: platform === 'vrchat' ? 'active' : 'offline' },
    status: null,
    statusDescription: null,
    instance: null,
    trustRank: null
  } as unknown as Friend
}

function FriendsProbe({
  onData
}: {
  onData: (snapshot: {
    vrc: Friend[] | undefined
    cvr: Friend[] | undefined
    vrcPending: boolean
  }) => void
}): React.JSX.Element {
  useLiveFriendEvents()
  const vrc = useFriends('vrchat')
  const cvr = useFriends('chilloutvr')
  useEffect(() => {
    onData({ vrc: vrc.data, cvr: cvr.data, vrcPending: vrc.isPending })
  }, [vrc.data, cvr.data, vrc.isPending, onData])
  return <></>
}

function FriendsListProbe(): React.JSX.Element {
  useLiveFriendEvents()
  return <FriendsList />
}

const events = pushChannel<FriendEvent>()
const boundary = pushChannel<{ platform: Platform }>()

function installBridge(getFriends: () => Promise<FriendsAnswer>): void {
  window.vrx = stubBridge({
    getFriends,
    onFriendEvent: events.on,
    onIdentityBoundary: boundary.on
  })
}

function mountBoundary(
  queryClient: QueryClient,
  onData: (snapshot: {
    vrc: Friend[] | undefined
    cvr: Friend[] | undefined
    vrcPending: boolean
  }) => void
): ReturnType<typeof render> {
  return render(
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={buildPersistOptions()}
      onSuccess={() => onPersistRestore(queryClient)}
    >
      <FriendsProbe onData={onData} />
    </PersistQueryClientProvider>
  )
}

function mountFriendsList(queryClient: QueryClient): ReturnType<typeof render> {
  return render(
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={buildPersistOptions()}
      onSuccess={() => onPersistRestore(queryClient)}
    >
      <FriendsListProbe />
    </PersistQueryClientProvider>
  )
}

function parseStoredCache(): unknown {
  const raw = window.localStorage.getItem(QUERY_CACHE_STORAGE_KEY)
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function storedContainsDisplayName(name: string): boolean {
  const stored = parseStoredCache() as {
    clientState?: { queries?: Array<{ state?: { data?: Friend[] } }> }
  } | null
  if (stored === null) return false
  const queries = stored.clientState?.queries ?? []
  return queries.some((query) => query.state?.data?.some((friend) => friend.displayName === name))
}

function storedFriends(platform: 'vrchat' | 'chilloutvr'): Friend[] | undefined {
  const stored = parseStoredCache() as {
    clientState?: {
      queries?: Array<{
        queryKey?: unknown[]
        state?: { data?: Friend[] }
      }>
    }
  } | null
  return stored?.clientState?.queries?.find(
    (query) => query.queryKey?.[0] === 'friends' && query.queryKey[1] === platform
  )?.state?.data
}

beforeEach(() => {
  vi.useFakeTimers()
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, reconcileInterval: '5m' },
    unsaved: null
  })
  window.localStorage.clear()
  useFriendsStore.setState({ search: '', platformFilter: 'all' })
  useProfileSelection.getState().select(null)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, unsaved: null })
  window.localStorage.clear()
})

describe('persisted cache boundaries', () => {
  it.each(['identity-boundary', 'auth-invalidated'] as const)(
    '%s takes the list out of memory and storage at once, and only that one',
    async (end) => {
      const accountAVrc = [seededFriend('vrchat', 'VrcAccountA')]
      const accountBCvr = [seededFriend('chilloutvr', 'CvrAccountB')]
      installBridge(() => new Promise(() => {}))

      const queryClient = newClient()
      queryClient.setQueryData(friendsQueryKey('vrchat'), accountAVrc)
      queryClient.setQueryData(friendsQueryKey('chilloutvr'), accountBCvr)
      const observed: Array<{
        vrc: Friend[] | undefined
        cvr: Friend[] | undefined
        vrcPending: boolean
      }> = []
      mountBoundary(queryClient, (snapshot) => observed.push(snapshot))

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(observed.at(-1)?.vrc).toEqual(accountAVrc)
      expect(observed.at(-1)?.cvr).toEqual(accountBCvr)

      await act(async () => {
        if (end === 'identity-boundary') boundary.push({ platform: 'vrchat' })
        else events.push({ type: 'auth-invalidated', platform: 'vrchat', revision: 1 })
        await vi.advanceTimersByTimeAsync(0)
      })

      expect(observed.at(-1)).toEqual({ vrc: undefined, cvr: accountBCvr, vrcPending: true })
      expect(queryClient.getQueryData(friendsQueryKey('chilloutvr'))).toEqual(accountBCvr)
      // The boundary write is synchronous: disk matches memory before the
      // provider's 1s throttled writer has had a chance to flush.
      expect(storedContainsDisplayName('VrcAccountA')).toBe(false)
      expect(storedFriends('vrchat')).toBeUndefined()
      expect(storedFriends('chilloutvr')).toEqual(accountBCvr)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200)
      })
      expect(storedFriends('vrchat')).toBeUndefined()
      expect(storedFriends('chilloutvr')).toEqual(accountBCvr)
    }
  )

  it('does not strand the default all-platform FriendsList in loading after a boundary', async () => {
    const accountAVrc = [seededFriend('vrchat', 'VrcAccountA')]
    let calls = 0
    // The first read (mount) never settles; the one for the next account finds
    // an empty list after a second.
    installBridge(() => {
      calls += 1
      return calls === 1
        ? new Promise(() => {})
        : new Promise((resolve) => setTimeout(() => resolve(friendsAnswer([])), 1000))
    })
    const queryClient = newClient({ chilloutvr: 'unauthenticated' })
    queryClient.setQueryData(friendsQueryKey('vrchat'), accountAVrc)
    mountFriendsList(queryClient)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('VrcAccountA')).toBeTruthy()

    await act(async () => {
      boundary.push({ platform: 'vrchat' })
      setAuth(queryClient, 'vrchat', 'authenticated', 'someone-else')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.queryByText('No friends yet')).toBeNull()

    // The signed-out ChilloutVR query stays pending forever; it must not hold
    // the list in loading once the VRChat read settles.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(screen.queryByText('Loading…')).toBeNull()
    expect(screen.getByText('No friends yet')).toBeTruthy()

    // A background refresh of that verified empty roster keeps saying so.
    await act(async () => {
      void queryClient.invalidateQueries({ queryKey: friendsQueryKey('vrchat') })
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(queryClient.isFetching({ queryKey: friendsQueryKey('vrchat') })).toBe(1)
    expect(screen.queryByText('Loading…')).toBeNull()
    expect(screen.getByText('No friends yet')).toBeTruthy()
  })
})
