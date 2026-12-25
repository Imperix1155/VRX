// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExplorePlatformSnapshot, ExploreWorld, ExploreWorldSnapshot } from '@shared/explore'
import { QueryClientProvider } from '@tanstack/react-query'
import type { AuthStatus } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import '../i18n'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import { useUiStore } from '../stores/ui'
import { queryClient } from '../queries/queryClient'
import ExploreRoute, { ExploreDashboardPreviewRoute } from './ExploreRoute'
import { stubBridge } from '../test-utils/stubBridge'

const query = vi.hoisted(() => ({
  vrc: undefined as ExplorePlatformSnapshot | undefined,
  cvr: undefined as ExplorePlatformSnapshot | undefined,
  requestExplore: vi.fn(),
  readExploreSnapshot: vi.fn(),
  requestExploreImage: vi.fn()
}))

vi.mock('../queries/explore', () => ({
  useExploreSnapshot: (platform: 'vrchat' | 'chilloutvr') => ({
    data: platform === 'vrchat' ? query.vrc : query.cvr
  }),
  useExploreCachedSnapshot: (platform: 'vrchat' | 'chilloutvr') =>
    platform === 'vrchat' ? query.vrc : query.cvr,
  requestExplore: query.requestExplore,
  readExploreSnapshot: query.readExploreSnapshot,
  requestExploreImage: query.requestExploreImage,
  observeExploreImage: (
    platform: 'vrchat' | 'chilloutvr',
    worldRef: string,
    listener: (image: string | undefined) => void
  ) => {
    // Keep late callbacks possible so the stale-ref selection fence stays exercised.
    void query.requestExploreImage(platform, worldRef).then(listener, () => listener(undefined))
    return () => undefined
  }
}))

const auth = vi.hoisted(() => ({
  vrc: {} as AuthStatus,
  cvr: {} as AuthStatus
}))

vi.mock('../hooks/useExploreImage', () => ({
  useExploreImage: () => ({ ref: () => undefined, image: undefined })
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

const refreshWorldListMock = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../queries/community', () => ({
  useRefreshWorldList: () => refreshWorldListMock,
  useWorldList: () => ({ data: undefined, isError: false, fetchStatus: 'idle', refetch: vi.fn() })
}))

const pane = vi.hoisted(() => ({ width: 0 }))
vi.mock('../hooks/usePictureColumns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks/usePictureColumns')>()
  return { ...actual, useContentWidth: () => pane.width }
})

vi.mock('../hooks/useJoinInstance', () => ({
  useJoinInstance: () => ({
    isJoining: false,
    joinExplore: vi.fn(),
    joinExploreFailureFor: () => null,
    pendingConfirm: null
  })
}))

const world: ExploreWorld = {
  platform: 'vrchat',
  worldId: 'world',
  worldRef: 'world-ref',
  name: 'A world',
  thumbnailUrl: null,
  activity: { state: 'complete', value: 5, source: 'vrc-world-occupants' },
  visibleRoomCount: { state: 'complete', value: 1, source: 'visible-rooms' },
  popularity: null,
  sourceOrder: 0
}

const source: ExplorePlatformSnapshot = {
  platform: 'vrchat',
  worlds: [world],
  status: 'ready',
  problem: null,
  isStale: false,
  updatedAt: 1
}

const loading: ExploreWorldSnapshot = {
  ...source,
  world,
  rooms: [],
  roomsComplete: false,
  status: 'loading'
}

const ready: ExploreWorldSnapshot = {
  ...source,
  world,
  rooms: [
    {
      platform: 'vrchat',
      worldId: 'world',
      roomId: 'room',
      access: 'public',
      region: null,
      groupName: null,
      occupancy: { state: 'complete', value: 5, source: 'vrc-room-n-users' },
      capacity: 20,
      full: false,
      instanceTitle: null,
      instanceDescription: null,
      spokenLanguage: null,
      instanceCategory: null,
      instanceVibes: [],
      action: { state: 'available', selectionRef: 'selection' }
    }
  ],
  roomsComplete: true,
  status: 'ready'
}

let changed: ((event: { platform: 'vrchat' | 'chilloutvr' }) => void) | undefined
let boundary: ((event: { platform: 'vrchat' | 'chilloutvr' }) => void) | undefined
let worldReads: ReturnType<typeof vi.fn>

