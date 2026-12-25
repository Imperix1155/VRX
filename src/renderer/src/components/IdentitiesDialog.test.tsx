// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkChange, LinkedProfile, LinkResult } from '@shared/linkedProfiles'
import { PLATFORMS, type Friend } from '@shared/types'
import { resetNoteEditsForTests } from '../hooks/useNoteEditor'
import { usePersonNote } from '../hooks/usePersonNote'
import i18n from '../i18n'
import { EMPTY_ROSTER_PLACEHOLDER, friendsQueryKey, useFriends } from '../queries/friends'
import { linkedProfilesKey, useLinkedProfiles } from '../queries/linkedProfiles'
import { fullFriend, linkedPerson, withPresence } from '../test-utils/friendFixture'
import { clientWrapper, newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import { resolveLinkedProfile, targetOf } from '../utils/projectLinkedFriends'
import IdentitiesDialog from './IdentitiesDialog'

const alex = fullFriend('Alex', 'vrchat')
const axel = withPresence(fullFriend('Axel', 'chilloutvr'), 'offline')
const bo = fullFriend('Bo', 'vrchat')
const bea = fullFriend('Bea', 'chilloutvr')
const ids = { vrchat: alex.platformUserId, chilloutvr: axel.platformUserId }

let client: QueryClient
/** Main's copy of who is linked. */
let people: LinkedProfile[]
const change = vi.fn<(next: LinkChange) => Promise<LinkResult>>()
const navigate = vi.fn()
const close = vi.fn()

function list(...friends: Friend[]): void {
  for (const platform of PLATFORMS) {
    const theirs = friends.filter((friend) => friend.platform === platform)
    client.setQueryData(friendsQueryKey(platform), theirs)
  }
}
function link(...linked: LinkedProfile[]): void {
  people = linked
  client.setQueryData(linkedProfilesKey, people)
}
/** The dialog as Alex's details have it: with what the lists say now. */
function Details({ alone }: { alone: boolean }): React.JSX.Element | null {
  const { data: linked = [] } = useLinkedProfiles()
  const friends = [...(useFriends('vrchat').data ?? []), ...(useFriends('chilloutvr').data ?? [])]
  const selection = resolveLinkedProfile(targetOf(alex, alone), friends, linked)
  return (
    selection && <IdentitiesDialog selection={selection} onNavigate={navigate} onClose={close} />
  )
}
function open(alone = false): void {
  render(<Details alone={alone} />, client)
}
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const press = (name: string | RegExp): void => void fireEvent.click(button(name))
const choices = (): HTMLElement => screen.getByRole('list', { name: 'Friends' })
const choose = (name: RegExp): void =>
  void fireEvent.click(within(choices()).getByRole('button', { name }))
/** "Replace account" of that platform, VRChat's first. */
const replace = (platform: 'vrchat' | 'chilloutvr'): HTMLButtonElement =>
  screen.getAllByRole<HTMLButtonElement>('button', { name: 'Replace account' })[
    PLATFORMS.indexOf(platform)
  ]!

beforeEach(() => {
  resetNoteEditsForTests()
  client = newClient()
  change.mockReset().mockImplementation(async (next) => {
    if (next.kind === 'update')
      people = people.map((person) =>
        person.id === next.personId ? { ...person, ...next.patch } : person
      )
    return { ok: true, people }
  })
  navigate.mockReset()
  close.mockReset()
  window.vrx = stubBridge({ changeLinkedProfile: change })
  list(alex, axel)
  link()
  // jsdom has no layout: the picker's box is 420 px high and a row 58 px.
  const height = function (this: HTMLElement): number {
    if (this.classList.contains('overflow-y-auto')) return 420
    return this.tagName === 'LI' && this.dataset.index !== undefined ? 58 : 0
  }
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(height)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(height)
})
afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await i18n.changeLanguage('en')
})

