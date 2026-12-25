// @vitest-environment jsdom
/**
 * A linked person's friend details while one of their accounts leaves the
 * friends list (an Unfriend from the full profile, say): the full profile stays
 * open with that account's section, and so does the star panel.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedProfile } from '@shared/linkedProfiles'
import type { Platform } from '@shared/types'
import { fullFriend } from '../test-utils/friendFixture'
import { linkedProfilesKey } from '../queries/linkedProfiles'
import { resetNoteEditsForTests } from '../hooks/useNoteEditor'
import { resolveLinkedProfile, type ProfileTarget } from '../utils/projectLinkedFriends'
import '../i18n'
import FriendDrawer from './FriendDrawer'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'

const vrc = fullFriend('VRC', 'vrchat')
const cvr = fullFriend('CVR', 'chilloutvr')
const profile: LinkedProfile = {
  id: 'pair',
  members: [
    { platform: 'vrchat', platformAccountId: 'vrchat-me', friendId: vrc.platformUserId },
    { platform: 'chilloutvr', platformAccountId: 'chilloutvr-me', friendId: cvr.platformUserId }
  ],
  preferredPlatform: 'vrchat',
  customName: 'Together',
  defaultName: 'VRC',
  pictureMode: 'preferred',
  sharedNote: '',
  revision: 1
}
const person: ProfileTarget = {
  kind: 'person',
  personId: 'pair',
  anchor: { platform: 'vrchat', friendId: vrc.platformUserId }
}
let client: QueryClient

function drawer(friends = [vrc, cvr]): React.JSX.Element {
  const selection = resolveLinkedProfile(person, {
    friends,
    profiles: [profile],
    accountIds: { vrchat: 'vrchat-me', chilloutvr: 'chilloutvr-me' }
  })
  return <FriendDrawer selection={selection} onClose={vi.fn()} onNavigate={vi.fn()} />
}

const sections = (): (string | undefined)[] =>
  [...document.querySelectorAll<HTMLElement>('[data-profile-section]')].map(
    ({ dataset }) => dataset.profileSection
  )

function section(platform: Platform): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-profile-section="${platform}"]`)
  if (found === null) throw new Error(`no ${platform} section`)
  return found
}

beforeEach(() => {
  resetNoteEditsForTests()
  client = newClient()
  const snapshot = { profiles: [profile], lease: 'lease' }
  client.setQueryData(linkedProfilesKey, snapshot)
  window.vrx = stubBridge({
    getLinkedProfiles: vi.fn().mockResolvedValue({ ok: true, value: snapshot }),
    changeLinkedProfile: vi.fn(),
    getFriendNote: async () => '',
    setFriendNote: vi.fn().mockResolvedValue({ ok: true }),
    onIdentityBoundary: () => () => {},
    getAvatar: vi.fn().mockResolvedValue(null),
    getProfile: vi.fn(({ platform, userId }: { platform: Platform; userId: string }) =>
      Promise.resolve({
        ok: true,
        profile: {
          platform,
          userId,
          displayName: platform === 'vrchat' ? 'VRC' : 'CVR',
          imageUrl: null,
          isFriend: true,
          pronouns: null,
          bio: null,
          rank: null,
          badges: []
        }
      })
    ),
    getProfileWorlds: vi.fn().mockResolvedValue({ ok: true, worlds: [], complete: true }),
    getProfileGroups: vi.fn().mockResolvedValue({ ok: true, groups: [], complete: true }),
    getRelationship: vi.fn(({ platform, userId }: { platform: Platform; userId: string }) =>
      Promise.resolve({
        ok: true,
        relationship: { platform, userId, isFriend: true, blocked: false }
      })
    ),
    getFavoriteFriends: async () => [],
    getGameFavorites: vi.fn().mockResolvedValue({ state: 'not-authenticated' })
  })
})

afterEach(cleanup)

/** A press as a browser makes it: the button takes focus, then the click. */
function press(button: HTMLElement): void {
  button.focus()
  fireEvent.click(button)
}

describe('a linked person while one account leaves the friends list', () => {
  it('keeps its section in the open full profile, with its open question', async () => {
    const view = render(drawer(), client)
    fireEvent.click(screen.getByRole('button', { name: 'Show full profile' }))
    press(await within(section('chilloutvr')).findByRole('button', { name: 'Unfriend or block' }))
    press(await within(section('chilloutvr')).findByRole('button', { name: 'Unfriend' }))
    const question = screen.getByRole('alertdialog')
    const focused = document.activeElement
    expect(question.contains(focused)).toBe(true)

    // They unfriended first. With the section, "✓ Unfriended" and Block would
    // go too, right after an Unfriend from here.
    view.rerender(drawer([vrc]))
    expect(sections()).toEqual(['vrchat', 'chilloutvr'])
    expect(screen.getByRole('alertdialog')).toBe(question)
    expect(document.activeElement).toBe(focused)

    // Closing the full profile lets it go.
    fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hide full profile' }))
    expect(sections()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Show full profile' }))
    expect(sections()).toEqual(['vrchat'])
  })

  it('keeps the star panel open, with focus, while one account leaves', async () => {
    const view = render(drawer(), client)
    const star = screen.getByRole('button', { name: /^Favorites for Together/ })
    press(star)
    await waitFor(() => expect(star.getAttribute('aria-expanded')).toBe('true'))
    const local = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Star in VRX (this PC only)'
    })
    await waitFor(() => expect(local.disabled).toBe(false))
    local.focus()
    expect(document.activeElement).toBe(local)

    view.rerender(drawer([cvr]))
    expect(screen.getByRole('button', { name: 'Star in VRX (this PC only)' })).toBe(local)
    expect(document.activeElement).toBe(local)
  })
})