beforeEach(() => {
  const updatedAt = Date.now()
  source.updatedAt = updatedAt
  loading.updatedAt = updatedAt
  ready.updatedAt = updatedAt
  query.vrc = source
  query.cvr = undefined
  query.requestExplore.mockReset()
  query.readExploreSnapshot.mockReset()
  query.requestExploreImage.mockResolvedValue(undefined)
  auth.vrc = { platform: 'vrchat', state: 'authenticated', accountId: 'vrc', displayName: 'VRC' }
  auth.cvr = {
    platform: 'chilloutvr',
    state: 'authenticated',
    accountId: 'cvr',
    displayName: 'CVR'
  }
  queryClient.setQueryData(['auth-status', 'vrchat'], auth.vrc)
  queryClient.setQueryData(['auth-status', 'chilloutvr'], auth.cvr)
  changed = undefined
  boundary = undefined
  worldReads = vi.fn().mockResolvedValue(loading)
  window.vrx = stubBridge({
    getExploreWorld: worldReads,
    cancelExploreWorld: vi.fn().mockResolvedValue(undefined),
    onIdentityBoundary: (listener: typeof boundary) => {
      boundary = listener
      return () => {
        boundary = undefined
      }
    },
    onExploreChanged: (listener: (event: { platform: 'vrchat' | 'chilloutvr' }) => void) => {
      changed = listener
      return () => {
        if (changed === listener) changed = undefined
      }
    }
  })
  pane.width = 0
  useFriendsStore.setState({ platformFilter: 'all' })
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, unsaved: null })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  queryClient.removeQueries({ queryKey: ['auth-status'] })
})

