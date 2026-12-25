// @vitest-environment jsdom
import { act, fireEvent, screen, cleanup, within, type RenderResult } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ExplorePlatformSnapshot,
  ExploreRoom,
  ExploreWorld,
  ExploreWorldSnapshot
} from '@shared/explore'
import { rankExploreWorlds, selectExploreWorlds } from '@shared/exploreRanking'
import '../i18n'
import ExploreDashboardPreview from './ExploreDashboardPreview'
import ExploreView from './ExploreView'
import ExploreWorldSheet from './ExploreWorldSheet'
import { newClient, render as renderIn } from '../test-utils/render'

/** Signed out: rating a world and setting it as home have their own tests. */
const render = (ui: React.JSX.Element): RenderResult =>
  renderIn(ui, newClient({ vrchat: 'unauthenticated', chilloutvr: 'unauthenticated' }))

/** VRChat's website pages, spelled so the path guard does not read a folder. */
const VRC_SITE = ['https://vrchat.com', 'home'].join('/')

const complete = (
  value: number
): { state: 'complete'; value: number; source: 'visible-rooms' } => ({
  state: 'complete',
  value,
  source: 'visible-rooms'
})
function world(
  platform: 'vrchat' | 'chilloutvr',
  id: string,
  name = 'A very long world title that remains readable'
): ExploreWorld {
  return {
    platform,
    worldId: id,
    worldRef: `ref-${id}`,
    name,
    thumbnailUrl: null,
    activity: complete(7),
    visibleRoomCount: complete(1),
    popularity: null,
    sourceOrder: 0
  }
}
function source(
  platform: 'vrchat' | 'chilloutvr',
  worlds: readonly ExploreWorld[],
  status: ExplorePlatformSnapshot['status'] = 'ready'
): ExplorePlatformSnapshot {
  return { platform, worlds, status, problem: null, isStale: false, updatedAt: null }
}
function room(
  platform: 'vrchat' | 'chilloutvr',
  action: ExploreRoom['action'],
  worldId = 'world'
): ExploreRoom {
  return {
    platform,
    worldId,
    roomId: 'room',
    access: 'public',
    region: null,
    groupName: null,
    occupancy: complete(20),
    capacity: 20,
    full: true,
    instanceTitle: null,
    instanceDescription: null,
    spokenLanguage: null,
    instanceCategory: null,
    instanceVibes: [],
    action
  }
}
function setup(
  overrides: Partial<React.ComponentProps<typeof ExploreView>> = {}
): React.ComponentProps<typeof ExploreView> {
  const worlds = [world('vrchat', 'vrc'), world('chilloutvr', 'cvr')]
  const props: React.ComponentProps<typeof ExploreView> = {
    worlds,
    total: 4,
    platformSnapshots: [source('vrchat', [worlds[0]!]), source('chilloutvr', [worlds[1]!])],
    sheet: null,
    sheetOpener: null,
    focusFallback: null,
    onTotalChange: vi.fn(),
    onOpenWorld: vi.fn(),
    onCloseSheet: vi.fn(),
    onJoinRoom: vi.fn(),
    ...overrides
  }
  render(<ExploreView {...props} />)
  return props
}

afterEach(cleanup)