describe('identities of someone who is not linked', () => {
  it.each([
    ['en', 'Close'],
    ['ja', '閉じる']
  ])('closes without changing anything (%s)', async (language, label) => {
    await i18n.changeLanguage(language)
    open()
    // ✕, and the button under the text.
    const exits = screen.getAllByRole('button', { name: label })
    expect(exits).toHaveLength(2)
    fireEvent.click(exits[1]!)
    expect(close).toHaveBeenCalledOnce()
    expect(change).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it.each(['not read yet', 'signed out'])(
    'says why linking is off: the other list is %s',
    (state) => {
      const key = friendsQueryKey('chilloutvr')
      if (state === 'signed out') client.setQueryData(key, [], EMPTY_ROSTER_PLACEHOLDER)
      else client.removeQueries({ queryKey: key })
      open()
      expect(button('Link an account').disabled).toBe(true)
      expect(button('Link an account').getAttribute('aria-describedby')).toBe(
        screen.getByText('Both platforms must be signed in and available to link.').id
      )
    }
  )

  it('waits for the links, which the question has to know', async () => {
    client.removeQueries({ queryKey: linkedProfilesKey })
    const { promise, resolve } = Promise.withResolvers<LinkedProfile[]>()
    window.vrx = stubBridge({ getLinkedProfiles: () => promise })
    open()
    expect(button('Link an account').disabled).toBe(true)
    expect(button('Link an account').hasAttribute('aria-describedby')).toBe(false)
    resolve([])
    await waitFor(() => expect(button('Link an account').disabled).toBe(false))
  })

  it('says when they could not be read', async () => {
    client.removeQueries({ queryKey: linkedProfilesKey })
    window.vrx = stubBridge({ getLinkedProfiles: () => Promise.reject(new Error('refused')) })
    open()
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load linked profiles.'
    )
    expect(button('Link an account').disabled).toBe(true)
  })
})

describe('identities of a linked person', () => {
  const pair = linkedPerson(alex, axel)

  it('offers to show an account only when the details do not already', () => {
    link(pair)
    open()
    expect(button('View VRChat profile')).toBeTruthy()
    press('View ChilloutVR profile')
    expect(navigate).toHaveBeenCalledExactlyOnceWith(targetOf(axel, true))
    expect(close).toHaveBeenCalledOnce()
    cleanup()

    open(true)
    expect(screen.queryByRole('button', { name: 'View VRChat profile' })).toBeNull()
    expect(button('View ChilloutVR profile')).toBeTruthy()
  })

  it('replaces an account only while the one it stays with is listed', () => {
    link(pair)
    list(alex)
    open()
    expect(screen.getByText('Alex')).toBeTruthy()
    expect(screen.getByText('Unavailable')).toBeTruthy()
    // Said once: for the account that is missing.
    expect(screen.getByText('This account is still linked.')).toBeTruthy()
    expect(button('View ChilloutVR profile').disabled).toBe(true)
    expect(replace('vrchat').disabled).toBe(true)
    fireEvent.click(replace('chilloutvr'))
    expect(screen.getByRole('searchbox')).toBeTruthy()
  })

  it('replaces nothing with one platform signed out', () => {
    link(linkedPerson(alex, null))
    client.setQueryData(friendsQueryKey('chilloutvr'), [], EMPTY_ROSTER_PLACEHOLDER)
    open()
    expect(replace('vrchat').disabled).toBe(true)
    expect(replace('chilloutvr').disabled).toBe(true)
  })

  it('names them after the preferred platform, but leaves a typed name alone', async () => {
    link(pair)
    open()
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'VRX name' })
    const platform = screen.getByRole('combobox', { name: 'Preferred platform' })
    expect(name.value).toBe('Alex')
    fireEvent.change(platform, { target: { value: 'chilloutvr' } })
    await waitFor(() => expect(name.value).toBe('Axel'))

    fireEvent.change(name, { target: { value: ' Al ' } })
    fireEvent.change(platform, { target: { value: 'vrchat' } })
    await waitFor(() => expect(button('Save name').disabled).toBe(false))
    expect(name.value).toBe(' Al ')
    press('Save name')
    await waitFor(() => expect(name.value).toBe('Al'))
    expect(change.mock.calls.map(([next]) => next)).toEqual(
      [
        { preferredPlatform: 'chilloutvr' },
        { preferredPlatform: 'vrchat' },
        { customName: 'Al' }
      ].map((patch) => ({ kind: 'update', personId: 'pair', patch }))
    )
  })

  it('goes back to the platform’s name, but keeps what is typed meanwhile', async () => {
    link({ ...pair, customName: 'Al' })
    open()
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'VRX name' })
    press('Use platform name')
    fireEvent.change(name, { target: { value: 'Typed since' } })
    await waitFor(() => expect(button('Save name').disabled).toBe(false))
    expect(change.mock.lastCall?.[0]).toMatchObject({ patch: { customName: null } })
    expect(name.value).toBe('Typed since')

    press('Use platform name')
    await waitFor(() => expect(name.value).toBe('Alex'))
    fireEvent.change(name, { target: { value: '  ' } })
    expect(button('Save name').disabled).toBe(true)
  })

  it('merges their pictures on request', async () => {
    link(pair)
    open()
    const merged = screen.getByRole<HTMLInputElement>('checkbox')
    fireEvent.click(merged)
    await waitFor(() => expect(merged.checked).toBe(true))
    expect(change.mock.lastCall?.[0]).toMatchObject({ patch: { pictureMode: 'merged' } })
    fireEvent.click(merged)
    await waitFor(() => expect(merged.checked).toBe(false))
    expect(change.mock.lastCall?.[0]).toMatchObject({ patch: { pictureMode: 'preferred' } })
  })
})