describe('ExploreRoute world sheet', () => {
  it('keeps the sheet open when open starts loading, then uses only a cache snapshot on Explore change', async () => {
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))

    expect(
      await screen.findByRole('dialog', { name: 'Visible public rooms for A world on VRChat' })
    ).toBeTruthy()
    expect(screen.getByText('Loading visible public rooms…')).toBeTruthy()
    expect(worldReads).toHaveBeenCalledWith({
      platform: 'vrchat',
      worldRef: 'world-ref',
      reason: 'open'
    })

    worldReads.mockResolvedValueOnce(ready)
    await act(async () => {
      changed?.({ platform: 'vrchat' })
      await Promise.resolve()
    })
    expect(worldReads).toHaveBeenLastCalledWith({
      platform: 'vrchat',
      worldRef: 'world-ref',
      reason: 'snapshot'
    })
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
  })

  it('opens the same world again at the top of the sheet', async () => {
    query.vrc = { ...source, worlds: [world] }
    worldReads.mockResolvedValue(ready)
    render(<ExploreRoute />)
    const card = screen.getByRole('button', { name: /^a world on .*view rooms$/i })
    fireEvent.click(card)
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    const scroller = (): Element => screen.getByRole('dialog').querySelector('.overflow-y-auto')!
    scroller().scrollTop = 200
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(card)
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    expect(scroller().scrollTop).toBe(0)
  })

  it('closes on Escape pressed the moment the sheet shows', async () => {
    query.vrc = { ...source, worlds: [world] }
    let finish: (snapshot: ExploreWorldSnapshot) => void = () => undefined
    worldReads.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    // Outside act, React commits and runs passive effects in separate tasks,
    // as in the app. Escape pressed as soon as the rooms show, before any
    // later task, must still close the sheet.
    let pressed = false
    const observer = new MutationObserver(() => {
      if (pressed || screen.queryByRole('dialog') === null) return
      pressed = true
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
    const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const previous = actEnvironment.IS_REACT_ACT_ENVIRONMENT
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false
    try {
      finish(ready)
      await waitFor(() => expect(pressed).toBe(true))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    } finally {
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previous
      observer.disconnect()
    }
  })

  it('switches an open sheet to another world in place, at the top, without moving focus', async () => {
    const other: ExploreWorld = {
      ...world,
      worldId: 'other',
      worldRef: 'other-ref',
      name: 'B world'
    }
    query.vrc = { ...source, worlds: [world, other] }
    worldReads.mockResolvedValueOnce(ready)
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    const scroller = (): Element => screen.getByRole('dialog').querySelector('.overflow-y-auto')!
    scroller().scrollTop = 200

    let answer: (snapshot: ExploreWorldSnapshot) => void = () => {}
    worldReads.mockImplementationOnce(
      () => new Promise<ExploreWorldSnapshot>((resolve) => (answer = resolve))
    )
    const card = screen.getByRole('button', { name: /^b world on .*view rooms$/i })
    card.focus()
    fireEvent.click(card)
    // While B loads, the sheet already names it and stays open and expanded.
    expect(
      screen.getByRole('dialog', { name: 'Visible public rooms for B world on VRChat' })
    ).toBeTruthy()
    expect(screen.getByText('Loading visible public rooms…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy()
    expect(document.activeElement).toBe(card)
    expect(scroller().scrollTop).toBe(0)

    await act(async () => {
      answer({
        ...ready,
        world: other,
        rooms: ready.rooms.map((room) => ({ ...room, worldId: 'other' }))
      })
      await Promise.resolve()
    })
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    expect(document.activeElement).toBe(card)
  })

  it('closes a switched sheet instead of loading forever when the bridge fails', async () => {
    const other: ExploreWorld = {
      ...world,
      worldId: 'other',
      worldRef: 'other-ref',
      name: 'B world'
    }
    query.vrc = { ...source, worlds: [world, other] }
    worldReads.mockResolvedValueOnce(ready).mockRejectedValueOnce(new Error('bridge closed'))
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^b world on .*view rooms$/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(worldReads).toHaveBeenCalledTimes(2)
  })

  it('uses the explicit sheet refresh instead of a hidden retry', async () => {
    worldReads.mockResolvedValue({ ...ready, isStale: true })
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    expect(await screen.findByText('Showing saved results.')).toBeTruthy()

    fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' })[1]!)
    await waitFor(() =>
      expect(worldReads).toHaveBeenLastCalledWith({
        platform: 'vrchat',
        worldRef: 'world-ref',
        reason: 'manual'
      })
    )
  })

  it('recovers an expired opaque reference from the cache before opening the sheet', async () => {
    const renewedWorld = { ...world, worldRef: 'renewed-ref', name: 'Renamed world' }
    query.readExploreSnapshot.mockResolvedValue({ ...source, worlds: [renewedWorld] })
    query.requestExploreImage.mockResolvedValue('data:image/png;base64,renewed')
    worldReads.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...ready, world: renewedWorld })
    render(<ExploreRoute />)

    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))

    expect(
      await screen.findByRole('dialog', {
        name: 'Visible public rooms for Renamed world on VRChat'
      })
    ).toBeTruthy()
    expect(query.readExploreSnapshot).toHaveBeenCalledWith('vrchat')
    expect(worldReads).toHaveBeenLastCalledWith({
      platform: 'vrchat',
      worldRef: 'renewed-ref',
      reason: 'open'
    })
    expect(query.requestExploreImage).toHaveBeenCalledWith('vrchat', 'renewed-ref')
  })

  it('keeps an open sheet when its reference expires before the next Explore change', async () => {
    const renewedWorld = { ...world, worldRef: 'renewed-ref' }
    query.readExploreSnapshot.mockResolvedValue({ ...source, worlds: [renewedWorld] })
    worldReads
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...ready, world: renewedWorld })
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()

    await act(async () => {
      changed?.({ platform: 'vrchat' })
      await Promise.resolve()
    })
    await waitFor(() =>
      expect(worldReads).toHaveBeenLastCalledWith({
        platform: 'vrchat',
        worldRef: 'renewed-ref',
        reason: 'open'
      })
    )
    expect(screen.getByRole('dialog', { name: /Visible public rooms/ })).toBeTruthy()
    expect(window.vrx.cancelExploreWorld).not.toHaveBeenCalled()
  })

  it('closes the sheet if the renewed-ref open rejects', async () => {
    query.readExploreSnapshot.mockResolvedValue({
      ...source,
      worlds: [{ ...world, worldRef: 'renewed-ref' }]
    })
    worldReads.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('bridge closed'))
    render(<ExploreRoute />)

    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    await waitFor(() =>
      expect(window.vrx.cancelExploreWorld).toHaveBeenCalledWith({
        platform: 'vrchat',
        worldRef: 'renewed-ref'
      })
    )
    expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
  })

  it('advances a recovered loading sheet from its renewed ref after an Explore change', async () => {
    const renewedWorld = { ...world, worldRef: 'renewed-ref' }
    let resolveImage!: (value: string) => void
    query.requestExploreImage.mockImplementation((_platform: string, ref: string) =>
      ref === 'renewed-ref'
        ? new Promise<string>((resolve) => {
            resolveImage = resolve
          })
        : Promise.resolve(undefined)
    )
    query.readExploreSnapshot.mockResolvedValue({ ...source, worlds: [renewedWorld] })
    worldReads
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...loading, world: renewedWorld })
      .mockResolvedValueOnce({ ...ready, world: renewedWorld })
    render(<ExploreRoute />)

    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    expect(await screen.findByText('Loading visible public rooms…')).toBeTruthy()

    await act(async () => {
      changed?.({ platform: 'vrchat' })
      await Promise.resolve()
    })
    expect(worldReads).toHaveBeenLastCalledWith({
      platform: 'vrchat',
      worldRef: 'renewed-ref',
      reason: 'snapshot'
    })
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    await act(async () => {
      resolveImage('data:image/png;base64,after-ready')
    })
    expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toBe(
      'data:image/png;base64,after-ready'
    )
  })

  it('does not let an old-ref image replace recovered sheet art', async () => {
    const renewedWorld = { ...world, worldRef: 'renewed-ref' }
    let resolveOldImage!: (value: string | undefined) => void
    query.readExploreSnapshot.mockResolvedValue({ ...source, worlds: [renewedWorld] })
    query.requestExploreImage.mockImplementation((_platform: string, worldRef: string) =>
      worldRef === 'world-ref'
        ? new Promise<string | undefined>((resolve) => {
            resolveOldImage = resolve
          })
        : Promise.resolve('data:image/png;base64,renewed')
    )
    worldReads.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...ready, world: renewedWorld })
    render(<ExploreRoute />)

    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    const dialog = await screen.findByRole('dialog', {
      name: 'Visible public rooms for A world on VRChat'
    })
    await waitFor(() =>
      expect(dialog.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,renewed')
    )
    await act(async () => {
      resolveOldImage('data:image/png;base64,old')
    })
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,renewed')
  })

  it('queues invalidations during expired-ref recovery and reads the renewed ref afterward', async () => {
    const renewedWorld = { ...world, worldRef: 'renewed-ref' }
    let finishRecovery!: (value: ExplorePlatformSnapshot) => void
    query.readExploreSnapshot.mockImplementation(
      () =>
        new Promise<ExplorePlatformSnapshot>((resolve) => {
          finishRecovery = resolve
        })
    )
    worldReads.mockImplementation(({ worldRef, reason }) =>
      Promise.resolve(
        worldRef === 'world-ref'
          ? null
          : { ...(reason === 'open' ? loading : ready), world: renewedWorld }
      )
    )
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    await waitFor(() => expect(query.readExploreSnapshot).toHaveBeenCalledOnce())
    await act(async () => {
      changed?.({ platform: 'vrchat' })
      changed?.({ platform: 'vrchat' })
      await Promise.resolve()
    })
    expect(worldReads).toHaveBeenCalledOnce()
    await act(async () => {
      finishRecovery({ ...source, worlds: [renewedWorld] })
    })
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    expect(worldReads.mock.calls.map(([request]) => request)).toEqual([
      { platform: 'vrchat', worldRef: 'world-ref', reason: 'open' },
      { platform: 'vrchat', worldRef: 'renewed-ref', reason: 'open' },
      { platform: 'vrchat', worldRef: 'renewed-ref', reason: 'snapshot' }
    ])
  })

  it('does not reopen with a recovered reference after an account boundary', async () => {
    let resolveSnapshot!: (value: ExplorePlatformSnapshot) => void
    query.readExploreSnapshot.mockImplementation(
      () =>
        new Promise<ExplorePlatformSnapshot>((resolve) => {
          resolveSnapshot = resolve
        })
    )
    worldReads.mockResolvedValue(null)
    render(<ExploreRoute />)

    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    await waitFor(() => expect(query.readExploreSnapshot).toHaveBeenCalledWith('vrchat'))
    await act(async () => {
      changed?.({ platform: 'vrchat' })
      await Promise.resolve()
    })
    act(() => boundary?.({ platform: 'vrchat' }))
    await act(async () => {
      resolveSnapshot({ ...source, worlds: [{ ...world, worldRef: 'renewed-ref' }] })
    })

    expect(worldReads).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
  })

  it('does not publish an old world response after the selected platform is filtered out', async () => {
    let resolve!: (value: ExploreWorldSnapshot) => void
    worldReads.mockImplementation(
      () =>
        new Promise<ExploreWorldSnapshot>((finish) => {
          resolve = finish
        })
    )
    render(<ExploreRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    await waitFor(() => expect(worldReads).toHaveBeenCalledOnce())
    act(() => useFriendsStore.setState({ platformFilter: 'chilloutvr' }))
    await act(async () => {
      resolve(ready)
      await Promise.resolve()
    })
    expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
  })

  it.each(['unauthenticated', 'needs-2fa'] as const)(
    'shows the shared Connect gate for a selected %s platform',
    (state) => {
      auth.cvr = {
        platform: 'chilloutvr',
        state,
        accountId: null,
        displayName: null
      }
      queryClient.setQueryData(['auth-status', 'chilloutvr'], auth.cvr)
      useFriendsStore.setState({ platformFilter: 'chilloutvr' })
      useUiStore.setState({ activeTab: 'explore', settingsCategory: 'appearance' })
      render(<ExploreRoute />)

      expect(screen.getByText('Connect ChilloutVR to see popular worlds here')).toBeTruthy()
      expect(screen.queryByText('ChilloutVR discovery is unavailable.')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Go to Accounts' }))
      expect(useUiStore.getState().activeTab).toBe('settings')
      expect(useUiStore.getState().settingsCategory).toBe('accounts')
      expect(query.requestExplore).not.toHaveBeenCalled()
    }
  )

  it('keeps the source line while a selected platform’s auth is still being checked', () => {
    queryClient.setQueryData(['auth-status', 'chilloutvr'], {
      platform: 'chilloutvr',
      state: 'unauthenticated',
      accountId: null,
      displayName: null
    })
    const authQuery = queryClient.getQueryCache().find({ queryKey: ['auth-status', 'chilloutvr'] })!
    act(() => authQuery.setState({ fetchStatus: 'fetching' }))
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    render(<ExploreRoute />)

    expect(screen.queryByText('Connect ChilloutVR to see popular worlds here')).toBeNull()
    expect(screen.getByText('ChilloutVR discovery is unavailable.')).toBeTruthy()
  })

  it('reads stale auth on mount and remount without an authentication request', async () => {
    auth.cvr = {
      platform: 'chilloutvr',
      state: 'unauthenticated',
      accountId: null,
      displayName: null
    }
    queryClient.setQueryData(['auth-status', 'chilloutvr'], auth.cvr, {
      updatedAt: Date.now() - 31_000
    })
    const getAuthStatus = vi.fn(async () => auth.cvr)
    window.vrx = { ...(window.vrx ?? {}), getAuthStatus }
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    const route = (
      <QueryClientProvider client={queryClient}>
        <ExploreRoute />
      </QueryClientProvider>
    )
    const first = render(route)
    expect(screen.getByText('Connect ChilloutVR to see popular worlds here')).toBeTruthy()
    await act(async () => {
      await Promise.resolve()
    })
    first.unmount()
    render(route)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('Connect ChilloutVR to see popular worlds here')).toBeTruthy()
    expect(getAuthStatus).not.toHaveBeenCalled()
  })

  it('keeps the healthy platform cards with no line for a platform the user isn’t signed in to', () => {
    queryClient.setQueryData(['auth-status', 'chilloutvr'], {
      platform: 'chilloutvr',
      state: 'unauthenticated',
      accountId: null,
      displayName: null
    })
    // Main reports a signed-out platform as unavailable; under All that is a
    // choice, not missing data, so it adds no line.
    query.cvr = { ...source, platform: 'chilloutvr', worlds: [], status: 'unavailable' }
    render(<ExploreRoute />)
    expect(screen.getByRole('button', { name: /^a world on .*view rooms$/i })).toBeTruthy()
    expect(screen.queryByText('ChilloutVR discovery is unavailable.')).toBeNull()
    expect(query.requestExplore).not.toHaveBeenCalled()
  })

  it.each(['Close', 'Escape'] as const)(
    'restores focus on %s after an empty preview unmounts the outgoing handoff sheet',
    async (dismiss) => {
      const view = (dismissSignal: number): React.JSX.Element => (
        <>
          <button>Sibling sheet</button>
          <ExploreDashboardPreviewRoute dismissSignal={dismissSignal} />
        </>
      )
      const { rerender } = render(view(0))
      fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      await screen.findByRole('dialog', { name: /Visible public rooms/ })

      query.vrc = { ...source, worlds: [] }
      rerender(view(0))
      expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
      const sibling = screen.getByRole('button', { name: 'Sibling sheet' })
      sibling.focus()
      rerender(view(1))
      expect(document.activeElement).toBe(sibling)

      query.vrc = source
      rerender(view(1))
      const opener = screen.getByRole('button', { name: /^a world on .*view rooms$/i })
      opener.focus()
      // The resolved roster publishes asynchronously. Flush its effects before
      // Escape: dialog markup can appear before the document listener is attached.
      await act(async () => {
        fireEvent.click(opener)
      })
      await screen.findByRole('dialog', { name: /Visible public rooms/ })
      if (dismiss === 'Close') fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      else fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
      expect(document.activeElement).toBe(opener)
      expect(query.requestExplore).not.toHaveBeenCalled()
    }
  )

  it('gives the Dashboard preview the same changed-snapshot and explicit refresh behavior', async () => {
    worldReads.mockResolvedValue({ ...ready, isStale: true })
    render(<ExploreDashboardPreviewRoute />)
    fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
    expect(await screen.findByText('Showing saved results.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() =>
      expect(worldReads).toHaveBeenLastCalledWith({
        platform: 'vrchat',
        worldRef: 'world-ref',
        reason: 'manual'
      })
    )
  })

  it('keeps an empty platform’s first loading state visible beside Dashboard cached cards', () => {
    query.vrc = { ...source, status: 'loading', isStale: true }
    query.cvr = {
      ...source,
      platform: 'chilloutvr',
      worlds: [],
      status: 'loading'
    }
    render(<ExploreDashboardPreviewRoute />)

    expect(screen.getByText('A world')).toBeTruthy()
    expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)
  })

  it('keeps Dashboard cards as the routine refresh feedback while retaining source errors', () => {
    const { rerender } = render(<ExploreDashboardPreviewRoute />)
    query.vrc = { ...source, status: 'loading', isStale: true }
    query.cvr = {
      ...source,
      platform: 'chilloutvr',
      worlds: [],
      status: 'error',
      problem: 'network'
    }
    rerender(<ExploreDashboardPreviewRoute />)

    expect(screen.getByText('A world')).toBeTruthy()
    expect(screen.queryByText('Worlds loading…')).toBeNull()
    expect(screen.queryByText('VRChat results may be out of date.')).toBeNull()
    expect(screen.getByText('ChilloutVR worlds could not load.')).toBeTruthy()
  })

  it('gives a failed platform its own Retry on the Dashboard, and only there', () => {
    query.requestExplore.mockResolvedValue(undefined)
    query.cvr = { ...source, platform: 'chilloutvr', worlds: [], status: 'error' }
    const { unmount } = render(<ExploreDashboardPreviewRoute />)
    fireEvent.click(screen.getByRole('button', { name: 'Retry ChilloutVR' }))
    expect(query.requestExplore).toHaveBeenCalledExactlyOnceWith('chilloutvr', 'manual')
    expect(screen.queryByRole('button', { name: 'Retry VRChat' })).toBeNull()
    unmount()
    // Explore has its own Refresh beside the list.
    render(<ExploreRoute />)
    expect(screen.getByText('ChilloutVR worlds could not load.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry ChilloutVR' })).toBeNull()
  })
})

