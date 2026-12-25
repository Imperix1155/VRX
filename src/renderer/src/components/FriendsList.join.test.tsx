// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Friend, InstanceInfo } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { render } from '../test-utils/render'
import '../i18n'
import { useProfileSelection } from '../stores/profileSelection'
import { useFriendsStore } from '../stores/friends'
import { useSettingsStore } from '../stores/settings'
import FriendsList from './FriendsList'
import { stubBridge } from '../test-utils/stubBridge'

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

const publicInstance: InstanceInfo = {
  worldId: 'wrld_fixture',
  instanceId: 'wrld_fixture:12345~public',
  worldName: 'The Great Pug',
  thumbnailUrl: null,
  type: 'public',
  openness: 'public',
  isGroup: false,
  groupName: null,
  groupId: null,
  groupImageUrl: null,
  region: 'us',
  userCount: 14
}

const joinableFriend: Friend = {
  platformUserId: 'usr_alex',
  platform: 'vrchat',
  displayName: 'Alex',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: 'online',
  statusDescription: null,
  instance: publicInstance,
  trustRank: null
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

let joinInstance: ReturnType<typeof vi.fn>

beforeEach(() => {
  joinInstance = vi.fn().mockResolvedValue({ ok: true })
  window.vrx = stubBridge({ joinInstance })
  useFriendsStore.setState({ search: '', platformFilter: 'all' })
  useProfileSelection.getState().select(null)
  // The one-click join flow these tests pin is the `confirmJoin: false` path
  // (VRX-210); the confirmation dialog is covered by JoinConfirmDialog.test.tsx.
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, confirmJoin: false },
    unsaved: null
  })
  mockFriends([joinableFriend])
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useFriendsMock.mockReset()
})

