// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkChange } from '@shared/linkedProfiles'
import type { Friend, Platform } from '@shared/types'
import { resetNoteEditsForTests } from '../hooks/useNoteEditor'
import '../i18n'
import { friendsQueryKey } from '../queries/friends'
import { linkedProfilesKey } from '../queries/linkedProfiles'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import { resolveLinkedProfile, targetOf } from '../utils/projectLinkedFriends'
import FriendDrawer from './FriendDrawer'

const vrc = fullFriend('VRC', 'vrchat')
const cvr = fullFriend('CVR', 'chilloutvr')
const pair = linkedPerson(vrc, cvr, { customName: 'Together', sharedNote: 'Saved' })
let client: QueryClient
const change = vi.fn()
const navigate = vi.fn()

/** The details of the pair, or of one account of it. */
function drawer(
  shown: Friend | null = null,
  friends = [vrc, cvr],
  person = pair
): React.JSX.Element {
  const target = targetOf(shown ?? friends[0]!, shown !== null)
  const selection = resolveLinkedProfile(target, friends, [person])
  return <FriendDrawer selection={selection} onClose={vi.fn()} onNavigate={navigate} />
}
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
/** A press as a browser makes it: the button takes focus, then the click. */
function press(button: HTMLElement): void {
  button.focus()
  fireEvent.click(button)
}
const note = (): HTMLTextAreaElement => screen.getByRole('textbox')

beforeEach(() => {
  resetNoteEditsForTests()
  change.mockReset().mockImplementation(async (next: LinkChange) => ({
    ok: true,
    people: [{ ...pair, ...(next.kind === 'update' && next.patch) }]
  }))
  navigate.mockReset()
  client = newClient()
  client.setQueryData(linkedProfilesKey, [pair])
  client.setQueryData(friendsQueryKey('vrchat'), [vrc])
  client.setQueryData(friendsQueryKey('chilloutvr'), [cvr])
  window.vrx = stubBridge({
    changeLinkedProfile: change,
    getFriendNote: async ({ platform }: { platform: Platform }) => `${platform} note`
  })
})
afterEach(cleanup)

describe('details of a linked person', () => {
  it('goes to one account and back, with focus on the way back', async () => {
    const view = render(drawer(), client)
    expect(screen.getByRole('dialog', { name: 'Together' })).toBeTruthy()
    expect(note().value).toBe('Saved')
    expect(screen.getByLabelText('Shared notes (yours, private)')).toBe(note())
    // It looks like the platform's badge, so its name says where it goes.
    expect(button('View VRChat profile').textContent).toBe('VRChat')
    const there = button('View ChilloutVR profile')
    expect(there.title).toBe('View ChilloutVR profile')

    press(there)
    expect(navigate).toHaveBeenCalledExactlyOnceWith(targetOf(cvr, true))
    view.rerender(drawer(cvr))
    expect(screen.getByRole('dialog', { name: 'CVR' })).toBeTruthy()
    const back = button('Back to combined profile')
    expect(document.activeElement).toBe(back)
    await waitFor(() => expect(note().value).toBe('chilloutvr note'))

    press(back)
    expect(navigate).toHaveBeenLastCalledWith(targetOf(cvr, false))
    view.rerender(drawer())
    expect(document.activeElement).toBe(button('View ChilloutVR profile'))
  })

  it('has a name for someone whose name is empty', () => {
    render(drawer(vrc, [{ ...vrc, displayName: '' }, cvr]), client)
    expect(screen.getByRole('dialog', { name: 'Unknown friend' })).toBeTruthy()
  })

  it('shows both pictures only when they are merged', () => {
    const halves = (): (string | null)[] =>
      [...document.querySelectorAll('[data-avatar-platform]')].map((half) => half.textContent)
    const view = render(drawer(), client)
    expect(halves()).toEqual([])
    view.rerender(drawer(null, [vrc, cvr], { ...pair, pictureMode: 'merged' }))
    expect(halves()).toEqual(['V', 'C'])
  })

  it('keeps the note being typed while an account changes', () => {
    const view = render(drawer(), client)
    const field = note()
    fireEvent.change(field, { target: { value: 'Being typed' } })
    field.focus()
    field.setSelectionRange(5, 8)
    view.rerender(drawer(null, [vrc, withPresence(cvr, 'offline')]))
    expect(note()).toBe(field)
    expect(field.value).toBe('Being typed')
    expect(field.selectionStart).toBe(5)
    expect(change).not.toHaveBeenCalled()
  })

  it.each(['quit', 'other details'])('saves the note being typed before a %s', async (end) => {
    const view = render(drawer(), client)
    fireEvent.change(note(), { target: { value: 'Typed' } })
    // Neither blurs the field.
    if (end === 'quit') fireEvent(window, new Event('beforeunload'))
    else view.rerender(drawer(cvr))
    await waitFor(() =>
      expect(change).toHaveBeenCalledExactlyOnceWith({
        kind: 'update',
        personId: 'pair',
        patch: { sharedNote: 'Typed' }
      })
    )
  })
})

describe('a linked person while one account leaves the friends list', () => {
  it('no longer goes to that account', () => {
    render(drawer(null, [vrc]), client)
    expect(button('View VRChat profile').disabled).toBe(false)
    expect(button('View ChilloutVR profile').disabled).toBe(true)
    expect(button('View ChilloutVR profile').title).toBe('Unavailable')
  })

  it('keeps its section in the open full profile, with its open question', async () => {
    window.vrx = stubBridge({
      getProfile: async ({ platform, userId }: { platform: Platform; userId: string }) => ({
        ok: true,
        profile: {
          platform,
          userId,
          displayName: 'Someone',
          imageUrl: null,
          pronouns: null,
          bio: null,
          rank: null,
          badges: []
        }
      }),
      getBlocked: async () => ({ ok: true, blocked: false })
    })
    const sections = (): HTMLElement[] =>
      screen.queryAllByRole('group', { name: /VRChat|ChilloutVR/ })
    const view = render(drawer(), client)
    fireEvent.click(button('Show full profile'))
    expect(sections()).toHaveLength(2)
    const theirs = within(sections()[1]!)
    press(await theirs.findByRole('button', { name: 'Unfriend or block' }))
    press(await theirs.findByRole('button', { name: 'Unfriend' }))
    const question = screen.getByRole('alertdialog')
    const focused = document.activeElement
    expect(question.contains(focused)).toBe(true)

    // They unfriended first. With the section, "✓ Unfriended" and Block would
    // go too, right after an Unfriend from here.
    act(() => void client.setQueryData(friendsQueryKey('chilloutvr'), []))
    view.rerender(drawer(null, [vrc]))
    await theirs.findByRole('button', { name: 'Hide block and unblock', hidden: true })
    expect(sections()).toHaveLength(2)
    expect(screen.getByRole('alertdialog')).toBe(question)
    expect(document.activeElement).toBe(focused)

    // Closing the full profile lets it go.
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(button('Hide full profile'))
    fireEvent.click(button('Show full profile'))
    expect(document.querySelectorAll('[data-profile-section]')).toHaveLength(1)
  })

  it('keeps the star panel open, with focus', async () => {
    window.vrx = stubBridge({ getFavoriteFriends: async () => [] })
    const view = render(drawer(), client)
    press(button(/^Favorites for Together/))
    const local = button('Star in VRX (this PC only)')
    await waitFor(() => expect(local.disabled).toBe(false))
    local.focus()
    view.rerender(drawer(null, [cvr]))
    expect(button('Star in VRX (this PC only)')).toBe(local)
    expect(document.activeElement).toBe(local)
  })
})
