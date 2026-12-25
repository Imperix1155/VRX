// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEARCH_DEBOUNCE_MS } from '@shared/constants'
import type { Friend } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { render } from '../test-utils/render'
import '../i18n'
import { useProfileSelection } from '../stores/profileSelection'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import FriendsList from './FriendsList'

const useFriendsMock = vi.hoisted(() => vi.fn())
vi.mock('../queries/friends', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../queries/friends')>()),
  useFriends: useFriendsMock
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

function friend(name: string, state: Friend['presence']['state'] = 'active'): Friend {
  return {
    platformUserId: `usr_${name}`,
    platform: 'vrchat',
    displayName: name,
    avatarUrl: null,
    presence: { state },
    status: 'online',
    statusDescription: null,
    trustRank: null,
    instance: null
  }
}

function mockFriends(friends: Friend[]): void {
  useFriendsMock.mockImplementation((platform: string) => ({
    data: platform === 'vrchat' ? friends : [],
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn()
  }))
}

async function finishDebounce(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  useFriendsStore.setState({ search: '', platformFilter: 'all' })
  useProfileSelection.getState().select(null)
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, unsaved: null })
  mockFriends([friend('José'), friend('Alice')])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useFriendsMock.mockReset()
})

describe('FriendsList search (VRX-65)', () => {
  it('controls the input instantly but applies the filter after 200ms', async () => {
    render(<FriendsList />)
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Search friends' })

    fireEvent.change(input, { target: { value: 'jose' } })
    expect(input.value).toBe('jose')
    expect(useFriendsStore.getState().search).toBe('jose')
    expect(screen.getByText('Alice')).toBeTruthy()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1)
    })
    expect(screen.getByText('Alice')).toBeTruthy()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(screen.queryByText('Alice')).toBeNull()
    expect(screen.getByText('José').className).toContain('color-mix')
  })

  it('highlights matches for a query with surrounding spaces', async () => {
    render(<FriendsList />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search friends' }), {
      target: { value: ' jose ' }
    })
    await finishDebounce()

    expect(screen.queryByText('Alice')).toBeNull()
    expect(screen.getByText('José').className).toContain('color-mix')
  })

  it('shows a custom status only for friends who are not offline', async () => {
    mockFriends([
      { ...friend('Zed', 'offline'), statusDescription: 'Away for lunch' } as Friend,
      { ...friend('Amy'), statusDescription: 'Building worlds' } as Friend
    ])
    render(<FriendsList />)
    fireEvent.click(screen.getByRole('button', { name: /^Offline \(1\)$/ }))
    expect(screen.getByText('Zed')).toBeTruthy()
    expect(screen.queryByText('Away for lunch')).toBeNull()
    expect(screen.getByText('Building worlds')).toBeTruthy()
  })

  it('keeps collapsed sections collapsed for a spaces-only query', async () => {
    mockFriends([friend('Zed', 'offline'), friend('Alice')])
    render(<FriendsList />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search friends' }), {
      target: { value: '   ' }
    })
    await finishDebounce()

    const offlineHeader = screen.getByRole<HTMLButtonElement>('button', {
      name: /^Offline \(1\)$/
    })
    expect(offlineHeader.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Zed')).toBeNull()
  })

  it('shows no-results copy and clearing restores the full list immediately', async () => {
    render(<FriendsList />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search friends' }), {
      target: { value: 'nobody' }
    })
    await finishDebounce()

    expect(screen.getByText('No friends match your search')).toBeTruthy()
    // Only the no-results line: no empty section headers under it.
    expect(screen.queryByRole('button', { name: /\(0\)$/ })).toBeNull()
    expect(document.getElementById('friends-virtual-list')).toBeNull()
    const clear = screen.getByRole('button', { name: 'Clear search' })
    clear.focus()
    fireEvent.click(clear)

    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    // The button removed itself; focus stays in the search field.
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search friends' }))
    expect(screen.getByText('José')).toBeTruthy()
    expect(screen.getByText('Alice')).toBeTruthy()
  })

  it('hides the sections with no match while a search is typed', async () => {
    mockFriends([friend('Zed', 'offline'), friend('Alice')])
    render(<FriendsList />)
    expect(screen.getByRole('button', { name: /^In-Game \(0\)$/ })).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox', { name: 'Search friends' }), {
      target: { value: 'alice' }
    })
    await finishDebounce()

    expect(screen.getByText('Alice')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Online \(1\)$/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /\(0\)$/ })).toBeNull()

    // Clearing brings the empty sections back, so the list keeps its shape.
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByRole('button', { name: /^In-Game \(0\)$/ })).toBeTruthy()
  })

  it('ignores section collapse during search and restores it after clear', async () => {
    mockFriends([friend('Zed', 'offline'), friend('Alice')])
    render(<FriendsList />)
    const offlineHeader = (): HTMLButtonElement =>
      screen.getByRole<HTMLButtonElement>('button', { name: /^Offline \(1\)$/ })
    expect(offlineHeader().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Zed')).toBeNull()

    fireEvent.change(screen.getByRole('textbox', { name: 'Search friends' }), {
      target: { value: 'zed' }
    })
    await finishDebounce()

    // Virtualization can remount a header when filtering changes its stream
    // index, so assert against the current accessible node after each update.
    expect(offlineHeader().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Zed')).toBeTruthy()
    expect(useSettingsStore.getState().settings.collapsedFriendSections).toEqual(['offline'])

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(offlineHeader().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Zed')).toBeNull()
    expect(useSettingsStore.getState().settings.collapsedFriendSections).toEqual(['offline'])
  })

  it('focuses search with slash unless focus is already in an editable control', () => {
    const { container } = render(
      <div>
        <input aria-label="Other input" />
        <textarea aria-label="Other textarea" />
        <FriendsList />
      </div>
    )
    const searchInput = screen.getByRole('textbox', { name: 'Search friends' })

    fireEvent.keyDown(document.body, { key: '/' })
    expect(document.activeElement).toBe(searchInput)

    const otherInput = screen.getByRole('textbox', { name: 'Other input' })
    otherInput.focus()
    fireEvent.keyDown(otherInput, { key: '/' })
    expect(document.activeElement).toBe(otherInput)

    const otherTextarea = screen.getByRole('textbox', { name: 'Other textarea' })
    otherTextarea.focus()
    fireEvent.keyDown(otherTextarea, { key: '/' })
    expect(document.activeElement).toBe(otherTextarea)

    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    editable.tabIndex = 0
    container.append(editable)
    editable.focus()
    fireEvent.keyDown(editable, { key: '/' })
    expect(document.activeElement).toBe(editable)
  })
})