describe('ExploreRoute Refresh', () => {
  it('reads Refreshing… and stays off until a list’s Refresh answers', async () => {
    let answer: () => void = () => {}
    refreshWorldListMock.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (answer = () => resolve(undefined)))
    )
    useFriendsStore.setState({ platformFilter: 'vrchat' })
    render(
      <QueryClientProvider client={queryClient}>
        <ExploreRoute />
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByRole('radio', { name: 'New' }))
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh' })
    button.focus()
    fireEvent.click(button)
    const busy = screen.getByRole<HTMLButtonElement>('button', { name: 'Refreshing…' })
    // Off while it runs, yet still focusable, so keyboard focus stays on it.
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect(busy.disabled).toBe(false)
    expect(document.activeElement).toBe(busy)
    fireEvent.click(busy)
    expect(refreshWorldListMock).toHaveBeenCalledTimes(1)
    expect(refreshWorldListMock).toHaveBeenCalledWith('vrchat', 'new')

    await act(async () => answer())
    const idle = screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh' })
    expect(idle.getAttribute('aria-disabled')).toBeNull()
  })

  it('reads Refreshing… while Popular now is still finding worlds', () => {
    query.vrc = { ...source, status: 'loading' }
    const { rerender } = render(<ExploreRoute />)
    // Cards stay on screen and the status lines stay quiet (DESIGN.md §9.4).
    expect(screen.getByText('A world')).toBeTruthy()
    expect(screen.queryByText('Worlds loading…')).toBeNull()
    expect(
      screen
        .getByRole<HTMLButtonElement>('button', { name: 'Refreshing…' })
        .getAttribute('aria-disabled')
    ).toBe('true')

    query.vrc = { ...source, status: 'ready' }
    rerender(<ExploreRoute />)
    expect(
      screen
        .getByRole<HTMLButtonElement>('button', { name: 'Refresh' })
        .getAttribute('aria-disabled')
    ).toBeNull()
  })
})

