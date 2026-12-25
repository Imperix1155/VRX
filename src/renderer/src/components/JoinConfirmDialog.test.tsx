// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ExploreRoom, ExploreWorld } from '@shared/explore'
import type { JoinableFriend } from '@shared/joinability'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import type { AdapterEvent, Friend, InstanceInfo, JoinHandoff, Platform } from '@shared/types'
import i18n from '../i18n'
import { useJoinInstance } from '../hooks/useJoinInstance'
import { friendsQueryKey } from '../queries/friends'
import { useFriendsStore } from '../stores/friends'
import { useProfileSelection } from '../stores/profileSelection'
import { useSettingsStore } from '../stores/settings'
import { newClient, render } from '../test-utils/render'
import { stubBridge } from '../test-utils/stubBridge'
import FriendsList from './FriendsList'
import JoinConfirmDialog from './JoinConfirmDialog'

const pug: InstanceInfo = {
  worldId: 'wrld_pug',
  instanceId: '12345~public',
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
const elsewhere: InstanceInfo = {
  ...pug,
  worldId: 'wrld_attic',
  instanceId: '999~public',
  worldName: 'Attic'
}
const alex: JoinableFriend = {
  platformUserId: 'usr_alex',
  platform: 'vrchat',
  displayName: 'Alex',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: 'online',
  statusDescription: null,
  instance: pug,
  trustRank: null
}
const bea: JoinableFriend = { ...alex, platformUserId: 'usr_bea', displayName: 'Bea' }
const mika: JoinableFriend = {
  platformUserId: 'cvr_mika',
  platform: 'chilloutvr',
  displayName: 'Mika',
  avatarUrl: null,
  presence: { state: 'in-game' },
  status: null,
  statusDescription: null,
  instance: {
    ...pug,
    worldId: 'cvr_world',
    instanceId: 'cvr_world:abc',
    worldName: 'Hub',
    type: 'friends-of-friends',
    openness: 'friends-plus',
    region: null
  },
  trustRank: null
}
const offline: Friend = { ...alex, presence: { state: 'offline' }, instance: null }

const world: ExploreWorld = {
  platform: 'vrchat',
  worldId: 'wrld_explore',
  worldRef: 'world-ref',
  name: 'Explore World',
  thumbnailUrl: null,
  activity: { state: 'complete', value: 12, source: 'vrc-world-occupants' },
  visibleRoomCount: { state: 'complete', value: 1, source: 'visible-rooms' },
  popularity: null,
  sourceOrder: 0
}
const room: ExploreRoom = {
  platform: 'vrchat',
  worldId: 'wrld_explore',
  roomId: 'room',
  access: 'public',
  region: 'us',
  groupName: null,
  occupancy: { state: 'complete', value: 12, source: 'vrc-room-n-users' },
  capacity: 40,
  full: false,
  instanceTitle: null,
  instanceDescription: null,
  spokenLanguage: null,
  instanceCategory: null,
  instanceVibes: [],
  action: { state: 'available', selectionRef: 'room-ref' }
}

let client: QueryClient
let joinInstance: Mock
let joinExploreRoom: Mock
let getFriends: Mock
let getJoinHandoff: Mock
let accountChanges: (event: { platform: Platform }) => void
let friendEvent: (event: AdapterEvent) => void

const settings = (changed: Partial<Settings>): void =>
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, ...changed }, unsaved: null })

/** What the friends list has now, as after a live event. */
const friendsAre = (...friends: Friend[]): void => {
  for (const platform of ['vrchat', 'chilloutvr'] as const)
    client.setQueryData(
      friendsQueryKey(platform),
      friends.filter((friend) => friend.platform === platform)
    )
}

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: /^Join this / })
const noDialog = (): HTMLElement | null => screen.queryByRole('dialog', { name: /^Join this / })
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const press = (name: string | RegExp): Promise<void> =>
  act(async () => {
    fireEvent.click(button(name))
  })

/** A Join button on a page, with the dialog the app always has. */
function Page({
  open
}: {
  open: (joins: ReturnType<typeof useJoinInstance>) => unknown
}): React.JSX.Element {
  const joins = useJoinInstance()
  return (
    <main tabIndex={-1}>
      <button type="button" onClick={() => void open(joins)}>
        open
      </button>
      <JoinConfirmDialog />
    </main>
  )
}