describe('choosing the other account', () => {
  it('draws only the friends in sight, and finds any of them', () => {
    const many = Array.from({ length: 2000 }, (_, index) => ({
      ...axel,
      platformUserId: `cvr_${index}`,
      displayName: `Friend ${index}`
    }))
    list(alex, ...many)
    open()
    press('Link an account')
    const drawn = within(choices()).getAllByRole('listitem')
    expect(drawn.length).toBeLessThan(40)
    expect(drawn[0]!.getAttribute('aria-setsize')).toBe('2000')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' friend 1999 ' } })
    expect(within(choices()).getByRole('button').textContent).toContain('Friend 1999')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nobody' } })
    expect(within(choices()).queryByRole('button')).toBeNull()
    expect(screen.getByText('No matching friends.')).toBeTruthy()
    press('Back to Identities')
    expect(button('Link an account')).toBeTruthy()
  })

  it('lists them by name, without the one already linked, and says who is linked', () => {
    link(linkedPerson(alex, axel), linkedPerson(bo, bea, { id: 'other' }))
    list(
      alex,
      bo,
      ...['Nyx', 'iris', 'Ember'].map((name) => fullFriend(name, 'chilloutvr')),
      axel,
      bea
    )
    open()
    fireEvent.click(replace('chilloutvr'))
    const rows = within(choices()).getAllByRole('listitem')
    expect(rows.map((row) => /Nyx|iris|Ember|Axel|Bea/.exec(row.textContent)?.[0])).toEqual([
      'Bea',
      'Ember',
      'iris',
      'Nyx'
    ])
    expect(screen.getAllByText('Already linked · Review before replacing')).toHaveLength(1)
    expect(rows[0]!.textContent).toContain('Already linked')
  })
})

describe('the question before two accounts are linked', () => {
  it('links the one chosen, whoever else has that name', async () => {
    const twin = { ...axel, platformUserId: 'another_axel' }
    list(alex, axel, twin)
    open()
    press('Link an account')
    // The same name: in the order of the friends list.
    fireEvent.click(within(choices()).getAllByRole('button')[1]!)
    expect(screen.getByRole('dialog', { name: 'Link these accounts?' })).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText('Existing links will be replaced')).toBeNull()
    expect(screen.queryByText(/^Save any shared-note text/)).toBeNull()
    press('Link accounts')
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(change).toHaveBeenCalledExactlyOnceWith({
      kind: 'link',
      friendIds: { ...ids, chilloutvr: 'another_axel' },
      preferredPlatform: 'vrchat'
    })
    expect(navigate).toHaveBeenCalledExactlyOnceWith(targetOf(alex, false))
  })

  it('names every link it ends and every note it deletes, and asks to confirm that', async () => {
    link(
      linkedPerson(alex, axel, { sharedNote: 'About Alex' }),
      linkedPerson(bo, bea, { id: 'other', customName: 'Bobea', sharedNote: 'About Bo' })
    )
    list(alex, bo, axel, bea)
    open()
    fireEvent.click(replace('chilloutvr'))
    choose(/Bea/)
    expect(screen.getByText('Alex + Axel')).toBeTruthy()
    expect(screen.getByText('Bo + Bea')).toBeTruthy()
    expect(screen.getByText(/^Save any shared-note text/)).toBeTruthy()
    const newPair = screen.getByRole('group', { name: 'New linked pair' })
    expect(within(newPair).getByText('Alex + Bea')).toBeTruthy()
    const left = screen.getByRole('list', { name: 'Accounts left unlinked' })
    expect(
      within(left)
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent)
    ).toEqual(['Axel will become unlinked, not deleted.', 'Bo will become unlinked, not deleted.'])
    expect(screen.getByText('Shared note for Saved name')).toBeTruthy()
    expect(screen.getByText('About Alex')).toBeTruthy()
    expect(screen.getByText('Shared note for Bobea')).toBeTruthy()
    expect(screen.getByText('About Bo')).toBeTruthy()

    expect(button('Replace and link').disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    press('Replace and link')
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(change).toHaveBeenCalledExactlyOnceWith({
      kind: 'link',
      friendIds: { ...ids, chilloutvr: bea.platformUserId },
      preferredPlatform: 'vrchat'
    })
  })

  it('starts with the platform of the account that stays, and shows the name each gives', async () => {
    link(linkedPerson(alex, axel))
    list(alex, bo, axel)
    open()
    // Alex goes, Axel stays.
    fireEvent.click(replace('vrchat'))
    choose(/Bo/)
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'ChilloutVR' }).checked).toBe(true)
    expect(screen.getByText('Axel', { selector: 'strong' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'VRChat' }))
    expect(screen.getByText('Bo', { selector: 'strong' })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox'))
    press('Replace and link')
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(change).toHaveBeenCalledExactlyOnceWith({
      kind: 'link',
      friendIds: { ...ids, vrchat: bo.platformUserId },
      preferredPlatform: 'vrchat'
    })
  })

  it('goes a step back when a friend it needs leaves the friends list', async () => {
    link(linkedPerson(alex, axel))
    list(alex, axel, bea)
    open()
    fireEvent.click(replace('chilloutvr'))
    choose(/Bea/)
    act(() => list(alex, axel))
    expect(await screen.findByRole('searchbox')).toBeTruthy()
    act(() => list(axel))
    expect(await screen.findByRole('button', { name: 'Done' })).toBeTruthy()
  })
})