for (const [label, Route] of [
  ['Explore', ExploreRoute],
  ['Dashboard', ExploreDashboardPreviewRoute]
] as const) {
  describe(`${label} shared initial world loading`, () => {
    const initial = (platform: 'vrchat' | 'chilloutvr'): ExplorePlatformSnapshot => ({
      ...source,
      platform,
      worlds: [],
      status: 'loading',
      updatedAt: null
    })

    it.each(['vrchat', 'chilloutvr'] as const)(
      'keeps one message and available cards when %s finishes first',
      (first) => {
        query.vrc = initial('vrchat')
        query.cvr = initial('chilloutvr')
        const { rerender } = render(<Route />)
        expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)

        const readySource = { ...source, platform: first, worlds: [{ ...world, platform: first }] }
        if (first === 'vrchat') query.vrc = readySource
        else query.cvr = readySource
        rerender(<Route />)
        expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)
        expect(screen.getByText('A world')).toBeTruthy()

        if (first === 'vrchat') query.cvr = { ...initial('chilloutvr'), status: 'ready' }
        else query.vrc = { ...initial('vrchat'), status: 'ready' }
        rerender(<Route />)
        expect(screen.queryByText('Worlds loading…')).toBeNull()
        expect(screen.getByText('A world')).toBeTruthy()
        expect(query.requestExplore).not.toHaveBeenCalled()
      }
    )

    it.each(['vrchat', 'chilloutvr'] as const)(
      'waits only for the selected %s source',
      (platform) => {
        useFriendsStore.setState({ platformFilter: platform })
        query.vrc = initial('vrchat')
        query.cvr = initial('chilloutvr')
        const { rerender } = render(<Route />)
        expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)
        const complete = { ...source, platform, worlds: [{ ...world, platform }] }
        if (platform === 'vrchat') query.vrc = complete
        else query.cvr = complete
        rerender(<Route />)
        expect(screen.queryByText('Worlds loading…')).toBeNull()
        expect(screen.getByText('A world')).toBeTruthy()
      }
    )

    it.each(['error', 'unavailable', 'idle'] as const)(
      'stops waiting for a %s source without hiding its sibling cards',
      (status) => {
        query.cvr = initial('chilloutvr')
        const { rerender } = render(<Route />)
        expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)
        query.cvr = { ...initial('chilloutvr'), status }
        rerender(<Route />)
        expect(screen.queryByText('Worlds loading…')).toBeNull()
        expect(screen.getByText('A world')).toBeTruthy()
        if (status === 'error')
          expect(screen.getByText('ChilloutVR worlds could not load.')).toBeTruthy()
        if (status === 'unavailable')
          expect(screen.getByText('ChilloutVR discovery is unavailable.')).toBeTruthy()
      }
    )

    it('does not wait for a source removed at logout or not yet enabled', async () => {
      query.cvr = initial('chilloutvr')
      const { rerender } = render(<Route />)
      expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)
      query.cvr = undefined
      await act(() =>
        queryClient.setQueryData(['auth-status', 'chilloutvr'], {
          platform: 'chilloutvr',
          state: 'unauthenticated'
        })
      )
      rerender(<Route />)
      expect(screen.queryByText('Worlds loading…')).toBeNull()
      expect(screen.queryByText('ChilloutVR discovery is unavailable.')).toBeNull()
      expect(screen.getByText('A world')).toBeTruthy()
      await act(() => queryClient.setQueryData(['auth-status', 'chilloutvr'], auth.cvr))
      rerender(<Route />)
      expect(screen.queryByText('Worlds loading…')).toBeNull()
      expect(query.requestExplore).not.toHaveBeenCalled()
    })
  })
}

