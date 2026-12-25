// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within, type RenderResult } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedProfile } from '@shared/linkedProfiles'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { PLATFORMS, type Friend, type InstanceInfo, type Platform } from '@shared/types'
import '../i18n'
import { friendsQueryKey } from '../queries/friends'
import { linkedProfilesKey } from '../queries/linkedProfiles'
import { useFriendsStore } from '../stores/friends'
import { useProfileSelection } from '../stores/profileSelection'
import { useSettingsStore } from '../stores/settings'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import { newClient, render, setAuth } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import { targetOf } from '../utils/projectLinkedFriends'
import FriendsList from './FriendsList'

function world(worldName: string, type: InstanceInfo['type']): InstanceInfo {
  return {
    worldId: worldName,
    instanceId: `${worldName}:1`,
    worldName,
    thumbnailUrl: null,
    type,
    openness: type === 'public' ? 'public' : 'friends',
    isGroup: false,
    groupName: null,
    groupId: null,
    groupImageUrl: null,
    region: null,
    userCount: null
  }
}
/** In game, but where is not known. */
const vrc = {
  ...withPresence(fullFriend('VRC alias', 'vrchat'), 'in-game'),
  status: 'online'
} as Friend
const cvr = fullFriend('CVR alias', 'chilloutvr')
const vrcInWorld = { ...vrc, instance: world('First world', 'public') } as Friend
const cvrInWorld = { ...cvr, instance: world('Second world', 'friends') } as Friend
const pair = linkedPerson(vrc, cvr, { customName: 'Combined' })
const TOO_SOON = 'One moment — just launched a join'

let client: QueryClient
const joinInstance = vi.fn()
let boundaries: Set<(event: { platform: Platform }) => void>

function put(friends: Friend[], people: LinkedProfile[] = [pair]): void {
  for (const platform of PLATFORMS) {
    const theirs = friends.filter((friend) => friend.platform === platform)
    client.setQueryData(friendsQueryKey(platform), theirs)
  }
  client.setQueryData(linkedProfilesKey, people)
}
const later = (ms = 1): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** New lists while the page is open. */
function update(friends: Friend[], people?: LinkedProfile[]): Promise<void> {
  put(friends, people)
  return later()
}
function open(friends: Friend[]): RenderResult {
  put(friends)
  return render(<FriendsList />, client)
}
function settings(changed: Partial<Settings>): void {
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, collapsedFriendSections: [], ...changed }
  })
}
const list = (): HTMLElement => screen.getByRole('list', { name: 'Friends' })
const rows = (): HTMLElement[] => within(list()).getAllByRole('listitem')
const inList = (name: string | RegExp): HTMLElement => within(list()).getByRole('button', { name })
const pills = (): HTMLElement[] => [...list().querySelectorAll<HTMLElement>('[data-instance-pill]')]
const details = (): HTMLElement => screen.getByRole('dialog')
const destinations = (): HTMLElement[] => screen.queryAllByRole('button', { name: /^Join on/ })