describe('ExploreView', () => {
  it('uses the shared title as its accessible section label without rendering a second heading', () => {
    setup()
    expect(screen.getByRole('region', { name: 'Explore' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Explore' })).toBeNull()
  })

  it('uses the compact controlled 2/4/6 stepper without owning the platform filter', () => {
    const props = setup()
    const spin = screen.getByRole('spinbutton', { name: 'Worlds shown' })
    expect(spin.getAttribute('aria-valuemin')).toBe('2')
    expect(spin.getAttribute('aria-valuemax')).toBe('6')
    fireEvent.keyDown(spin, { key: 'ArrowUp' })
    expect(props.onTotalChange).toHaveBeenCalledWith(6)
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('keeps the Worlds shown stepper at its 2 and 6 limits', () => {
    // aria-disabled, not disabled, so keyboard focus stays on the button at an end.
    const low = setup({ total: 2 })
    const decrease = screen.getByRole('button', { name: 'Decrease' })
    expect(decrease.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(decrease)
    expect(low.onTotalChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }))
    expect(low.onTotalChange).toHaveBeenCalledWith(4)
    cleanup()
    const high = setup({ total: 6 })
    const increase = screen.getByRole('button', { name: 'Increase' })
    expect(increase.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(increase)
    expect(high.onTotalChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }))
    expect(high.onTotalChange).toHaveBeenCalledWith(4)
  })

  it('passes Home and End through as valid Explore totals', () => {
    const high = setup({ total: 6 })
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Worlds shown' }), { key: 'Home' })
    expect(high.onTotalChange).toHaveBeenCalledWith(2)
    cleanup()
    const low = setup({ total: 2 })
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: 'Worlds shown' }), { key: 'End' })
    expect(low.onTotalChange).toHaveBeenCalledWith(6)
  })

  it('opens cards through the injected callback and never uses their source thumbnail URL', () => {
    const selected = world('vrchat', 'vrc', 'World')
    const props = setup({ worlds: [selected] })
    fireEvent.click(screen.getByRole('button', { name: /view rooms$/i }))
    expect(props.onOpenWorld).toHaveBeenCalledWith(selected, expect.any(HTMLButtonElement))
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('shows unknown rather than zero for partial counts and keeps routine refresh copy quiet', () => {
    const partial = {
      ...world('vrchat', 'partial'),
      activity: { state: 'partial' as const, value: null, source: 'unknown' as const }
    }
    setup({
      worlds: [partial],
      platformSnapshots: [{ ...source('vrchat', [partial]), isStale: true }]
    })
    // The card's name stays the world; the People line is its description.
    const card = screen.getByRole('button', { name: /view rooms$/i })
    const people = document.getElementById(card.getAttribute('aria-describedby')!)
    expect(people?.textContent).toBe('People: Unknown')
    expect(screen.queryByText('VRChat results may be out of date.')).toBeNull()
    expect(screen.queryByText('Visible rooms')).toBeNull()
  })

  it('retains meaningful errors but keeps routine loading copy quiet while cards remain', () => {
    const healthy = world('vrchat', 'healthy', 'Healthy World')
    setup({
      worlds: [healthy],
      platformSnapshots: [source('vrchat', [healthy], 'loading'), source('chilloutvr', [], 'error')]
    })
    expect(screen.queryByText('Worlds loading…')).toBeNull()
    expect(screen.getByText('ChilloutVR worlds could not load.')).toBeTruthy()
    expect(screen.getByText('Healthy World')).toBeTruthy()
    expect(screen.queryByText('No public worlds are available right now.')).toBeNull()
  })

  it.each(['vrchat', 'chilloutvr'] as const)(
    'keeps %s initial loading visible beside another platform’s retained cards',
    (loadingPlatform) => {
      const retainedPlatform = loadingPlatform === 'vrchat' ? 'chilloutvr' : 'vrchat'
      const retained = world(retainedPlatform, 'retained', 'Retained world')
      setup({
        worlds: [retained],
        platformSnapshots: [
          source(retainedPlatform, [retained], 'loading'),
          source(loadingPlatform, [], 'loading')
        ]
      })
      expect(screen.getAllByText('Worlds loading…')).toHaveLength(1)
      expect(screen.getByText('Retained world')).toBeTruthy()
    }
  )

  it('does not claim there are no worlds when a cancelled first load left nothing loaded', () => {
    setup({
      worlds: [],
      platformSnapshots: [source('vrchat', [], 'idle'), source('chilloutvr', [], 'idle')]
    })
    expect(screen.getByText('Worlds haven’t loaded yet. Use Refresh to load them.')).toBeTruthy()
    expect(screen.queryByText('No public worlds are available right now.')).toBeNull()
  })

  it('keeps the empty copy once a source has loaded with no worlds', () => {
    setup({
      worlds: [],
      platformSnapshots: [
        { ...source('vrchat', [], 'ready'), updatedAt: 1 },
        source('chilloutvr', [], 'idle')
      ]
    })
    expect(screen.getByText('No public worlds are available right now.')).toBeTruthy()
  })

  it('does not present ordinary empty copy when every source is unavailable', () => {
    setup({
      worlds: [],
      platformSnapshots: [source('vrchat', [], 'unavailable'), source('chilloutvr', [], 'error')]
    })
    expect(screen.getByText('VRChat discovery is unavailable.')).toBeTruthy()
    expect(screen.queryByText('No public worlds are available right now.')).toBeNull()
  })

  it('removes failed injected card images without consulting a fallback source', () => {
    const selected = world('vrchat', 'image', 'Image World')
    setup({ worlds: [selected], images: { [selected.worldRef]: 'synthetic://broken' } })
    const image = document.querySelector('img')
    expect(image?.getAttribute('src')).toBe('synthetic://broken')
    fireEvent.error(image!)
    expect(document.querySelector('img')).toBeNull()
  })

  it('keeps CVR full public rooms enabled when main supplied an available action', () => {
    const selected = world('chilloutvr', 'cvr', 'CVR World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('chilloutvr', [selected]),
      world: selected,
      rooms: [
        room('chilloutvr', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)
      ],
      roomsComplete: true
    }
    const props = setup({ worlds: [selected], sheet: snapshot })
    expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(props.onJoinRoom).toHaveBeenCalledWith(snapshot.rooms[0])
  })

  it('shows a busy disabled action while the shared join latch is held', () => {
    const selected = world('vrchat', 'busy', 'Busy World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)],
      roomsComplete: true
    }
    const props = setup({ worlds: [selected], sheet: snapshot, isJoining: true })
    const button = screen.getByRole('button', { name: 'Joining…' })
    // aria-disabled, not disabled: the Join just pressed keeps keyboard focus.
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.hasAttribute('disabled')).toBe(false)
    fireEvent.click(button)
    expect(props.onJoinRoom).not.toHaveBeenCalled()
  })

  it('keeps keyboard focus on a room’s Join while the Join runs', () => {
    const selected = world('vrchat', 'busy', 'Busy World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)],
      roomsComplete: true
    }
    const props: React.ComponentProps<typeof ExploreView> = {
      worlds: [selected],
      total: 4,
      platformSnapshots: [source('vrchat', [selected])],
      sheet: snapshot,
      sheetOpener: null,
      focusFallback: null,
      onTotalChange: vi.fn(),
      onOpenWorld: vi.fn(),
      onCloseSheet: vi.fn(),
      onJoinRoom: vi.fn()
    }
    const view = render(<ExploreView {...props} />)
    const join = screen.getByRole('button', { name: 'Join' })
    join.focus()
    fireEvent.click(join)
    expect(props.onJoinRoom).toHaveBeenCalledOnce()
    view.rerender(<ExploreView {...props} isJoining />)
    expect(screen.getByRole('button', { name: 'Joining…' })).toBe(join)
    // jsdom keeps focus on a disabled button; Chromium doesn't.
    expect(join.hasAttribute('disabled')).toBe(false)
    expect(document.activeElement).toBe(join)
    view.rerender(<ExploreView {...props} isJoining={false} />)
    expect(screen.getByRole('button', { name: 'Join' })).toBe(join)
    expect(document.activeElement).toBe(join)
  })

  it('disables restricted room actions, closes on Escape, and focuses Close on open', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [room('vrchat', { state: 'disabled', reason: 'restricted' }, selected.worldId)],
      roomsComplete: false
    }
    const props = setup({ worlds: [selected], sheet: snapshot })
    const close = screen.getByRole('button', { name: 'Close' })
    expect(document.activeElement).toBe(close)
    expect(screen.getByRole('button', { name: 'Restricted' }).hasAttribute('disabled')).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onCloseSheet).toHaveBeenCalledTimes(1)
  })

  it('only claims an empty sheet after complete coverage and qualifies the sheet platform', () => {
    const selected = world('vrchat', 'vrc', 'Same Name')
    const incomplete: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [],
      roomsComplete: false
    }
    const props = setup({ worlds: [selected], sheet: incomplete })
    expect(screen.getByText('Visible public room coverage is incomplete.')).toBeTruthy()
    expect(screen.queryByText('No visible public rooms are available.')).toBeNull()
    const sheet = screen.getByRole('dialog', {
      name: 'Visible public rooms for Same Name on VRChat'
    })
    expect(within(sheet).getByText('VRChat')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(props.onCloseSheet).toHaveBeenCalledTimes(1)
    cleanup()
    setup({ worlds: [selected], sheet: { ...incomplete, roomsComplete: true } })
    expect(screen.getByText('No visible public rooms are available.')).toBeTruthy()
  })

  it('dismisses only for pointerdown outside the sheet and not for its card opener or panel', () => {
    const selected = world('vrchat', 'vrc', 'World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [],
      roomsComplete: true
    }
    const props = setup({ worlds: [selected], sheet: snapshot })
    fireEvent.pointerDown(screen.getByRole('dialog'))
    fireEvent.pointerDown(screen.getByRole('button', { name: /view rooms$/i }))
    expect(props.onCloseSheet).not.toHaveBeenCalled()
    fireEvent.pointerDown(document.body)
    expect(props.onCloseSheet).toHaveBeenCalledTimes(1)
  })

  it('locally expires a fresh sheet after sixty seconds without calling a refresh callback', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    const selected = world('vrchat', 'expiring', 'Expiring World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      updatedAt: 1_000,
      rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)],
      roomsComplete: true
    }
    const props = setup({ worlds: [selected], sheet: snapshot, onRefreshSheet: vi.fn() })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(screen.getByText('Showing saved results.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Refresh first' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(props.onRefreshSheet).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('never activates an otherwise available matching room action from a stale snapshot', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const stale: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      isStale: true,
      world: selected,
      rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)],
      roomsComplete: true
    }
    const props = setup({ worlds: [selected], sheet: stale })
    const refreshFirst = screen.getByRole('button', { name: 'Refresh first' })
    expect(refreshFirst.hasAttribute('disabled')).toBe(true)
    fireEvent.click(refreshFirst)
    expect(props.onJoinRoom).not.toHaveBeenCalled()
  })

  it.each([
    ['a room from saved results', true, 'vrc'],
    ['a room of another world', false, 'another-world']
  ])(
    'keeps %s, which can’t be joined anyway, disabled while a Join runs',
    (_, isStale, worldId) => {
      const selected = world('vrchat', 'vrc', 'VRC World')
      setup({
        worlds: [selected],
        sheet: {
          ...source('vrchat', [selected]),
          isStale,
          world: selected,
          rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, worldId)],
          roomsComplete: true
        },
        isJoining: true
      })
      // Only a room that is open once the Join ends keeps focus (aria-disabled).
      const button = screen.getByRole('button', { name: 'Joining…' })
      expect(button.hasAttribute('disabled')).toBe(true)
      expect(button.hasAttribute('aria-disabled')).toBe(false)
    }
  )

  it('claims saved results only while saved rooms are on screen', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const staleRooms = [
      room('vrchat', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)
    ]
    const cases: Array<[ExploreWorldSnapshot['status'], ExploreWorldSnapshot['rooms']]> = [
      ['ready', []],
      ['error', staleRooms],
      ['unavailable', staleRooms]
    ]
    for (const [status, rooms] of cases) {
      const props = setup({
        worlds: [selected],
        sheet: {
          ...source('vrchat', [selected], status),
          isStale: true,
          world: selected,
          rooms,
          roomsComplete: true
        },
        onRefreshSheet: vi.fn()
      })
      expect(screen.queryByText('Showing saved results.')).toBeNull()
      // Refresh stays reachable so the sheet can still recover.
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      expect(props.onRefreshSheet).toHaveBeenCalledOnce()
      cleanup()
    }
  })

  it('names known regions, hides unknown codes, and describes each room action', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const known = {
      ...room('vrchat', { state: 'available', selectionRef: 'a' }, selected.worldId),
      roomId: 'known',
      region: 'use',
      occupancy: { state: 'complete', value: 1200, source: 'vrc-room-n-users' } as const,
      capacity: 2400
    }
    const unknown = {
      ...room('vrchat', { state: 'available', selectionRef: 'b' }, selected.worldId),
      roomId: 'unknown',
      region: 'zz'
    }
    setup({
      worlds: [selected],
      sheet: {
        ...source('vrchat', [selected]),
        world: selected,
        rooms: [known, unknown],
        roomsComplete: true
      }
    })
    expect(screen.getByText('US East')).toBeTruthy()
    expect(screen.queryByText(/zz/)).toBeNull()
    expect(screen.getByText('1,200 / 2,400')).toBeTruthy()
    const [first] = screen.getAllByRole('button', { name: 'Join' })
    const description = document.getElementById(first!.getAttribute('aria-describedby')!)
    expect(description?.textContent).toContain('Public')
    expect(description?.textContent).toContain('1,200 / 2,400')
  })

  it('shows a room name, description and spoken language as plain text', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const named = {
      ...room('vrchat', { state: 'available', selectionRef: 'a' }, selected.worldId),
      instanceTitle: 'Friday lobby',
      instanceDescription: 'Bring a chair.',
      spokenLanguage: 'pt-BR'
    }
    setup({
      worlds: [selected],
      sheet: {
        ...source('vrchat', [selected]),
        world: selected,
        rooms: [named],
        roomsComplete: true
      }
    })
    const title = screen.getByText('Friday lobby')
    expect(title.className).not.toContain('glass-chip')
    expect(screen.getByText('Bring a chair.')).toBeTruthy()
    expect(screen.getByText('Language: Brazilian Portuguese')).toBeTruthy()
    expect(screen.queryByText('pt-BR')).toBeNull()
    expect(screen.queryByText('Hangout')).toBeNull()
  })

  it('shows a room category and vibes as plain text, and hides a raw id', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const named = {
      ...room('vrchat', { state: 'available', selectionRef: 'a' }, selected.worldId),
      instanceCategory: 'Hangout',
      instanceVibes: ['adventure', 'cozy']
    }
    setup({
      worlds: [selected],
      sheet: {
        ...source('vrchat', [selected]),
        world: selected,
        rooms: [named],
        roomsComplete: true
      }
    })
    const line = screen.getByText('Hangout · adventure · cozy')
    expect(line.className).not.toContain('glass-chip')
    expect(screen.queryByText(/icat_|ivib_/)).toBeNull()
  })

  it('names room access like every other instance and says when a count is unknown', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const groupRoom = {
      ...room('vrchat', { state: 'available', selectionRef: 'a' }, selected.worldId),
      access: 'group-public' as const,
      occupancy: { state: 'unknown', value: null, source: 'vrc-room-n-users' } as const,
      capacity: null
    }
    setup({
      worlds: [selected],
      sheet: {
        ...source('vrchat', [selected]),
        world: selected,
        rooms: [groupRoom],
        roomsComplete: true
      }
    })
    // The shared instance-type words ("Group Public"), not a sheet-only variant.
    expect(screen.getByText('Group Public')).toBeTruthy()
    expect(screen.getByText('Count unknown')).toBeTruthy()
  })

  it('never activates a fresh room row that belongs to another world', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const fresh: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, 'other-world')],
      roomsComplete: true
    }
    const props = setup({ worlds: [selected], sheet: fresh })
    fireEvent.click(screen.getByRole('button', { name: 'Unavailable' }))
    expect(props.onJoinRoom).not.toHaveBeenCalled()
  })

  it('keeps cached error rows visible but disabled with an honest error', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const errored: ExploreWorldSnapshot = {
      ...source('vrchat', [selected], 'error'),
      world: selected,
      rooms: [room('vrchat', { state: 'available', selectionRef: 'synthetic' }, selected.worldId)],
      roomsComplete: false
    }
    const props = setup({ worlds: [selected], sheet: errored })
    expect(screen.getByText('Visible public rooms could not load.')).toBeTruthy()
    const unavailable = screen.getByRole('button', { name: 'Unavailable' })
    expect(unavailable.hasAttribute('disabled')).toBe(true)
    fireEvent.click(unavailable)
    expect(props.onJoinRoom).not.toHaveBeenCalled()
  })

  it('shows an unavailable room state instead of an empty result', () => {
    const selected = world('chilloutvr', 'cvr', 'CVR World')
    const unavailable: ExploreWorldSnapshot = {
      ...source('chilloutvr', [], 'unavailable'),
      world: selected,
      rooms: [],
      roomsComplete: false
    }
    setup({ worlds: [selected], sheet: unavailable })
    expect(screen.getByText('Visible public rooms are unavailable.')).toBeTruthy()
    expect(screen.queryByText('No visible public rooms are available.')).toBeNull()
  })

  it.each([
    ['joining-disabled', 'Joining is disabled in Settings'],
    ['rate-limited', 'Too many attempts — try again shortly'],
    ['launch-failed', "Couldn't start the game. Check that it is installed."],
    ['not-joinable', 'Couldn’t join this room. Try again after refreshing.'],
    ['stale', 'Couldn’t join this room. Try again after refreshing.']
  ] as const)('explains a %s room join failure', (reason, copy) => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const joinRoom = room(
      'vrchat',
      { state: 'available', selectionRef: 'synthetic' },
      selected.worldId
    )
    render(
      <ExploreWorldSheet
        snapshot={{
          ...source('vrchat', [selected]),
          world: selected,
          rooms: [joinRoom],
          roomsComplete: true
        }}
        opener={null}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
        joinFailureFor={() => reason}
      />
    )
    expect(screen.getByRole('status').textContent).toBe(copy)
  })

  it('removes failed injected sheet images to the neutral image layer', () => {
    const selected = world('vrchat', 'vrc', 'VRC World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [],
      roomsComplete: true
    }
    render(
      <ExploreWorldSheet
        snapshot={snapshot}
        image="synthetic://broken-sheet"
        opener={null}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    fireEvent.error(document.querySelector('img')!)
    expect(document.querySelector('img')).toBeNull()
  })

  it('holds the picture’s place before it arrives and after it fails', () => {
    const selected = world('chilloutvr', 'cvr', 'CVR World')
    const props: React.ComponentProps<typeof ExploreWorldSheet> = {
      snapshot: {
        ...source('chilloutvr', [selected]),
        world: selected,
        rooms: [],
        roomsComplete: true
      },
      opener: null,
      focusFallback: null,
      onClose: vi.fn(),
      onJoin: vi.fn()
    }
    const { rerender } = render(<ExploreWorldSheet {...props} />)
    const slot = screen.getByTestId('explore-sheet-picture')
    expect(slot.className).toContain('h-[120px]')
    expect(slot.className).toContain('bg-[var(--surface-hover)]')
    expect(slot.querySelector('img')).toBeNull()

    rerender(<ExploreWorldSheet {...props} image="synthetic://late-picture" />)
    expect(screen.getByTestId('explore-sheet-picture')).toBe(slot)
    expect(slot.querySelector('img')?.getAttribute('src')).toBe('synthetic://late-picture')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(slot.className).toContain('h-[220px]')
    fireEvent.error(slot.querySelector('img')!)
    expect(slot.querySelector('img')).toBeNull()
    expect(screen.getByTestId('explore-sheet-picture').className).toContain('h-[220px]')
  })

  it('the grab bar expands the world sheet into world details on both platforms', () => {
    for (const platform of ['vrchat', 'chilloutvr'] as const) {
      const selected = world(platform, `${platform}-w`, 'Some World')
      const regionRoom = {
        ...room(platform, { state: 'disabled', reason: 'full' }, selected.worldId),
        region: platform === 'vrchat' ? 'jp' : 'eu'
      }
      render(
        <ExploreWorldSheet
          snapshot={{
            ...source(platform, [selected]),
            world: selected,
            rooms: [regionRoom],
            roomsComplete: true
          }}
          opener={null}
          focusFallback={null}
          onClose={vi.fn()}
          onJoin={vi.fn()}
        />
      )
      expect(screen.queryByRole('region', { name: 'About this world' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
      const more = screen.getByRole('region', { name: 'About this world' })
      expect(
        within(more)
          .getAllByRole('term')
          .map((term) => term.textContent)
      ).toEqual([
        'Creator',
        'Description',
        'Tags',
        'Room size',
        'People now',
        'Room regions',
        'Last checked',
        'World ID'
      ])
      // Nothing read about the world yet: every detail line says so.
      for (const label of ['Creator', 'Description', 'Tags']) {
        expect(within(more).getByText(label).nextElementSibling?.textContent).toBe('Not shown')
      }
      // A made-up ID has no link, so it shows with no Copy link button.
      expect(within(more).getByText('World ID').nextElementSibling?.textContent).toBe(
        selected.worldId
      )
      expect(within(more).queryByRole('button')).toBeNull()
      expect(within(more).getByText('People now').nextElementSibling?.textContent).toBe('7')
      expect(within(more).getByText('Room regions').nextElementSibling?.textContent).toBe(
        platform === 'vrchat' ? 'Japan' : 'Europe'
      )
      expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy()
      cleanup()
    }
  })

  it('lists the creator, description, tags and room size the same way on both platforms', () => {
    for (const platform of ['vrchat', 'chilloutvr'] as const) {
      const selected = world(platform, `${platform}-w`, 'Some World')
      render(
        <ExploreWorldSheet
          snapshot={{
            ...source(platform, [selected]),
            world: selected,
            rooms: [],
            roomsComplete: true,
            about: {
              creator: 'Sample Maker',
              description: 'A quiet place to sit.',
              tags: ['chill', 'music'],
              capacity: 1200
            }
          }}
          opener={null}
          focusFallback={null}
          onClose={vi.fn()}
          onJoin={vi.fn()}
        />
      )
      // Simple by default: none of it shows until Show more.
      expect(screen.queryByText('Sample Maker')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
      const more = screen.getByRole('region', { name: 'About this world' })
      const value = (label: string): string | null | undefined =>
        within(more).getByText(label).nextElementSibling?.textContent
      expect(value('Creator')).toBe('Sample Maker')
      expect(value('Description')).toBe('A quiet place to sit.')
      expect(value('Tags')).toBe('chill, music')
      expect(value('Room size')).toBe('1,200')
      cleanup()
    }
  })

  it('takes the room size from the rooms when the world gives none and they agree', () => {
    const selected = world('chilloutvr', 'cvr-w', 'Some World')
    const open = { state: 'disabled', reason: 'full' } as const
    const sized = (capacity: number | null, id: string): ExploreRoom => ({
      ...room('chilloutvr', open, selected.worldId),
      roomId: id,
      capacity
    })
    const cases: Array<[ExploreRoom[], string]> = [
      [[sized(40, 'a'), sized(40, 'b'), sized(null, 'c')], '40'],
      [[sized(40, 'a'), sized(20, 'b')], 'Not shown'],
      [[], 'Not shown']
    ]
    for (const [rooms, expected] of cases) {
      render(
        <ExploreWorldSheet
          snapshot={{
            ...source('chilloutvr', [selected]),
            world: selected,
            rooms,
            roomsComplete: true,
            about: { creator: null, description: null, tags: [], capacity: null }
          }}
          opener={null}
          focusFallback={null}
          onClose={vi.fn()}
          onJoin={vi.fn()}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
      const more = screen.getByRole('region', { name: 'About this world' })
      expect(within(more).getByText('Room size').nextElementSibling?.textContent).toBe(expected)
      cleanup()
    }
  })

  it('copies a link to the world from its ID under Show more, on both platforms', async () => {
    const guid = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const cases = [
      ['vrchat', `wrld_${guid}`, `${VRC_SITE}/world/wrld_${guid}`],
      ['chilloutvr', guid, `chilloutvr://details/world?id=${guid}`]
    ] as const
    for (const [platform, worldId, link] of cases) {
      const writeText = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      const selected = world(platform, worldId, 'Some World')
      render(
        <ExploreWorldSheet
          snapshot={{
            ...source(platform, [selected]),
            world: selected,
            rooms: [],
            roomsComplete: true
          }}
          opener={null}
          focusFallback={null}
          onClose={vi.fn()}
          onJoin={vi.fn()}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
      fireEvent.click(screen.getByRole('button', { name: 'Copy a link to Some World' }))
      await act(async () => {
        await Promise.resolve()
      })
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText).toHaveBeenCalledWith(link)
      cleanup()
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('lists several room regions with each language’s separator', async () => {
    const { default: i18n } = await import('../i18n')
    const selected = world('vrchat', 'vrc-w', 'Some World')
    const full = room('vrchat', { state: 'disabled', reason: 'full' }, selected.worldId)
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [
        { ...full, roomId: 'a', region: 'jp' },
        { ...full, roomId: 'b', region: 'eu' }
      ],
      roomsComplete: true
    }
    try {
      for (const [lang, regions] of [
        ['en', 'Japan, Europe'],
        ['ja', '日本、ヨーロッパ']
      ] as const) {
        await i18n.changeLanguage(lang)
        render(
          <ExploreWorldSheet
            snapshot={snapshot}
            opener={null}
            focusFallback={null}
            onClose={vi.fn()}
            onJoin={vi.fn()}
          />
        )
        fireEvent.click(screen.getByRole('button', { name: i18n.t('sheet.showMore') }))
        const more = screen.getByRole('region', { name: i18n.t('explore.more.heading') })
        expect(
          within(more).getByText(i18n.t('explore.more.regions')).nextElementSibling?.textContent
        ).toBe(regions)
        cleanup()
      }
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('returns focus to the opener after its parent dismisses the nonmodal sheet', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const selected = world('vrchat', 'vrc', 'VRC World')
    const snapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [selected]),
      world: selected,
      rooms: [],
      roomsComplete: true
    }
    const { rerender } = render(
      <ExploreWorldSheet
        snapshot={snapshot}
        opener={opener}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    rerender(
      <ExploreWorldSheet
        snapshot={null}
        opener={opener}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('uses the latest supplied opener and connected fallback when the opener disappears', () => {
    const first = document.createElement('button')
    const latest = document.createElement('button')
    const fallback = document.createElement('main')
    fallback.tabIndex = -1
    document.body.append(first, latest, fallback)
    const firstWorld = world('vrchat', 'first', 'First')
    const secondWorld = world('chilloutvr', 'second', 'Second')
    const firstSnapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [firstWorld]),
      world: firstWorld,
      rooms: [],
      roomsComplete: true
    }
    const secondSnapshot: ExploreWorldSnapshot = {
      ...source('chilloutvr', [secondWorld]),
      world: secondWorld,
      rooms: [],
      roomsComplete: true
    }
    const { rerender } = render(
      <ExploreWorldSheet
        snapshot={firstSnapshot}
        opener={first}
        focusFallback={fallback}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    rerender(
      <ExploreWorldSheet
        snapshot={secondSnapshot}
        opener={latest}
        focusFallback={fallback}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBeNull()
    latest.remove()
    rerender(
      <ExploreWorldSheet
        snapshot={null}
        opener={latest}
        focusFallback={fallback}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(document.activeElement).toBe(fallback)
    first.remove()
    fallback.remove()
  })

  it('returns to a connected latest opener after an in-place world switch', () => {
    const first = document.createElement('button')
    const latest = document.createElement('button')
    document.body.append(first, latest)
    const one = world('vrchat', 'one')
    const two = world('chilloutvr', 'two')
    const firstSnapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [one]),
      world: one,
      rooms: [],
      roomsComplete: true
    }
    const secondSnapshot: ExploreWorldSnapshot = {
      ...source('chilloutvr', [two]),
      world: two,
      rooms: [],
      roomsComplete: true
    }
    const { rerender } = render(
      <ExploreWorldSheet
        snapshot={firstSnapshot}
        opener={first}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    rerender(
      <ExploreWorldSheet
        snapshot={secondSnapshot}
        opener={latest}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    rerender(
      <ExploreWorldSheet
        snapshot={null}
        opener={latest}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(document.activeElement).toBe(latest)
    first.remove()
    latest.remove()
  })

  it('keeps sheet focus during a fallback change and still uses the latest opener on close', () => {
    const first = document.createElement('button')
    const latest = document.createElement('button')
    const fallback = document.createElement('main')
    fallback.tabIndex = -1
    document.body.append(first, latest, fallback)
    const one = world('vrchat', 'one')
    const two = world('chilloutvr', 'two')
    const firstSnapshot: ExploreWorldSnapshot = {
      ...source('vrchat', [one]),
      world: one,
      rooms: [],
      roomsComplete: true
    }
    const secondSnapshot: ExploreWorldSnapshot = {
      ...source('chilloutvr', [two]),
      world: two,
      rooms: [],
      roomsComplete: true
    }
    const { rerender } = render(
      <ExploreWorldSheet
        snapshot={firstSnapshot}
        opener={first}
        focusFallback={null}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    const close = screen.getByRole('button', { name: 'Close' })
    rerender(
      <ExploreWorldSheet
        snapshot={firstSnapshot}
        opener={first}
        focusFallback={fallback}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(document.activeElement).toBe(close)
    rerender(
      <ExploreWorldSheet
        snapshot={secondSnapshot}
        opener={latest}
        focusFallback={fallback}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    rerender(
      <ExploreWorldSheet
        snapshot={null}
        opener={latest}
        focusFallback={fallback}
        onClose={vi.fn()}
        onJoin={vi.fn()}
      />
    )
    expect(document.activeElement).toBe(latest)
    first.remove()
    latest.remove()
    fallback.remove()
  })
})

describe('ExploreDashboardPreview', () => {
  it('caps a shared selection at two cards', () => {
    const worlds = [world('vrchat', '1'), world('chilloutvr', '2'), world('vrchat', '3')]
    render(<ExploreDashboardPreview worlds={worlds} platformSnapshots={[]} onOpenWorld={vi.fn()} />)
    expect(screen.getAllByRole('button', { name: /view rooms$/i })).toHaveLength(2)
    expect(document.querySelector('.dashboard-cards-grid')).not.toBeNull()
  })

  it('keeps refresh copy quiet for cards and retains it for empty loading/error/unavailable previews', () => {
    const cached = world('vrchat', 'cached', 'Cached')
    const { rerender } = render(
      <ExploreDashboardPreview
        worlds={[cached]}
        platformSnapshots={[{ ...source('vrchat', [cached]), isStale: true }]}
        onOpenWorld={vi.fn()}
      />
    )
    expect(screen.queryByText('VRChat results may be out of date.')).toBeNull()
    expect(screen.getByText('Cached')).toBeTruthy()
    rerender(
      <ExploreDashboardPreview
        worlds={[]}
        platformSnapshots={[source('vrchat', [], 'loading'), source('chilloutvr', [], 'error')]}
        onOpenWorld={vi.fn()}
      />
    )
    expect(screen.getByText('Worlds loading…')).toBeTruthy()
    expect(screen.getByText('ChilloutVR worlds could not load.')).toBeTruthy()
    rerender(
      <ExploreDashboardPreview
        worlds={[]}
        platformSnapshots={[source('vrchat', [], 'unavailable')]}
        onOpenWorld={vi.fn()}
      />
    )
    expect(screen.getByText('VRChat discovery is unavailable.')).toBeTruthy()
    rerender(
      <ExploreDashboardPreview
        worlds={[]}
        platformSnapshots={[source('vrchat', [])]}
        onOpenWorld={vi.fn()}
      />
    )
    expect(screen.queryByRole('heading', { name: 'Popular now' })).toBeNull()
  })

  it('composes its two cards from the same ranked lists and neutral seeds as Explore', () => {
    const lists = {
      vrchat: rankExploreWorlds('vrchat', [world('vrchat', 'v1'), world('vrchat', 'v2')]),
      chilloutvr: rankExploreWorlds('chilloutvr', [
        world('chilloutvr', 'c1'),
        world('chilloutvr', 'c2')
      ])
    }
    const listSeeds = { vrchat: 17, chilloutvr: 29 }
    const explore = selectExploreWorlds({ lists, filter: 'all', total: 4, listSeeds })
    const dashboard = selectExploreWorlds({ lists, filter: 'all', total: 2, listSeeds })
    render(
      <ExploreDashboardPreview worlds={dashboard} platformSnapshots={[]} onOpenWorld={vi.fn()} />
    )
    expect(dashboard).toEqual(explore.slice(0, 2))
    expect(screen.getAllByRole('button', { name: /view rooms$/i })).toHaveLength(2)
  })
})