for (const [label, Route] of [
  ['Explore', ExploreRoute],
  ['Dashboard', ExploreDashboardPreviewRoute]
] as const) {
  describe(`${label} selected-world lifetime`, () => {
    it('recovers each explicit stale-sheet refresh with the latest opaque reference', async () => {
      const renewedOnce = { ...world, worldRef: 'renewed-once' }
      const renewedTwice = { ...world, worldRef: 'renewed-twice' }
      query.readExploreSnapshot
        .mockResolvedValueOnce({ ...source, worlds: [renewedOnce] })
        .mockResolvedValueOnce({ ...source, worlds: [renewedTwice] })
      worldReads
        .mockResolvedValueOnce({ ...ready, isStale: true })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...ready, world: renewedOnce, isStale: true })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...ready, world: renewedTwice, isStale: true })
      render(<Route />)
      fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      await screen.findByText('Showing saved results.')

      fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!)
      await waitFor(() => expect(worldReads).toHaveBeenCalledTimes(3))
      fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!)
      await waitFor(() => expect(worldReads).toHaveBeenCalledTimes(5))

      expect(worldReads.mock.calls.map(([request]) => request)).toEqual([
        { platform: 'vrchat', worldRef: 'world-ref', reason: 'open' },
        { platform: 'vrchat', worldRef: 'world-ref', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-once', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-once', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-twice', reason: 'manual' }
      ])
    })

    it('coalesces duplicate manual recovery and queues its renewed-ref invalidation', async () => {
      const renewedWorld = { ...world, worldRef: 'renewed-ref' }
      let finishRecovery!: (value: ExplorePlatformSnapshot) => void
      query.readExploreSnapshot.mockImplementation(
        () =>
          new Promise<ExplorePlatformSnapshot>((resolve) => {
            finishRecovery = resolve
          })
      )
      worldReads
        .mockResolvedValueOnce({ ...ready, isStale: true })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...loading, world: renewedWorld })
        .mockResolvedValueOnce({ ...ready, world: renewedWorld })
      render(<Route />)
      fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      await screen.findByText('Showing saved results.')

      const refresh = screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!
      fireEvent.click(refresh)
      fireEvent.click(refresh)
      await waitFor(() => expect(query.readExploreSnapshot).toHaveBeenCalledOnce())
      expect(worldReads).toHaveBeenCalledTimes(2)
      await act(async () => {
        changed?.({ platform: 'vrchat' })
        changed?.({ platform: 'vrchat' })
        await Promise.resolve()
      })

      await act(async () => {
        finishRecovery({ ...source, worlds: [renewedWorld] })
      })
      await waitFor(() => expect(worldReads).toHaveBeenCalledTimes(4))
      expect(worldReads.mock.calls.map(([request]) => request)).toEqual([
        { platform: 'vrchat', worldRef: 'world-ref', reason: 'open' },
        { platform: 'vrchat', worldRef: 'world-ref', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-ref', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-ref', reason: 'snapshot' }
      ])
    })

    it('defers an invalidation that arrives before the manual expiry result', async () => {
      const renewedWorld = { ...world, worldRef: 'renewed-ref' }
      let finishManual!: (value: null) => void
      query.readExploreSnapshot.mockResolvedValue({ ...source, worlds: [renewedWorld] })
      worldReads
        .mockResolvedValueOnce({ ...ready, isStale: true })
        .mockImplementationOnce(
          () =>
            new Promise<null>((resolve) => {
              finishManual = resolve
            })
        )
        .mockResolvedValueOnce({ ...loading, world: renewedWorld })
        .mockResolvedValueOnce({ ...ready, world: renewedWorld })
      render(<Route />)
      fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      await screen.findByText('Showing saved results.')
      fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!)
      await waitFor(() => expect(worldReads).toHaveBeenCalledTimes(2))

      await act(async () => {
        changed?.({ platform: 'vrchat' })
        changed?.({ platform: 'vrchat' })
        await Promise.resolve()
      })
      expect(worldReads).toHaveBeenCalledTimes(2)
      expect(query.readExploreSnapshot).not.toHaveBeenCalled()

      await act(async () => {
        finishManual(null)
      })
      await waitFor(() => expect(worldReads).toHaveBeenCalledTimes(4))
      expect(worldReads.mock.calls.map(([request]) => request)).toEqual([
        { platform: 'vrchat', worldRef: 'world-ref', reason: 'open' },
        { platform: 'vrchat', worldRef: 'world-ref', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-ref', reason: 'manual' },
        { platform: 'vrchat', worldRef: 'renewed-ref', reason: 'snapshot' }
      ])
    })

    it('closes instead of publishing a manual expired-ref recovery after a boundary', async () => {
      const renewedWorld = { ...world, worldRef: 'renewed-ref' }
      let finishRecovery!: (value: ExplorePlatformSnapshot) => void
      query.readExploreSnapshot.mockImplementation(
        () =>
          new Promise<ExplorePlatformSnapshot>((resolve) => {
            finishRecovery = resolve
          })
      )
      worldReads.mockResolvedValueOnce({ ...ready, isStale: true }).mockResolvedValueOnce(null)
      render(<Route />)
      fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      await screen.findByText('Showing saved results.')
      fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!)
      await waitFor(() => expect(query.readExploreSnapshot).toHaveBeenCalledOnce())

      act(() => boundary?.({ platform: 'vrchat' }))
      await act(async () => {
        finishRecovery({ ...source, worlds: [renewedWorld] })
      })
      expect(worldReads).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
    })

    it('keeps the final changed snapshot when an older open reply arrives last', async () => {
      let finishOpen!: (value: ExploreWorldSnapshot) => void
      worldReads.mockImplementationOnce(
        () =>
          new Promise<ExploreWorldSnapshot>((resolve) => {
            finishOpen = resolve
          })
      )
      render(<Route />)
      fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      worldReads.mockResolvedValueOnce({ ...ready, updatedAt: Date.now() })
      await act(async () => {
        changed?.({ platform: 'vrchat' })
      })
      expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy()
      await act(async () => {
        finishOpen(loading)
      })
      expect(screen.queryByText('Loading visible public rooms…')).toBeNull()
      expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy()
    })

    for (const reason of ['manual', 'snapshot'] as const) {
      for (const end of ['close', 'boundary', 'filter'] as const) {
        it(`discards a delayed ${reason} response after ${end}`, async () => {
          worldReads.mockResolvedValueOnce({ ...ready, isStale: true })
          render(<Route />)
          fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
          await screen.findByRole('dialog', { name: /Visible public rooms/ })
          let finish!: (value: ExploreWorldSnapshot) => void
          worldReads.mockImplementationOnce(
            () =>
              new Promise<ExploreWorldSnapshot>((resolve) => {
                finish = resolve
              })
          )
          if (reason === 'manual') {
            fireEvent.click(screen.getAllByRole('button', { name: 'Refresh' }).at(-1)!)
          } else {
            act(() => changed?.({ platform: 'vrchat' }))
          }
          if (end === 'close') fireEvent.click(screen.getByRole('button', { name: 'Close' }))
          else if (end === 'boundary') act(() => boundary?.({ platform: 'vrchat' }))
          else act(() => useFriendsStore.setState({ platformFilter: 'chilloutvr' }))
          await act(async () => {
            finish(ready)
          })
          expect(screen.queryByRole('dialog', { name: /Visible public rooms/ })).toBeNull()
          expect(window.vrx.cancelExploreWorld).toHaveBeenCalledWith({
            platform: 'vrchat',
            worldRef: 'world-ref'
          })
        })
      }
    }

    it('marks a held sheet stale locally without another bridge read', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(1_000_000)
      worldReads.mockResolvedValue({ ...ready, updatedAt: Date.now() })
      render(<Route />)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^a world on .*view rooms$/i }))
      })
      const joinButton = screen.getByRole<HTMLButtonElement>('button', { name: 'Join' })
      expect(joinButton.disabled).toBe(false)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000)
      })
      expect(joinButton.disabled).toBe(true)
      expect(worldReads).toHaveBeenCalledOnce()
    })
  })
}