beforeEach(() => {
  vi.useFakeTimers()
  client = newClient()
  boundaries = new Set()
  joinInstance.mockReset().mockResolvedValue({ ok: false, reason: 'cooldown' })
  window.vrx = stubBridge({
    joinInstance,
    onIdentityBoundary: (listener: (event: { platform: Platform }) => void) => {
      boundaries.add(listener)
      return () => boundaries.delete(listener)
    }
  })
  useFriendsStore.setState({ search: '', platformFilter: 'all' })
  useProfileSelection.getState().select(null)
  settings({ confirmJoin: false })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('a linked person in the friends list', () => {
  it('is one row with both worlds, which opens details of both accounts', () => {
    open([vrcInWorld, cvrInWorld])
    expect(rows()).toHaveLength(1)
    expect(within(list()).getByText('First world')).toBeTruthy()
    expect(within(list()).getByText('Second world')).toBeTruthy()
    // Not by color alone: who may join is said beside each world, and in the title.
    expect(
      [...list().querySelectorAll('[data-linked-world-access]')].map((node) => node.textContent)
    ).toEqual(['Public', 'Friends'])
    expect(inList(/^2 locations: /).title).toBe('VRChat: Public · ChilloutVR: Friends')
    fireEvent.click(inList(/^Combined/))
    expect(useProfileSelection.getState().target).toEqual(targetOf(vrc, false))
    expect(details().getAttribute('aria-label')).toBe('Combined')
  })

  it('is one person in two rows while in game on one platform and only online on the other', () => {
    open([withPresence(vrc, 'active'), cvr])
    expect(rows()).toHaveLength(2)
    expect(screen.getByTestId('linked-person-count').textContent).toBe('1 person')
    fireEvent.click(inList(/^CVR alias/))
    expect(useProfileSelection.getState().target).toEqual(targetOf(cvr, true))
  })

  it('shows only that account under a platform filter', () => {
    useFriendsStore.setState({ platformFilter: 'chilloutvr' })
    open([vrc, cvr])
    expect(rows()).toHaveLength(1)
    expect(list().textContent).toContain('CVR alias')
    expect(list().textContent).not.toMatch(/Combined|VRC alias/)
  })

  it('shows the account name a search found beside the name, in place of the custom status', () => {
    const friends = [{ ...vrc, statusDescription: 'Building worlds' } as Friend, cvr]
    useFriendsStore.setState({ search: 'cvr' })
    const view = open(friends)
    expect(rows()).toHaveLength(1)
    // Screen readers hear it right after the name.
    expect(inList(/^Combined CVR alias /)).toBeTruthy()
    const found = list().querySelector('[id$="-match"]')
    expect(found?.textContent).toBe('CVR alias')
    expect(found?.querySelector('span')?.textContent).toBe('CVR')
    expect(within(list()).queryByText('Building worlds')).toBeNull()

    view.unmount()
    useFriendsStore.setState({ search: '' })
    open(friends)
    expect(document.querySelector('[id$="-match"]')).toBeNull()
    expect(screen.getByText('Building worlds')).toBeTruthy()
  })

  it('leaves the friends in place when the links cannot be read, and offers Retry', async () => {
    client.setQueryData(friendsQueryKey('vrchat'), [vrc])
    window.vrx = stubBridge({ getLinkedProfiles: () => Promise.reject(new Error('refused')) })
    render(<FriendsList />, client)
    await later()
    expect(inList(/^VRC alias/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry linked profiles' })).toBeTruthy()
  })

  it('stays one person, with the details open, while the sign-ins cannot be checked', async () => {
    open([vrcInWorld, cvrInWorld])
    fireEvent.click(inList(/^Combined/))
    const opened = details()
    setAuth(client, 'vrchat', 'error')
    setAuth(client, 'chilloutvr', 'error')
    await later()
    expect(rows()).toHaveLength(1)
    expect(details()).toBe(opened)
  })
})

describe('where a linked person is', () => {
  const hidden = [
    ['a VRChat place that is not known', vrc],
    ['a ChilloutVR place that is not known', cvr],
    ['Ask Me', { ...vrcInWorld, status: 'ask-me' } as Friend],
    ['Do Not Disturb', { ...vrcInWorld, status: 'dnd' } as Friend]
  ] as const
  it.each(hidden)('is Private, without Join, for %s', (_label, inGame) => {
    const other = inGame.platform === 'vrchat' ? cvrInWorld : vrcInWorld
    open([inGame, withPresence(other, 'offline')])
    expect(pills().map(({ tagName, textContent }) => [tagName, textContent])).toEqual([
      ['SPAN', 'Private']
    ])
    expect(pills()[0]!.style.color).toBe('var(--text-dim)')
    expect(within(list()).getByText('Hidden')).toBeTruthy()
    expect(list().textContent).not.toMatch(/First world|Second world/)
  })

  it('names a kind of ChilloutVR instance nobody can join', () => {
    open([
      withPresence(vrc, 'offline'),
      { ...cvrInWorld, instance: world('Second world', 'offline') }
    ])
    expect(pills().map(({ tagName, textContent }) => [tagName, textContent])).toEqual([
      ['SPAN', 'Offline Instance']
    ])
    expect(within(list()).getByText('Second world')).toBeTruthy()
  })

  it.each(['offline', 'active'] as const)('is no longer shown once they are %s', (state) => {
    open([withPresence(vrcInWorld, state), withPresence(cvrInWorld, 'offline')])
    expect(pills()).toEqual([])
    expect(list().textContent).not.toMatch(/First world|Second world/)
  })

  it('is the one place that can be joined when the other is hidden', () => {
    open([{ ...vrcInWorld, status: 'ask-me' } as Friend, cvrInWorld])
    expect(inList(/Join Combined/).textContent).toBe('Friends')
  })
})

describe('joining a linked person', () => {
  it('asks for the destination from the row and from the details', () => {
    open([vrcInWorld, cvrInWorld])
    fireEvent.click(inList('2 locations: Choose a destination to join Combined'))
    expect(destinations()).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(destinations()).toHaveLength(0)
    fireEvent.click(inList(/^Combined/))
    fireEvent.click(within(details()).getByRole('button', { name: 'Join' }))
    expect(destinations()).toHaveLength(2)
  })

  it.each([
    ['two places', vrcInWorld, /^2 locations: /],
    ['one place', { ...vrcInWorld, status: 'ask-me' } as Friend, /Join Combined/]
  ])('says on the person how it went: %s', async (_label, vrchat, pill) => {
    open([vrchat, cvrInWorld])
    fireEvent.click(inList(pill))
    fireEvent.click(screen.getByRole('button', { name: /^Join on ChilloutVR/ }))
    await later()
    expect(joinInstance).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ platform: 'chilloutvr', friendId: cvr.platformUserId })
    )
    expect(destinations()).toHaveLength(0)
    expect(within(list()).getByRole('status').textContent).toBe(TOO_SOON)
    fireEvent.click(inList(/^Combined/))
    expect(within(details()).getByRole('status').textContent).toBe(TOO_SOON)
    // Nobody tried to join the VRChat account.
    act(() => useFriendsStore.setState({ platformFilter: 'vrchat' }))
    expect(list().textContent).not.toContain(TOO_SOON)
  })

  it('offers no other destination while a Join runs', async () => {
    const { promise, resolve } = Promise.withResolvers<{ ok: true }>()
    joinInstance.mockReturnValue(promise)
    open([vrcInWorld, cvrInWorld])
    fireEvent.click(inList(/^Combined/))
    const join = within(details()).getByRole('button', { name: 'Join' })
    fireEvent.click(join)
    fireEvent.click(screen.getByRole('button', { name: /^Join on VRChat/ }))
    fireEvent.click(join)
    expect(destinations()).toHaveLength(0)
    resolve({ ok: true })
    await later()
    fireEvent.click(join)
    expect(destinations()).toHaveLength(2)
  })
})

describe('a linked row under the pointer or with focus', () => {
  const split = [withPresence(vrcInWorld, 'active'), cvrInWorld]

  it('keeps its shape until the pointer leaves, but not a place that is gone', async () => {
    open([vrcInWorld, cvrInWorld])
    const row = document.querySelector('[data-friend-key="person:pair"]')!
    fireEvent.pointerEnter(row)
    await update(split)
    expect(rows()).toHaveLength(1)
    expect(within(list()).queryByRole('button', { name: /^2 locations: / })).toBeNull()
    expect(within(list()).queryByText('First world')).toBeNull()
    fireEvent.pointerLeave(row)
    expect(rows()).toHaveLength(2)
  })

  it('keeps it for five seconds with focus, which then stays with the person', async () => {
    open([vrcInWorld, cvrInWorld])
    act(() => inList(/^Combined/).focus())
    await update(split)
    await later(4_998)
    expect(rows()).toHaveLength(1)
    await later(2)
    expect(rows()).toHaveLength(2)
    const focused = document.activeElement?.closest('[data-friend-key]')
    expect(focused?.getAttribute('data-friend-key')).toMatch(/^person:pair:/)
  })

  it('goes at once with someone who left the friends list; focus goes to the search', async () => {
    open([vrcInWorld, cvrInWorld])
    act(() => inList(/^Combined/).focus())
    await update([fullFriend('Someone else', 'vrchat')])
    expect(list().textContent).not.toContain('Combined')
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search friends' }))
  })

  it('goes at once when the link ends', async () => {
    open([vrc, cvr])
    fireEvent.pointerEnter(document.querySelector('[data-friend-key]')!)
    await update([vrc, cvr], [])
    expect(rows()).toHaveLength(2)
    expect(document.querySelector('[data-friend-key="person:pair"]')).toBeNull()
  })

  it('goes at once under another platform filter', () => {
    open([vrc, cvr])
    fireEvent.pointerEnter(document.querySelector('[data-friend-key]')!)
    act(() => useFriendsStore.setState({ platformFilter: 'chilloutvr' }))
    expect(list().textContent).not.toContain('Combined')
    expect(list().textContent).toContain('CVR alias')
  })

  it('does not open the row that took its place between press and release', async () => {
    open([vrcInWorld, cvrInWorld])
    fireEvent.pointerDown(inList(/^Combined/))
    await update(split)
    fireEvent.click(inList(/^CVR alias/))
    expect(useProfileSelection.getState().target).toBeNull()
  })
})

describe('an account change while a linked person’s details are open', () => {
  it('closes them, gives focus back and ignores the press that was on its way', () => {
    open([vrc, cvr])
    const opener = inList(/^Combined/)
    opener.focus()
    fireEvent.click(opener)
    expect(document.activeElement).toBe(within(details()).getByRole('button', { name: 'Close' }))
    fireEvent.pointerDown(opener)
    act(() => boundaries.forEach((listener) => listener({ platform: 'vrchat' })))
    expect(document.activeElement).toBe(opener)
    fireEvent.click(opener)
    expect(useProfileSelection.getState().target).toBeNull()
    fireEvent.pointerDown(opener)
    fireEvent.click(opener)
    expect(useProfileSelection.getState().target).toEqual(targetOf(vrc, false))
  })
})
