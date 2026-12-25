// @vitest-environment jsdom
/**
 * useFriends auth-gate tests (VRX-191/201).
 *
 * Pins the `enabled` discriminator: `authenticated` and `error` fetch;
 * `unauthenticated` stays disabled. `error` must fetch (VRX-201) — on API
 * drift the session is typically still valid, and a disabled+unfetched query
 * is isPending forever (no auth polling), hanging social views on "Loading…".
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { onlineManager, type QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthState, AuthStatus, Friend } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { useSettingsStore } from '../stores/settings'
import { friendsAnswer, fullFriend } from '../test-utils/friendFixture'
import { useFriends, friendsQueryKey } from './friends'
import { stubBridge } from '../test-utils/stubBridge'
import { emptyClient, clientWrapper } from '../test-utils/render'

const useAuthStatusMock = vi.hoisted(() => vi.fn())
vi.mock('./auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./auth')>()),
  useAuthStatus: useAuthStatusMock
}))

function mockAuthState(state: AuthState): void {
  const status: AuthStatus = { platform: 'vrchat', state, accountId: null, displayName: null }
  useAuthStatusMock.mockReturnValue({ data: status, isPending: false })
}

function renderFriends(): {
  result: { current: ReturnType<typeof useFriends> }
  getFriends: ReturnType<typeof vi.fn>
  queryClient: QueryClient
} {
  const getFriends = vi.fn().mockResolvedValue(friendsAnswer([]))
  window.vrx = stubBridge({ getFriends })
  const queryClient = emptyClient()
  const { result } = renderHook(() => useFriends('vrchat'), { wrapper: clientWrapper(queryClient) })
  return { result, getFriends, queryClient }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useAuthStatusMock.mockReset()
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, unsaved: null })
})

describe('useFriends enabled gate', () => {
  it.each(['authenticated', 'error'] as const)('fetches under auth state %s', async (state) => {
    mockAuthState(state)
    const { result, getFriends } = renderFriends()

    await waitFor(() => expect(getFriends).toHaveBeenCalledWith({ platform: 'vrchat' }))
    await waitFor(() => expect(result.current.isPending).toBe(false))
  })

  it('stays disabled (no fetch) under unauthenticated', async () => {
    mockAuthState('unauthenticated')
    const { result, getFriends } = renderFriends()

    // Disabled query: never fetches, stays idle — assert it settled that way.
    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'))
    expect(getFriends).not.toHaveBeenCalled()
    expect(result.current.isPending).toBe(true)
  })
})

describe('useFriends while the OS reports offline', () => {
  // The read is local IPC and main decides reachability, so a pause here would
  // hide the failure: an old roster looked current, or Loading never ended.
  function renderOffline(cached?: Friend[]): {
    result: { current: ReturnType<typeof useFriends> }
    getFriends: ReturnType<typeof vi.fn>
  } {
    const getFriends = vi.fn().mockRejectedValue(new Error('network_error'))
    window.vrx = stubBridge({ getFriends })
    const queryClient = emptyClient()
    if (cached) {
      queryClient.setQueryData(friendsQueryKey('vrchat'), cached, {
        updatedAt: Date.now() - 3 * 3_600_000
      })
    }
    const { result } = renderHook(() => useFriends('vrchat'), {
      wrapper: clientWrapper(queryClient)
    })
    return { result, getFriends }
  }

  afterEach(() => {
    onlineManager.setOnline(true)
  })

  it('still asks main, so a first read that fails ends Loading with an error', async () => {
    mockAuthState('error')
    onlineManager.setOnline(false)
    const { result, getFriends } = renderOffline()

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(getFriends).toHaveBeenCalledTimes(1)
    expect(result.current.isPending).toBe(false)
  })

  it('revalidates a restored roster, so a failure shows beside the old list', async () => {
    mockAuthState('authenticated')
    onlineManager.setOnline(false)
    const old = { ...fullFriend('Old', 'vrchat'), presence: { state: 'in-game' as const } }
    const { result, getFriends } = renderOffline([old])

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(getFriends).toHaveBeenCalledTimes(1)
    expect(result.current.data).toEqual([old])
  })
})

describe('useFriends when the network comes back', () => {
  async function goOfflineFor(minutes: number): Promise<{ reads: number }> {
    vi.useFakeTimers()
    mockAuthState('authenticated')
    const { getFriends } = renderFriends()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
      onlineManager.setOnline(false)
      // The computer sleeps: the clock moves on and no timer runs.
      vi.setSystemTime(Date.now() + minutes * 60_000)
      onlineManager.setOnline(true)
      await vi.advanceTimersByTimeAsync(0)
    })
    return { reads: getFriends.mock.calls.length }
  }

  it('reads a list again that is older than the interval', async () => {
    expect(await goOfflineFor(61)).toEqual({ reads: 2 })
  })

  it('keeps a younger one', async () => {
    expect(await goOfflineFor(59)).toEqual({ reads: 1 })
  })
})

describe('useFriends background reconcile cadence (VRX-77)', () => {
  it('draws its ±10% jitter once per run and counts down to that run', async () => {
    vi.useFakeTimers()
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    mockAuthState('authenticated')
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, reconcileInterval: '5m' },
      unsaved: null
    })
    const { getFriends } = renderFriends()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
    // First run drew -10%: due at 270 s.
    random.mockReturnValue(0.999)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(269_999)
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(getFriends).toHaveBeenCalledTimes(2)
    // Second run drew almost +10%: due 329.94 s after it started.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(329_939)
    })
    expect(getFriends).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(getFriends).toHaveBeenCalledTimes(3)
  })

  it('still reconciles on time while live events keep writing the roster', async () => {
    vi.useFakeTimers()
    mockAuthState('authenticated')
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, reconcileInterval: '1h' },
      unsaved: null
    })
    const getFriends = vi.fn().mockResolvedValue(friendsAnswer([fullFriend('usr_a', 'vrchat')]))
    window.vrx = stubBridge({ getFriends })
    const queryClient = emptyClient()
    const view = renderHook(() => useFriends('vrchat'), { wrapper: clientWrapper(queryClient) })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
    // A live event a minute (each one a cache write) plus a re-render: the
    // timer restarts every time, yet the hourly reconcile (±10%) still runs.
    for (let minute = 1; minute <= 70; minute++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
        queryClient.setQueryData<Friend[]>(friendsQueryKey('vrchat'), (old) => [...(old ?? [])])
      })
      view.rerender()
    }
    expect(getFriends).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['5m', 300_000],
    ['10m', 600_000],
    ['30m', 1_800_000],
    ['1h', 3_600_000]
  ] as const)('refetches on the %s setting', async (reconcileInterval, intervalMs) => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    mockAuthState('authenticated')
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, reconcileInterval },
      unsaved: null
    })
    const { getFriends } = renderFriends()

    await act(async () => {
      await Promise.resolve()
    })
    expect(getFriends).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(intervalMs - 1)
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(getFriends).toHaveBeenCalledTimes(2)
  })

  it('manual disables background refetches', async () => {
    vi.useFakeTimers()
    mockAuthState('authenticated')
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, reconcileInterval: 'manual' },
      unsaved: null
    })
    const { getFriends } = renderFriends()

    await act(async () => {
      await Promise.resolve()
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_800_000 * 2)
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
  })

  it('manual survives a remount long after staleness would have expired (Infinity staleTime — Kimi review)', async () => {
    // The finite-staleTime fallback let refetchOnMount fire after 5 minutes
    // despite "manual". Remounting the observer on the SAME client an hour
    // later must NOT trigger a fetch: exactly ONE call, from the first mount.
    vi.useFakeTimers()
    mockAuthState('authenticated')
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, reconcileInterval: 'manual' },
      unsaved: null
    })
    const getFriends = vi.fn().mockResolvedValue(friendsAnswer([]))
    window.vrx = stubBridge({ getFriends })
    const queryClient = emptyClient()
    const first = renderHook(() => useFriends('vrchat'), { wrapper: clientWrapper(queryClient) })
    // Deterministic settle under fake timers: flush microtasks until the query
    // SUCCEEDS — an unsettled query legitimately refetches on remount, which
    // made a fixed two-flush version CI-flaky.
    for (let i = 0; i < 20 && !first.result.current.isSuccess; i++) {
      await act(async () => {
        // Zero-advance runs due MACROtasks too — part of TanStack's settle path
        // rides setTimeout(0), which pure microtask flushes never reach under
        // fake timers (the CI flake's real mechanism).
        await vi.advanceTimersByTimeAsync(0)
      })
    }
    expect(first.result.current.isSuccess).toBe(true)
    expect(getFriends).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_600_000)
    })
    first.unmount()
    const second = renderHook(() => useFriends('vrchat'), { wrapper: clientWrapper(queryClient) })
    for (let i = 0; i < 20 && second.result.current.fetchStatus !== 'idle'; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
    }
    expect(getFriends).toHaveBeenCalledTimes(1)
  })

  it('applies a changed cadence immediately to the mounted TanStack observer', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    mockAuthState('authenticated')
    const { getFriends } = renderFriends()

    await act(async () => {
      await Promise.resolve()
    })
    expect(getFriends).toHaveBeenCalledTimes(1)

    act(() =>
      useSettingsStore.getState().updateSettings({
        reconcileInterval: '10m'
      })
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000)
    })
    expect(getFriends).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000)
    })
    expect(getFriends).toHaveBeenCalledTimes(2)
  })
})