describe('ExploreDashboardPreviewRoute card cap', () => {
  function worlds(count: number): ExploreWorld[] {
    return Array.from({ length: count }, (_, index) => ({
      ...world,
      worldId: `world-${index}`,
      worldRef: `ref-${index}`,
      name: `World ${index}`,
      activity: {
        state: 'complete' as const,
        value: count - index,
        source: 'vrc-world-occupants' as const
      }
    }))
  }

  function cards(): NodeListOf<Element> {
    return document.querySelectorAll(
      '[data-section="popular"] .dashboard-cards [data-explore-sheet-opener]'
    )
  }

  it('stops a half-width picture row at two cards', () => {
    pane.width = 3200
    query.vrc = { ...source, worlds: worlds(6) }
    render(<ExploreDashboardPreviewRoute span={3} cardLayout="card" />)
    expect(cards()).toHaveLength(2)
    expect(
      document
        .querySelector<HTMLElement>('.dashboard-cards-grid')
        ?.style.getPropertyValue('--dashboard-card-columns')
    ).toBe('2')
  })

  it('fills a full-width picture row', () => {
    pane.width = 3200
    query.vrc = { ...source, worlds: worlds(6) }
    render(<ExploreDashboardPreviewRoute span={6} cardLayout="card" />)
    expect(cards().length).toBeGreaterThan(2)
  })

  it('keeps a full-width compact row at two cards', () => {
    pane.width = 3200
    query.vrc = { ...source, worlds: worlds(6) }
    render(<ExploreDashboardPreviewRoute span={6} cardLayout="bar" />)
    expect(cards()).toHaveLength(2)
  })
})