/** Opens the dialog for a friend, whom the list has where they were seen. */
function ask(friend: JoinableFriend = alex, options?: { fromHotInstance: boolean }): HTMLElement {
  render(<Page open={({ join }) => join(friend, options)} />, client)
  button('open').focus()
  fireEvent.click(button('open'))
  return dialog()
}

beforeEach(() => {
  joinInstance = vi.fn().mockResolvedValue({ ok: true, handoff: 'launch' })
  joinExploreRoom = vi.fn().mockResolvedValue({ ok: true, handoff: 'launch' })
  getFriends = vi.fn(() => new Promise(() => undefined))
  getJoinHandoff = vi.fn().mockResolvedValue('launch')
  window.vrx = stubBridge({
    joinInstance,
    joinExploreRoom,
    getFriends,
    getJoinHandoff,
    onIdentityBoundary: (run: typeof accountChanges) => {
      accountChanges = run
      return () => undefined
    },
    onFriendEvent: (run: typeof friendEvent) => {
      friendEvent = run
      return () => undefined
    }
  })
  settings({})
  client = newClient()
  friendsAre(alex, mika)
})
afterEach(cleanup)

describe('asking first', () => {
  beforeEach(() => {
    useFriendsStore.setState({ search: '', platformFilter: 'all' })
    useProfileSelection.getState().select(null)
  })
  const list = (): void =>
    void render(
      <>
        <FriendsList />
        <JoinConfirmDialog />
      </>,
      client
    )

  it('a friend’s pill opens it with Cancel focused, and Join sends one Join and closes it', async () => {
    let answer!: (result: { ok: true }) => void
    joinInstance.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    list()
    fireEvent.click(button('Public: Join Alex in The Great Pug'))
    expect(joinInstance).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('Cancel'))

    const join = button('Join')
    fireEvent.click(join)
    fireEvent.click(join)
    await act(async () => answer({ ok: true }))
    expect(joinInstance).toHaveBeenCalledExactlyOnceWith({
      platform: 'vrchat',
      friendId: 'usr_alex',
      mode: 'desktop',
      expectedTarget: { worldId: 'wrld_pug', instanceId: '12345~public' }
    })
    expect(noDialog()).toBeNull()
  })

  it('opened from friend details, those stay open and get the focus back', () => {
    useProfileSelection.getState().select({
      kind: 'account',
      personId: null,
      account: { platform: 'vrchat', friendId: 'usr_alex' }
    })
    list()
    const details = screen.getByRole('dialog', { name: 'Alex' })
    const join = within(details).getByRole('button', { name: 'Join' })
    join.focus()
    fireEvent.click(join)

    fireEvent.pointerDown(within(dialog()).getByRole('button', { name: 'More info' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(noDialog()).toBeNull()
    expect(details.isConnected).toBe(true)
    expect(document.activeElement).toBe(join)
  })

  it('without asking, a Join goes out at once and says on that row how it went', async () => {
    settings({ confirmJoin: false })
    joinInstance.mockResolvedValue({ ok: false, reason: 'cooldown' })
    list()
    await press('Public: Join Alex in The Great Pug')
    expect(joinInstance).toHaveBeenCalledOnce()
    expect(noDialog()).toBeNull()
    expect(screen.getByText('One moment — just launched a join')).toBeTruthy()
  })
})

describe('what it says', () => {
  const vrcPrivate =
    'VRChat uses different moderation rules in private spaces. Some public-space restrictions do not apply, but reports are handled under public-instance moderation rules. Platform-wide rules still apply.'
  const cvrPrivate =
    'ChilloutVR uses different moderation rules in private spaces. Some public-space restrictions do not apply, and moderation relies more on local safety and instance-management tools. Platform-wide rules and enforcement still apply.'
  const publicRules =
    'Public spaces use stricter public-instance moderation rules. Conduct allowed in a private space may still be moderated here.'

  it.each([
    ['vrchat', 'public', 'Public', 'Public space', publicRules],
    ['vrchat', 'friends', 'Friends', 'Private space', vrcPrivate],
    ['vrchat', 'group', 'Group', 'Private space', vrcPrivate],
    ['chilloutvr', 'friends-of-friends', 'Friends+', 'Public space', publicRules],
    ['chilloutvr', 'members-only', 'Group', 'Private space', cvrPrivate]
  ] as const)(
    '%s %s: "%s", %s, and the rules that go with it',
    (platform, type, name, space, rules) => {
      const friend = platform === 'vrchat' ? alex : mika
      const there = { ...friend, instance: { ...friend.instance, type } } as JoinableFriend
      friendsAre(there)
      const shown = ask(there)
      expect(within(shown).getByRole('heading').textContent).toBe(`Join this ${name} instance?`)
      expect(shown.querySelector('[data-instance-pill]')?.textContent).toBe(name)
      expect(shown.querySelector('[data-policy-space-pill]')?.textContent).toBe(space)
      expect(within(shown).queryByText(rules)).toBeNull()
      fireEvent.click(button('More info'))
      expect(within(shown).getByText(rules)).toBeTruthy()
    }
  )

  it('does not name a kind of instance VRX could not read', () => {
    const unread = {
      ...mika,
      instance: { ...mika.instance, type: 'owner-must-invite', opennessUnknown: true }
    } as JoinableFriend
    friendsAre(unread)
    const shown = ask(unread)
    expect(within(shown).getByRole('heading').textContent).toBe('Join this instance?')
    expect(shown.querySelector('[data-instance-pill]')?.textContent).toBe('Unknown')
    expect(shown.querySelector('[data-policy-space-pill]')?.textContent).toBe('Unknown')
    fireEvent.click(button('More info'))
    expect(
      within(shown).getByText(
        "VRX couldn't confirm which moderation context applies. Platform-wide rules still apply."
      )
    ).toBeTruthy()
  })

  it('shows who is there by name, four faces and a count, in the words of the language', async () => {
    const there = ['Cleo', 'amy', 'Bea', 'Dan', 'Eve'].map((displayName) => ({
      ...alex,
      platformUserId: `usr_${displayName}`,
      displayName
    }))
    friendsAre(...there, { ...alex, instance: elsewhere })
    await i18n.changeLanguage('ja')
    try {
      render(<Page open={({ join }) => join(there[0]!)} />, client)
      fireEvent.click(button('open'))
      const shown = screen.getByRole('dialog')
      expect(within(shown).getByLabelText(/amy、Bea、Cleo、Dan、Eve/)).toBeTruthy()
      expect(
        within(shown)
          .getAllByRole('listitem')
          .map((face) => face.title)
      ).toEqual(['amy', 'Bea', 'Cleo', 'Dan'])
      expect(within(shown).getByText('+1')).toBeTruthy()
    } finally {
      await i18n.changeLanguage('en')
    }
  })

  it('counts a ChilloutVR friend whose world is known already with one whose isn’t yet', () => {
    const early = {
      ...mika,
      instance: { ...mika.instance, worldId: 'i+one', instanceId: 'i+one' }
    }
    friendsAre(early, {
      ...mika,
      platformUserId: 'cvr_ren',
      instance: { ...early.instance, worldId: 'known' }
    })
    ask(early)
    expect(within(dialog()).getAllByRole('listitem')).toHaveLength(2)
  })

  it('an Explore room: the world, its access, the count if known, and its words', async () => {
    const open = (shown: Partial<ExploreRoom>): HTMLElement => {
      const { unmount } = render(
        <Page open={({ joinExplore }) => joinExplore(world, { ...room, ...shown })} />,
        client
      )
      fireEvent.click(button('open'))
      const found = screen.getByRole('dialog', { name: 'Explore World' })
      close = unmount
      return found
    }
    let close!: () => void
    const shown = open({ instanceCategory: 'Hangout', instanceVibes: ['adventure', 'cozy'] })
    expect(shown.querySelector('[data-instance-pill]')?.textContent).toBe('Public')
    expect(within(shown).getByText('12 people')).toBeTruthy()
    expect(within(shown).getByText('Hangout · adventure · cozy')).toBeTruthy()
    await press('Join')
    expect(joinExploreRoom).toHaveBeenCalledExactlyOnceWith({
      platform: 'vrchat',
      selectionRef: 'room-ref',
      mode: 'desktop'
    })
    expect(screen.queryByRole('dialog')).toBeNull()

    close()
    open({ occupancy: { state: 'partial', value: null, source: 'unknown' } })
    expect(screen.getByText('Count unknown')).toBeTruthy()
  })
})

describe('VR or desktop', () => {
  const picker = (hidden = false): HTMLElement | null =>
    screen.queryByRole('radiogroup', { hidden })

  it('ChilloutVR takes the choice; "don’t ask again" keeps it', async () => {
    ask(mika)
    await screen.findByRole('radiogroup', { name: 'Launch mode' })
    fireEvent.click(screen.getByRole('radio', { name: 'VR' }))
    await press(/^Don't ask again/)
    expect(joinInstance).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ friendId: 'cvr_mika', mode: 'vr' })
    )
    expect(useSettingsStore.getState().settings).toMatchObject({
      confirmJoin: false,
      joinMode: 'vr'
    })

    await press('open')
    expect(joinInstance).toHaveBeenCalledTimes(2)
    expect(joinInstance).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'vr' }))
  })

  it('a mode set for ChilloutVR is named and used', async () => {
    settings({ joinMode: 'vr' })
    ask(mika)
    expect(await screen.findByText('Will launch in VR.')).toBeTruthy()
    expect(picker(true)).toBeNull()
    await press('Join')
    expect(joinInstance).toHaveBeenCalledWith(expect.objectContaining({ mode: 'vr' }))
  })

  it('VRChat has its own setting; "don’t ask again" leaves the ChilloutVR one alone', async () => {
    ask()
    expect(
      await screen.findByText('VRChat chooses VR or desktop from its own launch settings.')
    ).toBeTruthy()
    expect(picker(true)).toBeNull()
    await press(/^Don't ask again/)
    expect(useSettingsStore.getState().settings).toMatchObject({
      confirmJoin: false,
      joinMode: 'ask'
    })
  })

  it.each(['launch-failed', 'target-changed'])(
    '"don’t ask again" is not kept after a Join that failed (%s)',
    async (reason) => {
      joinInstance.mockResolvedValue({ ok: false, reason })
      getFriends.mockResolvedValue([alex])
      ask()
      await press(/^Don't ask again/)
      await waitFor(() => expect(screen.queryByText('Waiting for updated location…')).toBeNull())
      expect(joinInstance).toHaveBeenCalledOnce()
      expect(useSettingsStore.getState().settings.confirmJoin).toBe(true)
    }
  )

  it.each([
    [mika, 'in-game', 'ChilloutVR is open, so Join takes you there in the game.'],
    [alex, 'in-game', 'VRChat is open, so Join takes you there in the game.'],
    [alex, 'invite', 'VRChat is open, so Join sends you an invite to accept in the game.']
  ] as const)('says what Join does in a game that is open', async (friend, handoff, text) => {
    getJoinHandoff.mockResolvedValue(handoff)
    ask(friend)
    expect(await screen.findByText(text)).toBeTruthy()
    expect(picker(true)).toBeNull()
  })

  it.each(['launch', 'in-game'] as const)(
    'waits for a choice that main may take away (%s)',
    async (handoff) => {
      let answer!: (handoff: JoinHandoff) => void
      getJoinHandoff.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      ask(mika)
      // The line keeps its place, so nothing jumps.
      expect(picker()).toBeNull()
      expect(picker(true)).not.toBeNull()
      expect(button('Join').disabled).toBe(true)
      expect(button(/^Don't ask again/).disabled).toBe(true)

      answer(handoff)
      await waitFor(() => expect(button('Join').disabled).toBe(false))
      expect(picker() !== null).toBe(handoff === 'launch')
      if (handoff === 'launch') fireEvent.click(screen.getByRole('radio', { name: 'VR' }))
      await press('Join')
      expect(joinInstance).toHaveBeenCalledWith(
        expect.objectContaining({ mode: handoff === 'launch' ? 'vr' : 'desktop' })
      )
    }
  )

  it.each([
    [alex, 'ask', 'desktop'],
    [mika, 'vr', 'vr']
  ] as const)('does not wait where there is nothing to choose', async (friend, joinMode, mode) => {
    settings({ joinMode })
    getJoinHandoff.mockReturnValue(new Promise(() => undefined))
    ask(friend)
    await press('Join')
    expect(joinInstance).toHaveBeenCalledWith(expect.objectContaining({ mode }))
  })

  it('does not ask main where open games are not to be used', async () => {
    settings({ joinOpenGame: false })
    ask(mika)
    expect(picker()).not.toBeNull()
    expect(getJoinHandoff).not.toHaveBeenCalled()
  })
})

describe('a friend who does not stay put', () => {
  const movedText = 'Alex moved to a different instance — review before joining'
  const goneText = 'Alex is no longer available to join.'

  it('small changes just show', async () => {
    ask()
    friendsAre({ ...alex, instance: { ...pug, worldName: 'The Greater Pug' } })
    expect(await screen.findByText('Alex is in The Greater Pug')).toBeTruthy()
    expect(button('Join').disabled).toBe(false)
  })

  it('after a move, Join waits until the user has seen where, and keeps the picked mode', async () => {
    ask(mika)
    fireEvent.click(await screen.findByRole('radio', { name: 'VR' }))
    friendsAre({ ...mika, instance: { ...mika.instance, instanceId: 'other', worldName: 'Loft' } })
    expect(
      await screen.findByText('Mika moved to a different instance — review before joining')
    ).toBeTruthy()
    expect(button('Join').disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /^Don't ask again/ })).toBeNull()

    fireEvent.click(button('Review updated location'))
    expect(screen.getByText('Mika is in Loft')).toBeTruthy()
    await press('Join')
    expect(joinInstance).toHaveBeenCalledExactlyOnceWith({
      platform: 'chilloutvr',
      friendId: 'cvr_mika',
      mode: 'vr',
      expectedTarget: { worldId: 'cvr_world', instanceId: 'other' }
    })
  })

  it.each([
    ['went offline', [offline]],
    ['is no friend any more', []],
    ['hides', [{ ...alex, status: 'ask-me', instance: { ...elsewhere } }]]
  ] as [string, Friend[]][])(
    'only Cancel is left once the friend %s, and where they are stays theirs',
    async (_, now) => {
      ask()
      friendsAre(...now)
      expect(await screen.findByText(goneText)).toBeTruthy()
      expect(button('Join').disabled).toBe(true)
      expect(button(/^Don't ask again/).disabled).toBe(true)
      expect(screen.queryByText(/Attic/)).toBeNull()
      expect(dialog().querySelector('[data-policy-space-pill]')).toBeNull()
      fireEvent.click(button('Cancel'))
      expect(noDialog()).toBeNull()
      expect(joinInstance).not.toHaveBeenCalled()
    }
  )

  it('trusts no list that failed to load, also one that has a move', async () => {
    ask()
    getFriends.mockRejectedValue(new Error('read failed'))
    friendsAre({ ...alex, instance: elsewhere })
    await act(() => client.refetchQueries({ queryKey: friendsQueryKey('vrchat') }))
    expect(await screen.findByText(goneText, undefined, { timeout: 3_000 })).toBeTruthy()
    expect(screen.queryByText(movedText)).toBeNull()
    expect(button('Join').disabled).toBe(true)
  })

  it.each([
    ['moved', [{ ...alex, instance: elsewhere }], movedText],
    ['left', [offline], goneText],
    ['is where they were', [alex], null]
  ] as [string, Friend[], string | null][])(
    'waits for a list that is behind main, then shows that the friend %s',
    async (_, now, text) => {
      let read!: (friends: Friend[]) => void
      getFriends.mockReturnValue(new Promise((resolve) => (read = resolve)))
      joinInstance.mockResolvedValue({ ok: false, reason: 'target-changed' })
      ask()
      await press('Join')
      expect(screen.getByText('Waiting for updated location…')).toBeTruthy()
      expect(button('Join').disabled).toBe(true)
      expect(button('Cancel').disabled).toBe(false)

      await act(async () => read(now))
      await waitFor(() => expect(screen.queryByText('Waiting for updated location…')).toBeNull())
      if (text !== null) expect(screen.getByText(text)).toBeTruthy()
      expect(button('Join').disabled).toBe(text !== null)
      expect(getFriends).toHaveBeenCalledOnce()
      expect(joinInstance).toHaveBeenCalledOnce()
    }
  )

  it('has nothing to wait for when the list has the move already', async () => {
    joinInstance.mockImplementation(async () => {
      friendsAre({ ...alex, instance: elsewhere })
      return { ok: false, reason: 'target-changed' }
    })
    ask()
    await press('Join')
    expect(await screen.findByText(movedText)).toBeTruthy()
    expect(getFriends).not.toHaveBeenCalled()
  })

  describe('pressed on a hot instance', () => {
    it.each([{ ...alex, instance: elsewhere }, offline])(
      'goes on through a friend still there',
      async (now) => {
        friendsAre(alex, bea)
        ask(alex, { fromHotInstance: true })
        friendsAre(now, bea)
        expect(await screen.findByText('Bea is in The Great Pug')).toBeTruthy()
        await press('Join')
        expect(joinInstance).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            friendId: 'usr_bea',
            expectedTarget: { worldId: 'wrld_pug', instanceId: '12345~public' }
          })
        )
      }
    )

    it('stays with the friend it was pressed for as long as they are there', () => {
      friendsAre(alex, bea)
      ask(bea, { fromHotInstance: true })
      expect(screen.getByText('Bea is in The Great Pug')).toBeTruthy()
    })

    it('follows the friend once nobody is left there', async () => {
      ask(alex, { fromHotInstance: true })
      friendsAre({ ...alex, instance: elsewhere })
      expect(await screen.findByText(movedText)).toBeTruthy()
    })

    it('and pressed on a friend, always follows that friend', async () => {
      friendsAre(alex, bea)
      ask()
      friendsAre({ ...alex, instance: elsewhere }, bea)
      expect(await screen.findByText(movedText)).toBeTruthy()
    })
  })
})

describe('the dialog itself', () => {
  const scrim = (): HTMLElement => screen.getByTestId('join-confirm-scrim')

  it('Cancel, Escape and a press on the scrim close it and send nothing', () => {
    ask()
    fireEvent.click(button('Cancel'))
    expect(noDialog()).toBeNull()

    fireEvent.click(button('open'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(noDialog()).toBeNull()

    const behind = vi.fn()
    document.addEventListener('pointerdown', behind)
    fireEvent.click(button('open'))
    fireEvent.pointerDown(scrim(), { pointerType: 'mouse' })
    document.removeEventListener('pointerdown', behind)
    expect(noDialog()).toBeNull()
    expect(behind).not.toHaveBeenCalled()
    expect(joinInstance).not.toHaveBeenCalled()
  })

  it('a tap on the scrim closes it on its click, which would otherwise land behind', () => {
    ask()
    fireEvent.pointerDown(scrim(), { pointerType: 'touch' })
    expect(noDialog()).not.toBeNull()
    fireEvent.click(scrim())
    expect(noDialog()).toBeNull()
  })

  it('keeps Tab inside, also when focus got out', () => {
    ask()
    const last = button(/^Don't ask again/)
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(button('More info'))
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    button('open').focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(dialog().contains(document.activeElement)).toBe(true)
  })

  it('while the Join is sent, it says so and nothing closes it', async () => {
    let answer!: (result: object) => void
    joinInstance.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    ask()
    await press('Join')
    expect(button('Joining…').disabled).toBe(true)
    expect(button('Cancel').disabled).toBe(true)
    expect(document.activeElement).toBe(dialog())
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(dialog())
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.pointerDown(scrim(), { pointerType: 'mouse' })
    expect(noDialog()).not.toBeNull()
    await act(async () => answer({ ok: true }))
    expect(noDialog()).toBeNull()
  })

  it('only one is open at a time', () => {
    ask()
    fireEvent.click(button('open'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})

describe('where focus goes afterwards', () => {
  it('back to the button that opened it, or to the page once that is gone', () => {
    ask()
    fireEvent.click(button('Cancel'))
    expect(document.activeElement).toBe(button('open'))

    fireEvent.click(button('open'))
    button('open').remove()
    fireEvent.click(button('Cancel'))
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('after a Join, to the page', async () => {
    ask()
    await press('Join')
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('stays in the world sheet a Join was pressed in', async () => {
    joinExploreRoom.mockResolvedValue({ ok: false, reason: 'launch-failed' })
    render(
      <div role="dialog" aria-label="World sheet">
        <Page open={({ joinExplore }) => joinExplore(world, room)} />
      </div>,
      client
    )
    button('open').focus()
    fireEvent.click(button('open'))
    await press('Join')
    expect(document.activeElement).toBe(button('open'))
  })
})

describe('an account that goes', () => {
  const ends: [string, (platform: Platform) => void][] = [
    ['another account', (platform) => accountChanges({ platform })],
    ['an ended session', (platform) => friendEvent({ type: 'auth-invalidated', platform })]
  ]

  it.each(ends)('%s closes its own dialog, not the other platform’s', (_, end) => {
    ask()
    act(() => end('chilloutvr'))
    expect(noDialog()).not.toBeNull()
    act(() => end('vrchat'))
    expect(noDialog()).toBeNull()
  })

  it.each(ends)(
    '%s also ends a Join that is being sent; its answer changes nothing',
    async (_, end) => {
      let answer!: (result: object) => void
      joinInstance.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      ask()
      await press(/^Don't ask again/)
      act(() => end('vrchat'))
      expect(noDialog()).toBeNull()
      await act(async () => answer({ ok: false, reason: 'target-changed' }))
      expect(noDialog()).toBeNull()
      expect(getFriends).not.toHaveBeenCalled()
      expect(useSettingsStore.getState().settings.confirmJoin).toBe(true)
    }
  )
})
