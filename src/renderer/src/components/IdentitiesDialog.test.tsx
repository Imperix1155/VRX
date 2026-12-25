// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Friend } from '@shared/types'
import type { LinkSnapshot } from '@shared/linkedProfiles'
import { fullFriend } from '../test-utils/friendFixture'
import { linkedProfilesKey } from '../queries/linkedProfiles'
import { resolveLinkedProfile } from '../utils/projectLinkedFriends'
import i18n from '../i18n'
import IdentitiesDialog from './IdentitiesDialog'
import { stubBridge } from '../test-utils/stubBridge'
import { emptyClient } from '../test-utils/render'

const source = fullFriend('Origin', 'vrchat')
const candidate = {
  ...fullFriend('Counterpart', 'chilloutvr'),
  presence: { state: 'offline' as const }
}
let snapshot: LinkSnapshot
let client: QueryClient
let mutate: ReturnType<typeof vi.fn>
const navigate = vi.fn()
const close = vi.fn()
function dialog(
  friends: Friend[] = [source, candidate],
  accounts = { vrchat: 'v', chilloutvr: 'c' },
  view: 'account' | 'combined' = 'account'
): React.JSX.Element {
  const ref = { platform: 'vrchat' as const, friendId: source.platformUserId }
  const selection = resolveLinkedProfile(
    view === 'combined'
      ? { kind: 'person', personId: snapshot.profiles[0]!.id, anchor: ref }
      : { kind: 'account', personId: snapshot.profiles[0]?.id ?? null, account: ref },
    { friends, profiles: snapshot.profiles, accountIds: accounts }
  )!
  return (
    <QueryClientProvider client={client}>
      <IdentitiesDialog
        selection={selection}
        friends={friends}
        accountIds={accounts}
        onClose={close}
        onNavigate={navigate}
      />
    </QueryClientProvider>
  )
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (): void {
    this.removeAttribute('open')
  }
  snapshot = { lease: 'lease', storeRevision: 1, profiles: [], accountIds: {} }
  client = emptyClient()
  client.setQueryData(linkedProfilesKey, snapshot)
  mutate = vi.fn().mockResolvedValue({ ok: false, reason: 'storage' })
  window.vrx = stubBridge({
    getLinkedProfiles: vi
      .fn()
      .mockImplementation(() => Promise.resolve({ ok: true, value: snapshot })),
    changeLinkedProfile: mutate,
    onIdentityBoundary: () => () => {}
  })
  navigate.mockClear()
  close.mockClear()
  // jsdom has no layout. virtual-core 3.19 reads the scrollport from
  // clientHeight; row measurement still falls back to offsetHeight.
  const measuredSize = function (this: HTMLElement): number {
    if (this.classList.contains('overflow-y-auto')) return 420
    return this.tagName === 'LI' && this.dataset.index !== undefined ? 58 : 0
  }
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(measuredSize)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(measuredSize)
})
afterEach(async () => {
  vi.restoreAllMocks()
  cleanup()
  client.clear()
  await i18n.changeLanguage('en')
})
describe('identity management', () => {
  it.each([
    ['en', 'Close'],
    ['ja', '閉じる']
  ])(
    'closes the unlinked introduction without changing identities in %s',
    async (language, label) => {
      await i18n.changeLanguage(language)
      render(dialog())
      const panel = screen.getByRole('dialog')
      const exits = within(panel).getAllByRole('button', { name: label })
      expect(exits).toHaveLength(2)
      const footer = exits.find((button) => button.textContent === label)!
      expect(footer).toBeTruthy()
      expect(within(panel).queryByRole('button', { name: 'Done' })).toBeNull()
      fireEvent.click(footer)
      expect(close).toHaveBeenCalledOnce()
      expect(mutate).not.toHaveBeenCalled()
      expect(navigate).not.toHaveBeenCalled()
      expect(client.getQueryData<LinkSnapshot>(linkedProfilesKey)?.profiles).toEqual([])
    }
  )

  it.each(['missing', 'different-owner'])(
    'disables replacement when the retained account is %s, keeping its healthy counterpart usable',
    (unavailable) => {
      snapshot.profiles = [
        {
          id: 'pair',
          members: [
            { platform: 'vrchat', platformAccountId: 'v', friendId: source.platformUserId },
            {
              platform: 'chilloutvr',
              platformAccountId: unavailable === 'different-owner' ? 'old-c' : 'c',
              friendId: candidate.platformUserId
            }
          ],
          customName: null,
          defaultName: 'Origin',
          preferredPlatform: 'vrchat',
          pictureMode: 'preferred',
          sharedNote: '',
          revision: 1
        }
      ]
      client.setQueryData(linkedProfilesKey, snapshot)
      render(dialog(unavailable === 'missing' ? [source] : [source, candidate]))
      expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
      expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1)
      const replacements = screen.getAllByRole<HTMLButtonElement>('button', {
        name: 'Replace account'
      })
      expect(replacements).toHaveLength(2)
      expect(replacements[0]!.disabled).toBe(true)
      expect(replacements[1]!.disabled).toBe(false)
      fireEvent.click(replacements[0]!)
      expect(screen.queryByRole('searchbox')).toBeNull()
      fireEvent.click(replacements[1]!)
      expect(screen.getByRole('searchbox')).toBeTruthy()
      expect(mutate).not.toHaveBeenCalled()
    }
  )

  it.each(['initial', 'reload'])(
    'offers explicit retry after a linked-profile %s failure',
    async (stage) => {
      if (stage === 'initial') client.removeQueries({ queryKey: linkedProfilesKey })
      const read = vi.mocked(window.vrx.getLinkedProfiles)
      read.mockResolvedValueOnce({ ok: false, reason: 'storage' })
      render(dialog())
      if (stage === 'reload')
        await act(async () => {
          await client.invalidateQueries({ queryKey: linkedProfilesKey })
        })
      expect(
        await screen.findByText(
          'Could not load linked profiles. Retry to restore identity management.'
        )
      ).toBeTruthy()
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Link an account' }).disabled
      ).toBe(true)
      let finish!: (result: { ok: true; value: LinkSnapshot }) => void
      read.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      const retry = screen.getByRole<HTMLButtonElement>('button', { name: 'Retry linked profiles' })
      fireEvent.click(retry)
      fireEvent.click(retry)
      // aria-disabled while it reads, so keyboard focus stays on Retry.
      await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBe('true'))
      expect(read).toHaveBeenCalledTimes(2)
      await act(async () => finish({ ok: true, value: snapshot }))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Retry linked profiles' })).toBeNull()
      )
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Link an account' }).disabled
      ).toBe(false)
      expect(mutate).not.toHaveBeenCalled()
    }
  )

  it('offers View only for an account friend details are not showing already', () => {
    snapshot.profiles = [
      {
        id: 'pair',
        members: [
          { platform: 'vrchat', platformAccountId: 'v', friendId: source.platformUserId },
          { platform: 'chilloutvr', platformAccountId: 'c', friendId: candidate.platformUserId }
        ],
        customName: null,
        defaultName: 'Origin',
        preferredPlatform: 'vrchat',
        pictureMode: 'preferred',
        sharedNote: '',
        revision: 1
      }
    ]
    client.setQueryData(linkedProfilesKey, snapshot)
    // The combined view can switch to either account.
    render(dialog(undefined, undefined, 'combined'))
    expect(screen.getByRole('button', { name: 'View VRChat profile' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'View ChilloutVR profile' })).toBeTruthy()
    cleanup()

    // The VRChat account's own view: its View could only close the dialog.
    render(dialog())
    expect(screen.queryByRole('button', { name: 'View VRChat profile' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Replace account' })).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'View ChilloutVR profile' }))
    expect(navigate).toHaveBeenCalledWith({
      kind: 'account',
      personId: 'pair',
      account: { platform: 'chilloutvr', friendId: candidate.platformUserId }
    })
    expect(close).toHaveBeenCalledOnce()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('shows no View for the only account of someone not linked yet', () => {
    render(dialog())
    expect(screen.getByText('Origin')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'View VRChat profile' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Link an account' })).toBeTruthy()
  })

  it('says why Link an account is off when the other platform is not signed in', () => {
    render(dialog([source], { vrchat: 'v', chilloutvr: '' }))
    const link = screen.getByRole<HTMLButtonElement>('button', { name: 'Link an account' })
    expect(link.disabled).toBe(true)
    const reason = screen.getByText(i18n.t('linking.manage.linkNeedsBoth'))
    expect(link.getAttribute('aria-describedby')).toBe(reason.id)
  })

  it('shows no reason line while linking is possible', () => {
    render(dialog())
    expect(screen.queryByText(i18n.t('linking.manage.linkNeedsBoth'))).toBeNull()
  })

  it('waits for the first lease without closing and still closes on a later lease change', async () => {
    client.removeQueries({ queryKey: linkedProfilesKey })
    let finish!: (result: { ok: true; value: LinkSnapshot }) => void
    vi.mocked(window.vrx.getLinkedProfiles).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(dialog())
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Link an account' }).disabled
    ).toBe(true)
    await act(async () => finish({ ok: true, value: snapshot }))
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Link an account' }).disabled
      ).toBe(false)
    )
    expect(close).not.toHaveBeenCalled()
    act(() => {
      client.setQueryData(linkedProfilesKey, { ...snapshot, lease: 'next-session' })
    })
    await waitFor(() => expect(close).toHaveBeenCalled())
  })

  it('updates the automatic name after a successful preference change without overwriting typed text', async () => {
    snapshot.profiles = [
      {
        id: 'pair',
        members: [
          { platform: 'vrchat', platformAccountId: 'v', friendId: source.platformUserId },
          { platform: 'chilloutvr', platformAccountId: 'c', friendId: candidate.platformUserId }
        ],
        customName: null,
        defaultName: 'Origin',
        preferredPlatform: 'vrchat',
        pictureMode: 'preferred',
        sharedNote: '',
        revision: 1
      }
    ]
    client.setQueryData(linkedProfilesKey, snapshot)
    mutate.mockImplementation(({ change }) => {
      snapshot = {
        ...snapshot,
        storeRevision: snapshot.storeRevision + 1,
        profiles: [
          {
            ...snapshot.profiles[0]!,
            ...change.patch,
            revision: snapshot.profiles[0]!.revision + 1
          }
        ]
      }
      return Promise.resolve({ ok: true, value: snapshot })
    })
    render(dialog())
    fireEvent.change(screen.getByRole('combobox', { name: 'Preferred platform' }), {
      target: { value: 'chilloutvr' }
    })
    await waitFor(() =>
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'VRX name' }).value).toBe(
        'Counterpart'
      )
    )
    expect(snapshot.profiles[0]?.customName).toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'VRX name' }), {
      target: { value: 'My draft' }
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Preferred platform' }), {
      target: { value: 'vrchat' }
    })
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'VRX name' }).value).toBe(
      'My draft'
    )
  })
  it('mounts only a window of a large picker and still finds any friend by search', () => {
    const many = Array.from({ length: 2000 }, (_, index) => ({
      ...candidate,
      platformUserId: `cvr_${index}`,
      displayName: `Friend ${index}`
    }))
    render(dialog([source, ...many]))
    fireEvent.click(screen.getByRole('button', { name: 'Link an account' }))
    const list = screen.getByRole('list', { name: 'Friends' })
    const mounted = within(list).getAllByRole('button')
    expect(mounted.length).toBeGreaterThan(0)
    expect(mounted.length).toBeLessThan(40)
    expect(within(list).getAllByRole('listitem')[0]?.getAttribute('aria-setsize')).toBe('2000')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Friend 1999' } })
    expect(
      within(list)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual([expect.stringContaining('Friend 1999')])
  })
  it('lists the other platform’s friends by name, as the friends list does', () => {
    const named = (displayName: string, platformUserId: string): Friend => ({
      ...candidate,
      platformUserId,
      displayName
    })
    render(
      dialog([
        source,
        named('Nyx', 'cvr_1'),
        named('iris', 'cvr_2'),
        named('Vale', 'cvr_3'),
        named('Ember', 'cvr_4'),
        named('kai', 'cvr_5')
      ])
    )
    fireEvent.click(screen.getByRole('button', { name: 'Link an account' }))
    const list = screen.getByRole('list', { name: 'Friends' })
    expect(
      within(list)
        .getAllByText(/^(Nyx|iris|Vale|Ember|kai)$/)
        .map((name) => name.textContent)
    ).toEqual(['Ember', 'iris', 'kai', 'Nyx', 'Vale'])
  })
  it('selects duplicate names by exact friend identity and creates a blank-note link', async () => {
    const duplicate = { ...candidate, platformUserId: 'different_friend' }
    render(dialog([source, candidate, duplicate]))
    fireEvent.click(screen.getByRole('button', { name: 'Link an account' }))
    const choices = within(screen.getByRole('list', { name: 'Friends' })).getAllByRole('button')
    // The same name sorts by id, so the duplicate leads; the roster lists it second.
    fireEvent.click(choices[0]!)
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Link accounts' }))
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce())
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      lease: 'lease',
      change: {
        kind: 'replace',
        members: [
          { platform: 'vrchat', friendId: source.platformUserId },
          { platform: 'chilloutvr', friendId: 'different_friend' }
        ],
        preferredPlatform: 'vrchat',
        defaultName: 'Origin',
        expectedPeople: []
      }
    })
  })
  it('keeps one healthy identity usable for acknowledged unlink', async () => {
    snapshot.profiles = [
      {
        id: 'pair',
        members: [
          { platform: 'vrchat', platformAccountId: 'v', friendId: source.platformUserId },
          { platform: 'chilloutvr', platformAccountId: 'old-c', friendId: candidate.platformUserId }
        ],
        customName: null,
        defaultName: 'Origin',
        preferredPlatform: 'vrchat',
        pictureMode: 'preferred',
        sharedNote: 'Save me first',
        revision: 4
      }
    ]
    client.setQueryData(linkedProfilesKey, snapshot)
    render(dialog([source], { vrchat: 'v', chilloutvr: '' }))
    expect(screen.getByText('This account is still linked.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unlink accounts' }))
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Unlink and delete shared note' })
        .disabled
    ).toBe(true)
    expect(screen.getByText('Save me first')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Unlink and delete shared note' }))
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce())
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      lease: 'lease',
      change: { kind: 'unlink', personId: 'pair', expectedRevision: 4 }
    })
  })
  it('closes a reviewed confirmation when the session lease changes', async () => {
    render(dialog())
    fireEvent.click(screen.getByRole('button', { name: 'Link an account' }))
    fireEvent.click(within(screen.getByRole('list', { name: 'Friends' })).getByRole('button'))
    client.setQueryData(linkedProfilesKey, { profiles: [], lease: 'different', storeRevision: 2 })
    await waitFor(() => expect(close).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Link accounts' }))
    expect(mutate).not.toHaveBeenCalled()
  })
  it('includes offline friends and searches without changing accounts', () => {
    render(dialog())
    fireEvent.click(screen.getByRole('button', { name: 'Link an account' }))
    const results = screen.getByRole('list', { name: 'Friends' })
    expect(within(results).getByText('Counterpart')).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'no match' } })
    expect(screen.getByText('No matching friends.')).toBeTruthy()
    expect(mutate).not.toHaveBeenCalled()
  })
  it('does not offer a new link when the other signed-in account is unavailable', () => {
    render(dialog([source], { vrchat: 'v', chilloutvr: '' }))
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Link an account' }).disabled
    ).toBe(true)
  })
  it('keeps a newer typed draft when Use platform name completes', async () => {
    snapshot.profiles = [
      {
        id: 'pair',
        members: [
          { platform: 'vrchat', platformAccountId: 'v', friendId: source.platformUserId },
          { platform: 'chilloutvr', platformAccountId: 'c', friendId: candidate.platformUserId }
        ],
        customName: 'Custom',
        defaultName: 'Origin',
        preferredPlatform: 'vrchat',
        pictureMode: 'preferred',
        sharedNote: '',
        revision: 1
      }
    ]
    client.setQueryData(linkedProfilesKey, snapshot)
    let finish!: (result: { ok: true; value: LinkSnapshot }) => void
    mutate.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    render(dialog())
    fireEvent.click(screen.getByRole('button', { name: 'Use platform name' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'VRX name' }), {
      target: { value: 'Newer draft' }
    })
    await act(async () =>
      finish({
        ok: true,
        value: {
          ...snapshot,
          storeRevision: 2,
          profiles: [{ ...snapshot.profiles[0]!, customName: null, revision: 2 }]
        }
      })
    )
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'VRX name' }).value).toBe(
      'Newer draft'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(mutate.mock.calls[1]?.[0].change.patch).toEqual({ customName: 'Newer draft' })
  })

  it('keeps custom names when preference changes and clears custom mode only explicitly', async () => {
    snapshot.profiles = [
      {
        id: 'pair',
        members: [
          { platform: 'vrchat', platformAccountId: 'v', friendId: source.platformUserId },
          { platform: 'chilloutvr', platformAccountId: 'c', friendId: candidate.platformUserId }
        ],
        customName: 'Custom',
        defaultName: 'Origin',
        preferredPlatform: 'vrchat',
        pictureMode: 'preferred',
        sharedNote: '',
        revision: 1
      }
    ]
    client.setQueryData(linkedProfilesKey, snapshot)
    render(dialog())
    fireEvent.change(screen.getByRole('combobox', { name: 'Preferred platform' }), {
      target: { value: 'chilloutvr' }
    })
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce())
    expect(mutate.mock.calls[0]?.[0].change.patch).toEqual({
      preferredPlatform: 'chilloutvr',
      defaultName: 'Counterpart'
    })
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Use platform name' }).disabled
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Use platform name' }))
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
    expect(mutate.mock.calls[1]?.[0].change.patch).toEqual({
      customName: null,
      defaultName: 'Origin'
    })
  })
})
