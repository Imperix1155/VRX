// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkedProfile } from '@shared/linkedProfiles'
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
  sharedNote: 'Shared saved text',
  revision: 1
}
const person: ProfileTarget = {
  kind: 'person',
  personId: 'pair',
  anchor: { platform: 'vrchat', friendId: vrc.platformUserId }
}
let client: QueryClient
let change: ReturnType<typeof vi.fn>
let getAccountNote: ReturnType<typeof vi.fn>
const navigate = vi.fn()
function drawer(
  target: ProfileTarget,
  friends = [vrc, cvr],
  pictureMode = profile.pictureMode
): React.JSX.Element {
  const selection = resolveLinkedProfile(target, {
    friends,
    profiles: [{ ...profile, pictureMode }],
    accountIds: { vrchat: 'vrchat-me', chilloutvr: 'chilloutvr-me' }
  })
  return <FriendDrawer selection={selection} onClose={vi.fn()} onNavigate={navigate} />
}
beforeEach(() => {
  resetNoteEditsForTests()
  client = newClient()
  const snapshot = { profiles: [profile], lease: 'lease' }
  client.setQueryData(linkedProfilesKey, snapshot)
  change = vi.fn().mockImplementation(({ change }) =>
    Promise.resolve({
      ok: true,
      value: {
        ...snapshot,
        profiles: [{ ...profile, sharedNote: change.patch.sharedNote, revision: 2 }]
      }
    })
  )
  getAccountNote = vi.fn(async ({ platform }) => `${platform} private note`)
  window.vrx = stubBridge({
    getLinkedProfiles: vi.fn().mockResolvedValue({ ok: true, value: snapshot }),
    changeLinkedProfile: change,
    getFriendNote: getAccountNote,
    setFriendNote: vi.fn().mockResolvedValue({ ok: true }),
    onIdentityBoundary: () => () => {}
  })
  navigate.mockClear()
})
afterEach(cleanup)
describe('linked drawer ownership', () => {
  it('names an empty-name account drawer with the visible fallback', () => {
    render(
      drawer(
        {
          kind: 'account',
          personId: 'pair',
          account: { platform: 'vrchat', friendId: vrc.platformUserId }
        },
        [{ ...vrc, displayName: '' }, cvr]
      ),
      client
    )
    expect(screen.getByRole('dialog', { name: 'Unknown friend' })).toBeTruthy()
  })

  it('shows only the shared note in a combined profile, preserving its editor across presence changes', async () => {
    const view = render(drawer(person), client)
    const editor = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Shared notes (yours, private)'
    })
    await waitFor(() => expect(editor.value).toBe('Shared saved text'))
    expect(getAccountNote).not.toHaveBeenCalled()
    fireEvent.change(editor, { target: { value: 'Unsaved shared draft' } })
    editor.focus()
    editor.setSelectionRange(5, 8)
    view.rerender(drawer(person, [vrc, { ...cvr, presence: { state: 'offline' } }]))
    expect(screen.getByRole('textbox')).toBe(editor)
    expect(editor.value).toBe('Unsaved shared draft')
    expect(editor.selectionStart).toBe(5)
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Together')
    expect(change).not.toHaveBeenCalled()
  })
  it('keeps account notes separate and provides explicit navigation back', async () => {
    render(
      drawer({
        kind: 'account',
        personId: 'pair',
        account: { platform: 'vrchat', friendId: vrc.platformUserId }
      }),
      client
    )
    const editor = screen.getByRole<HTMLTextAreaElement>('textbox')
    await waitFor(() => expect(editor.value).toBe('vrchat private note'))
    expect(screen.queryByText('Shared notes (yours, private)')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to combined profile' }))
    expect(navigate).toHaveBeenCalledWith(person)
  })
  it.each(['VRChat', 'ChilloutVR'])(
    'names the %s pill in a combined profile by the view it opens',
    (platform) => {
      render(drawer(person), client)
      const pill = screen.getByRole('button', { name: `View ${platform} profile` })
      expect(pill.textContent).toBe(platform)
      expect(pill.getAttribute('title')).toBe(`View ${platform} profile`)
      expect(pill.className).toContain('focus:ring-1')
    }
  )
  it('does not go to an account that has left the friends list', () => {
    render(drawer(person, [vrc]), client)
    const view = (platform: string): HTMLButtonElement =>
      screen.getByRole('button', { name: `View ${platform} profile` })
    expect(view('VRChat').disabled).toBe(false)
    expect(view('ChilloutVR').disabled).toBe(true)
    expect(view('ChilloutVR').title).toBe('Unavailable')
  })
  it('shows both pictures of a person only when they are merged', () => {
    const halves = (): (string | null)[] =>
      [...document.querySelectorAll('[data-avatar-platform]')].map((half) => half.textContent)
    const page = render(drawer(person), client)
    expect(halves()).toEqual([])
    page.rerender(drawer(person, [vrc, cvr], 'merged'))
    expect(halves()).toEqual(['V', 'C'])
  })
  it('keeps keyboard focus in the drawer when moving between the combined and account views', () => {
    const account: ProfileTarget = {
      kind: 'account',
      personId: 'pair',
      account: { platform: 'chilloutvr', friendId: cvr.platformUserId }
    }
    const view = render(drawer(person), client)
    const cvrButton = screen.getByRole('button', { name: 'View ChilloutVR profile' })
    cvrButton.focus()
    fireEvent.click(cvrButton)
    view.rerender(drawer(account))
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Back to combined profile' })
    )

    fireEvent.click(screen.getByRole('button', { name: 'Back to combined profile' }))
    view.rerender(drawer(person))
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'View ChilloutVR profile' })
    )
  })

  it('saves a shared note being typed when the page closes for a quit', async () => {
    render(drawer(person), client)
    const editor = screen.getByRole<HTMLTextAreaElement>('textbox')
    await waitFor(() => expect(editor.value).toBe('Shared saved text'))
    editor.focus()
    fireEvent.change(editor, { target: { value: 'Typed before quitting' } })
    fireEvent(window, new Event('beforeunload'))
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith({
        lease: 'lease',
        change: {
          kind: 'update',
          personId: 'pair',
          expectedRevision: 1,
          patch: { sharedNote: 'Typed before quitting' }
        }
      })
    )
  })

  it('flushes the old shared owner when navigation removes the editor without a browser blur', async () => {
    const view = render(drawer(person), client)
    const editor = screen.getByRole<HTMLTextAreaElement>('textbox')
    await waitFor(() => expect(editor.value).toBe('Shared saved text'))
    fireEvent.change(editor, { target: { value: 'Keep this edit' } })
    view.rerender(
      drawer({
        kind: 'account',
        personId: 'pair',
        account: { platform: 'chilloutvr', friendId: cvr.platformUserId }
      })
    )
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith({
        lease: 'lease',
        change: {
          kind: 'update',
          personId: 'pair',
          expectedRevision: 1,
          patch: { sharedNote: 'Keep this edit' }
        }
      })
    )
  })
})