describe('FriendsList join pill (VRX-166)', () => {
  it('renders a joinable friend pill as a button with the translated accessible name', () => {
    render(<FriendsList />)

    const button = screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' })
    expect(button.textContent).toBe('Public')
  })

  it.each([
    ['private', { ...joinableFriend, instance: null } satisfies Friend, 'Private'],
    [
      'offline instance',
      {
        ...joinableFriend,
        platform: 'chilloutvr',
        presence: { state: 'in-game' },
        status: null,
        statusDescription: null,
        trustRank: null,
        instance: { ...publicInstance, type: 'offline' }
      } satisfies Friend,
      'Offline Instance'
    ],
    ['Ask Me VRChat', { ...joinableFriend, status: 'ask-me' } satisfies Friend, 'Private']
  ])('keeps a non-joinable %s pill as a span', (_case, friend, label) => {
    mockFriends([friend])
    const { container } = render(<FriendsList />)

    expect(screen.queryByRole('button', { name: /Join .* in / })).toBeNull()
    expect([...container.querySelectorAll('span')].some((span) => span.textContent === label)).toBe(
      true
    )
  })

  it.each(['active', 'offline'] as const)(
    'never shows a stale world or pill for a single %s friend (R6)',
    (state) => {
      mockFriends([{ ...joinableFriend, presence: { state } }])
      const { container } = render(<FriendsList />)

      expect(screen.queryByText('The Great Pug')).toBeNull()
      expect([...container.querySelectorAll('span')].some((s) => s.textContent === 'Public')).toBe(
        false
      )
      const row = container.querySelector('[data-gesture-key]')
      expect(row?.getAttribute('data-gesture-key') ?? '').not.toContain('wrld_fixture')
    }
  )

  it('opennessUnknown renders the neutral "Unknown" pill instead of the degraded typed label (VRX-244)', () => {
    const unknown: Friend = {
      ...joinableFriend,
      platform: 'chilloutvr',
      presence: { state: 'in-game' },
      status: null,
      statusDescription: null,
      trustRank: null,
      instance: { ...publicInstance, type: 'owner-must-invite', opennessUnknown: true }
    }
    mockFriends([unknown])
    render(<FriendsList />)

    const button = screen.getByRole('button', { name: 'Unknown: Join Alex in The Great Pug' })
    expect(button.textContent).toBe('Unknown')
    expect(button.style.color).toBe('var(--text-dim)')
  })

  it('the same instance WITHOUT opennessUnknown still renders its typed label (regression pin)', () => {
    const known: Friend = {
      ...joinableFriend,
      platform: 'chilloutvr',
      presence: { state: 'in-game' },
      status: null,
      statusDescription: null,
      trustRank: null,
      instance: { ...publicInstance, type: 'owner-must-invite' }
    }
    mockFriends([known])
    render(<FriendsList />)

    const button = screen.getByRole('button', { name: 'Invite: Join Alex in The Great Pug' })
    expect(button.textContent).toBe('Invite')
    expect(button.style.color).toBe('var(--op-invite-text)')
  })

  it('join click never opens the drawer and calls the bridge exactly once (desktop join request)', async () => {
    // VRX-225: the drawer opener is the AVATAR button, so the Join pill no
    // longer needs stopPropagation (nothing sits beneath it) — the real
    // contract is that joining never opens the details card.
    render(<FriendsList />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
      await Promise.resolve()
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(joinInstance).toHaveBeenCalledOnce()
    expect(joinInstance).toHaveBeenCalledWith({
      platform: 'vrchat',
      friendId: 'usr_alex',
      mode: 'desktop',
      expectedTarget: {
        worldId: publicInstance.worldId,
        instanceId: publicInstance.instanceId
      }
    })
  })

  it('ignores a second activation while a join is pending and keeps the pill label after success', async () => {
    let resolveJoin!: (result: { ok: true }) => void
    joinInstance.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveJoin = resolve
        })
    )
    render(<FriendsList />)

    const button = screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' })
    fireEvent.click(button)
    fireEvent.click(button)

    expect(joinInstance).toHaveBeenCalledOnce()
    // aria-disabled, not disabled, so a keyboard user's focus stays on the pill.
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect((button as HTMLButtonElement).disabled).toBe(false)

    await act(async () => {
      resolveJoin({ ok: true })
      await Promise.resolve()
    })

    expect(button.getAttribute('aria-disabled')).toBeNull()
    expect(
      screen.queryByText('No longer joinable — they may have moved or gone offline')
    ).toBeNull()
    expect(button.textContent).toBe('Public')
  })

  it('announces a denied join in a sibling status node without changing the button label', async () => {
    vi.useFakeTimers()
    joinInstance.mockResolvedValue({ ok: false, reason: 'not-joinable' })
    render(<FriendsList />)

    const button = screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' })
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('')

    await act(async () => {
      fireEvent.click(button)
      await Promise.resolve()
    })

    expect(status.textContent).toBe('No longer joinable — they may have moved or gone offline')
    expect(button.getAttribute('aria-label')).toBe('Public: Join Alex in The Great Pug')
    expect(button.textContent).toBe('Public')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_499)
    })
    expect(status.textContent).toBe('No longer joinable — they may have moved or gone offline')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(status.textContent).toBe('No longer joinable — they may have moved or gone offline')
  })

  it.each([
    ['stale', 'Live connection not ready — joins resume when the live feed reconnects'],
    ['cooldown', 'One moment — just launched a join'],
    ['rate-limited', 'Too many attempts — try again shortly']
  ] as const)('announces distinct %s denial copy in the row pill', async (reason, copy) => {
    joinInstance.mockResolvedValue({ ok: false, reason })
    render(<FriendsList />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
      await Promise.resolve()
    })

    expect(screen.getByRole('status').textContent).toBe(copy)
  })

  it('a denied join blips ONLY the failed friend’s pill, not other rows (VRX-69 re-review)', async () => {
    joinInstance.mockResolvedValue({ ok: false, reason: 'not-joinable' })
    const bea: Friend = { ...joinableFriend, platformUserId: 'usr_bea', displayName: 'Bea' }
    mockFriends([joinableFriend, bea])
    render(<FriendsList />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Public: Join Alex in The Great Pug' }))
      await Promise.resolve()
    })

    const statusOf = (joinName: string): string => {
      const row = screen.getByRole('button', { name: joinName }).closest('li')
      return row?.querySelector('[role="status"]')?.textContent ?? ''
    }
    expect(statusOf('Public: Join Alex in The Great Pug')).toBe(
      'No longer joinable — they may have moved or gone offline'
    )
    expect(statusOf('Public: Join Bea in The Great Pug')).toBe('') // Bea does NOT blip
  })

  it('starts with the pill label and names an unknown world as the row does', () => {
    mockFriends([{ ...joinableFriend, instance: { ...publicInstance, worldName: null } }])
    render(<FriendsList />)

    expect(screen.getByRole('button', { name: 'Public: Join Alex in Unknown World' })).toBeTruthy()
  })
})