describe('the question before a link ends', () => {
  function ask(sharedNote = ''): void {
    link(linkedPerson(alex, null, { sharedNote }))
    client.setQueryData(friendsQueryKey('chilloutvr'), [], EMPTY_ROSTER_PLACEHOLDER)
    open()
    press('Unlink accounts')
  }
  const agree = (): void => void fireEvent.click(screen.getByRole('checkbox'))

  it('needs only one of the accounts, and a yes to deleting the note', async () => {
    ask()
    expect(screen.getByRole('dialog', { name: 'Unlink accounts?' })).toBeTruthy()
    expect(screen.getByText('Alex + Unavailable')).toBeTruthy()
    expect(screen.getByText('No shared note')).toBeTruthy()
    expect(button('Unlink and delete shared note').disabled).toBe(true)
    agree()
    press('Unlink and delete shared note')
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(change).toHaveBeenCalledExactlyOnceWith({ kind: 'unlink', personId: 'pair' })
    expect(navigate).toHaveBeenCalledExactlyOnceWith(targetOf(alex, false))
  })

  it('shows the note as typed, also when it could not be saved', async () => {
    link(linkedPerson(alex, axel, { sharedNote: 'Saved' }))
    change.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    const note = renderHook(() => usePersonNote('pair'), { wrapper: clientWrapper(client) }).result
    act(() => note.current.setValue('Typed'))
    act(() => note.current.onBlur())
    await waitFor(() => expect(note.current.saveFailed).toBe(true))
    open()
    press('Unlink accounts')
    expect(screen.getByText('Typed')).toBeTruthy()
  })

  it.each([
    ['unavailable', 'Both platforms must be signed in and available to link.'],
    ['failed', 'Save failed. Existing links and notes are unchanged. Try again or cancel.'],
    ['rate-limited', 'Too many local changes. Wait a moment, then try again.'],
    ['no answer', 'Save failed. Existing links and notes are unchanged. Try again or cancel.']
  ] as const)('says why it failed and lets the user try again: %s', async (reason, text) => {
    ask()
    agree()
    if (reason === 'no answer') change.mockRejectedValueOnce(new Error('refused'))
    else change.mockResolvedValueOnce({ ok: false, reason })
    press('Unlink and delete shared note')
    expect((await screen.findByRole('alert')).textContent).toBe(text)
    expect(close).not.toHaveBeenCalled()
    press('Unlink and delete shared note')
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(change).toHaveBeenCalledTimes(2)
  })

  it('leaves the failure behind on the way back', async () => {
    ask()
    agree()
    change.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    press('Unlink and delete shared note')
    await screen.findByRole('alert')
    press('Back')
    expect(button('Done')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    press('Unlink accounts')
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  })

  it('takes no other press while it is saving', async () => {
    ask()
    agree()
    const { promise, resolve } = Promise.withResolvers<LinkResult>()
    change.mockReturnValueOnce(promise)
    press('Unlink and delete shared note')
    const saving = await screen.findByRole<HTMLButtonElement>('button', { name: 'Saving…' })
    fireEvent.click(saving)
    expect(change).toHaveBeenCalledOnce()
    for (const other of [saving, ...['Back', 'Cancel', 'Close'].map(button)]) {
      expect(other.disabled).toBe(true)
    }
    await act(async () => resolve({ ok: true, people: [] }))
    expect(close).toHaveBeenCalledOnce()
  })
})
