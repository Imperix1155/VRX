import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMMUNITY_CACHE_MS } from '@shared/community'
import type { PersonAction } from '@shared/personActions'
import { signedInVrc, VRC_ME, type VrcKit } from './__testutils__/accountKit'
import type { Reply } from './__testutils__/fakeWeb'
import type { VrcAdapter } from './VrcAdapter'

const FRIEND = 'usr_aaaaaaaa-1234-1234-1234-123456789abc'
const WORLD = 'wrld_4cf554b4-430c-4f8f-b53e-1f294eed230b'
const AVATAR = 'avtr_11111111-2222-3333-4444-555555555555'
const GROUP = 'grp_11111111-2222-3333-4444-555555555555'
const ENTRY = 'fvrt_11111111-2222-3333-4444-555555555555'
const PERSON = `GET /users/${FRIEND}`
const BLOCKS = 'GET /auth/user/playermoderations'

type Call = (adapter: VrcAdapter, lease: AbortSignal) => Promise<unknown>
const ask = ({ adapter }: VrcKit, call: Call): Promise<unknown> =>
  call(adapter, adapter.captureLease()!)

/** One call, with one answer to whatever it asks for. */
async function answered(call: Call, what: string, data: unknown, reply?: Reply): Promise<unknown> {
  const kit = await signedInVrc()
  kit.web.on(what, data, reply)
  const result = await ask(kit, call)
  expect(kit.web.asked).toEqual([what])
  return result
}

afterEach(() => {
  vi.useRealTimers()
})

describe('what a user does goes out as one request', () => {
  it.each<[string, Call, string, unknown]>([
    [
      'wears an avatar',
      (a, l) => a.switchAvatar(AVATAR, l),
      `PUT /avatars/${AVATAR}/select`,
      undefined
    ],
    [
      'sets a home world',
      (a, l) => a.setHomeWorld(WORLD, l),
      `PUT /users/${VRC_ME}`,
      { homeLocation: WORLD }
    ],
    [
      'writes a note',
      (a, l) => a.writeAccountNote(FRIEND, 'hi', l),
      'POST /userNotes',
      { targetUserId: FRIEND, note: 'hi' }
    ],
    [
      'likes a world',
      (a, l) => a.setWorldRating(WORLD, 'like', l),
      `PUT /worlds/${WORLD}/rating`,
      { value: 'like' }
    ],
    [
      'takes a rating back',
      (a, l) => a.deleteWorldRating(WORLD, l),
      `DELETE /worlds/${WORLD}/rating`,
      undefined
    ],
    [
      'changes only the bio',
      (a, l) => a.saveOwnProfile({ bio: 'new' }, l),
      `PUT /profile/${VRC_ME}`,
      { bio: 'new' }
    ],
    [
      'changes only the rest',
      (a, l) => a.saveOwnProfile({ pronouns: '', status: 'dnd', statusText: 'zzz' }, l),
      `PUT /users/${VRC_ME}`,
      { pronouns: '', status: 'busy', statusDescription: 'zzz' }
    ]
  ])('%s', async (_, call, what, body) => {
    const kit = await signedInVrc()
    kit.web.on(what, { value: null })
    await ask(kit, call)
    expect(kit.web.sent.map((sent) => [sent.what, sent.body])).toEqual([[what, body]])
  })

  it.each<[PersonAction, string, unknown]>([
    ['accept', 'PUT /auth/user/notifications/frq_1/accept', undefined],
    ['decline', 'PUT /auth/user/notifications/frq_1/hide', undefined],
    ['add', `POST /user/${FRIEND}/friendRequest`, undefined],
    ['unfriend', `DELETE /auth/user/friends/${FRIEND}`, undefined],
    ['block', 'POST /auth/user/playermoderations', { moderated: FRIEND, type: 'block' }],
    ['unblock', 'PUT /auth/user/unplayermoderate', { moderated: FRIEND, type: 'block' }]
  ])('%s', async (action, what, body) => {
    const kit = await signedInVrc()
    kit.web.on(what, {})
    expect(kit.adapter.canAct()).toBe(true)
    await ask(kit, (a, l) => a.act(action, { userId: FRIEND, requestId: 'frq_1' }, l))
    expect(kit.web.sent.map((sent) => [sent.what, sent.body])).toEqual([[what, body]])
  })

  it('or two, when the profile and the rest changed, and stops at one that fails', async () => {
    const kit = await signedInVrc()
    const both = { bio: 'new', status: 'join-me' } as const
    kit.web.on(`PUT /users/${VRC_ME}`, {})
    kit.web.on(`PUT /profile/${VRC_ME}`, {})
    kit.ownStatus.mockClear()
    await ask(kit, (a, l) => a.saveOwnProfile(both, l))
    expect(kit.web.asked).toEqual([`PUT /users/${VRC_ME}`, `PUT /profile/${VRC_ME}`])
    // VRChat took it, so the alerts follow it from here.
    expect(kit.ownStatus.mock.calls).toEqual([['join-me']])

    kit.web.on(`PUT /users/${VRC_ME}`, null, 400)
    kit.web.sent.length = 0
    await expect(ask(kit, (a, l) => a.saveOwnProfile(both, l))).rejects.toThrow('HTTP 400')
    expect(kit.web.asked).toEqual([`PUT /users/${VRC_ME}`])
    expect(kit.ownStatus).toHaveBeenCalledOnce()
  })
})

it.each<[string, Call]>([
  ['a profile', (a, l) => a.getProfile('../auth', l)],
  ['somebody’s worlds', (a, l) => a.getProfileWorlds('usr_1&n=999', l)],
  ['somebody’s groups', (a, l) => a.getProfileGroups('', l)],
  ['a note', (a, l) => a.readAccountNote('../auth', l)],
  ['a new note', (a, l) => a.writeAccountNote('usr_1/..', 'x', l)],
  ['an avatar', (a, l) => a.getAvatarDetails(WORLD, l)],
  ['another avatar', (a, l) => a.switchAvatar('avtr_1', l)],
  ['a home world', (a, l) => a.setHomeWorld(`${WORLD}:1`, l)],
  ['a rating', (a, l) => a.setWorldRating('wrld_1', 'like', l)]
])('sends nothing for %s with an odd id', async (_, call) => {
  const kit = await signedInVrc()
  await expect(ask(kit, call)).rejects.toThrow('Not an id of vrchat')
  expect(kit.web.asked).toEqual([])
})

describe('an action about one person', () => {
  const act = (kit: VrcKit, action: PersonAction, userId = FRIEND): Promise<unknown> =>
    ask(kit, (a, l) => a.act(action, { userId, requestId: 'frq_1' }, l))

  it('is refused for the user themselves, an odd id, and a request VRX does not know', async () => {
    const kit = await signedInVrc()
    for (const nobody of [VRC_ME, 'a b', '']) {
      await expect(act(kit, 'block', nobody)).rejects.toMatchObject({ name: 'ActionRefusedError' })
    }
    const answer = ask(kit, (a, l) => a.act('accept', { userId: FRIEND, requestId: null }, l))
    await expect(answer).rejects.toMatchObject({ name: 'ActionRefusedError' })
    expect(kit.web.asked).toEqual([])
  })

  it.each([400, 403, 404])('that VRChat turns down with a %i was refused', async (status) => {
    const kit = await signedInVrc()
    kit.web.on(`POST /user/${FRIEND}/friendRequest`, null, status)
    await expect(act(kit, 'add')).rejects.toMatchObject({ name: 'ActionRefusedError' })
  })

  it.each<[Reply, string]>([
    [500, 'HttpStatusError'],
    [401, 'AuthError'],
    [429, 'RateLimitError'],
    ['offline', 'NetworkError']
  ])('may not have got there after %s', async (reply, name) => {
    const kit = await signedInVrc()
    kit.web.on(`POST /user/${FRIEND}/friendRequest`, null, reply)
    await expect(act(kit, 'add')).rejects.toMatchObject({ name })
  })

  it('takes them off the list as soon as VRChat said yes to unfriending', async () => {
    const kit = await signedInVrc()
    const events = kit.listen()
    const gone = { type: 'friend-removed', platform: 'vrchat', platformUserId: FRIEND }
    await expect(act(kit, 'unfriend')).rejects.toThrow()
    expect(events).not.toContainEqual(gone)
    kit.web.on(`DELETE /auth/user/friends/${FRIEND}`, {})
    await act(kit, 'unfriend')
    expect(events).toContainEqual(gone)
  })
})

describe('a person', () => {
  const ada = { id: FRIEND, displayName: 'Ada', bio: 'hi', note: 'met at the pug', tags: [] }
  const profile: Call = (a, l) => a.getProfile(FRIEND, l)
  const note: Call = (a, l) => a.readAccountNote(FRIEND, l)

  it('is read once for the profile and the note, unless the note may be written next', async () => {
    vi.useFakeTimers()
    const kit = await signedInVrc()
    kit.web.on(PERSON, ada)
    expect(await ask(kit, note)).toBe('met at the pug')
    expect(await ask(kit, profile)).toMatchObject({ displayName: 'Ada', bio: 'hi' })
    expect(kit.web.asked).toEqual([PERSON])
    await ask(kit, note)
    expect(kit.web.asked).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(30_000)
    await ask(kit, profile)
    expect(kit.web.asked).toHaveLength(3)
  })

  it('is read anew for the next account, with that one’s note and blocks', async () => {
    const kit = await signedInVrc()
    kit.web.on(PERSON, ada)
    kit.web.on(BLOCKS, [])
    const readAll = async (): Promise<string[]> => {
      kit.web.sent.length = 0
      await ask(kit, profile)
      await ask(kit, (a, l) => a.getBlocked(FRIEND, l))
      return kit.web.asked
    }
    expect(await readAll()).toEqual([PERSON, BLOCKS])
    expect(await readAll()).toEqual([])
    kit.adapter.clearSession()
    await kit.adapter.importSession('auth=two')
    expect(await readAll()).toEqual([PERSON, BLOCKS])
  })

  it('who is gone is not a failure, and an answer about somebody else is', async () => {
    expect(await answered(profile, PERSON, null, 404)).toBeNull()
    await expect(answered(profile, PERSON, { ...ada, id: VRC_ME })).rejects.toThrow('not about')
    await expect(answered(profile, PERSON, null, 500)).rejects.toThrow('HTTP 500')
    await expect(answered(note, PERSON, null, 404)).rejects.toThrow('HTTP 404')
  })

  it('has worlds and groups', async () => {
    const query = `userId=${FRIEND}&releaseStatus=public&sort=updated&order=descending&n=24`
    const worlds = await answered((a, l) => a.getProfileWorlds(FRIEND, l), `GET /worlds?${query}`, [
      { id: WORLD, name: 'Sky' }
    ])
    expect(worlds).toMatchObject({ complete: true, items: [{ worldId: WORLD, name: 'Sky' }] })
    const membership = { id: 'gmem_1', groupId: GROUP, name: 'Users', ownerId: VRC_ME }
    const groups = (id: string, call: Call): Promise<unknown> =>
      answered(call, `GET /users/${id}/groups`, [membership])
    expect(await groups(FRIEND, (a, l) => a.getProfileGroups(FRIEND, l))).toMatchObject({
      items: [{ groupId: GROUP, role: null }]
    })
    // Only of their own can the user say what they are in it.
    expect(await groups(VRC_ME, (a, l) => a.getMyGroups(l))).toMatchObject({
      items: [{ groupId: GROUP, role: 'owner' }]
    })
  })

  it('is blocked when the user’s whole list says so, which is read once in five minutes', async () => {
    vi.useFakeTimers()
    const kit = await signedInVrc()
    kit.web.on(BLOCKS, [{ type: 'block', targetUserId: FRIEND }])
    const isBlocked = (id: string): Promise<unknown> => ask(kit, (a, l) => a.getBlocked(id, l))
    expect(await isBlocked(FRIEND)).toBe(true)
    expect(await isBlocked(VRC_ME)).toBe(false)
    expect(kit.web.asked).toEqual([BLOCKS])
    await vi.advanceTimersByTimeAsync(COMMUNITY_CACHE_MS)
    kit.web.on(BLOCKS, [{ type: 'block' }, { type: 'mute', targetUserId: FRIEND }])
    // One of the blocks cannot be read, and it may be about them.
    expect(await isBlocked(FRIEND)).toBeNull()
  })

  it.each(['block', 'unblock'] as const)(
    'is looked up again after VRX’s own %s',
    async (action) => {
      const kit = await signedInVrc()
      kit.web.on(BLOCKS, [])
      kit.web.on('POST /auth/user/playermoderations', {})
      kit.web.on('PUT /auth/user/unplayermoderate', {})
      const isBlocked: Call = (a, l) => a.getBlocked(FRIEND, l)
      await ask(kit, isBlocked)
      await ask(kit, (a, l) => a.act(action, { userId: FRIEND, requestId: null }, l))
      await ask(kit, isBlocked)
      expect(kit.web.asked.filter((what) => what === BLOCKS)).toHaveLength(2)
    }
  )
})

describe('looking around', () => {
  const world = { id: WORLD, name: 'Sky' }

  it('searches people and worlds with one request each', async () => {
    const kit = await signedInVrc()
    kit.web.on('GET /users?search=sky+%26+sea&n=10', [{ id: FRIEND, displayName: 'Ada' }])
    const worlds = 'search=sky+%26+sea&sort=relevance&tag=system_approved&n=10'
    kit.web.on(`GET /worlds?${worlds}`, [world])
    expect(await ask(kit, (a, l) => a.search('sky & sea', l))).toMatchObject({
      people: [{ userId: FRIEND }],
      worlds: [{ worldId: WORLD }]
    })
    expect(kit.web.asked).toHaveLength(2)
  })

  it.each([
    ['new', 'publicationDate'],
    ['updated', 'updated']
  ] as const)('lists the %s worlds as VRCX does', async (list, sort) => {
    const what = `GET /worlds?sort=${sort}&order=descending&tag=system_approved&n=12`
    const worlds = await answered((a, l) => a.getWorldList(list, l), what, [world])
    expect(worlds).toMatchObject([{ worldId: WORLD }])
  })

  it('counts who is online', async () => {
    const players: Call = (a, l) => a.getPlayersOnline(l)
    expect(await answered(players, 'GET /visits', 81_234)).toBe(81_234)
    await expect(answered(players, 'GET /visits', { count: 5 })).rejects.toThrow('no player count')
  })
})

describe('the user’s avatars', () => {
  const list = 'GET /avatars?user=me&releaseStatus=all&sort=updated&order=descending&n=100&offset='
  const avatarNumber = (n: number): object => ({
    id: `avtr_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name: `Avatar ${n}`
  })
  const hundred = (page: number): object[] =>
    Array.from({ length: 100 }, (_, index) => avatarNumber(page * 100 + index))

  it('come a hundred at a time until a page is not full', async () => {
    const kit = await signedInVrc()
    kit.web.on(`${list}0`, hundred(0))
    kit.web.on(`${list}100`, [avatarNumber(100), { id: 'odd' }])
    const own = await ask(kit, (a, l) => a.getOwnAvatars(l))
    expect(own).toMatchObject({ complete: false, items: { length: 101 } })
    expect(kit.web.asked).toHaveLength(2)
  })

  it('stop at five hundred, which may not be all', async () => {
    const kit = await signedInVrc()
    for (let page = 0; page < 6; page++) kit.web.on(`${list}${page * 100}`, hundred(page))
    const own = await ask(kit, (a, l) => a.getOwnAvatars(l))
    expect(own).toMatchObject({ complete: false, items: { length: 500 } })
    expect(kit.web.asked).toHaveLength(5)
  })

  it('name the one they wear and the details of one', async () => {
    const wire = { id: AVATAR, name: 'Robot' }
    const worn: Call = (a, l) => a.getCurrentAvatar(l)
    const details: Call = (a, l) => a.getAvatarDetails(AVATAR, l)
    expect(await answered(worn, `GET /users/${VRC_ME}/avatar`, wire)).toMatchObject({
      name: 'Robot'
    })
    expect(await answered(details, `GET /avatars/${AVATAR}`, wire)).toMatchObject({ name: 'Robot' })
    // Unreadable is a failed read, never "nothing worn", nor another avatar.
    await expect(answered(worn, `GET /users/${VRC_ME}/avatar`, {})).rejects.toThrow('Unreadable')
    const other = avatarNumber(1)
    await expect(answered(details, `GET /avatars/${AVATAR}`, other)).rejects.toThrow(
      'Not the avatar'
    )
  })
})

describe('the user’s own profile', () => {
  const PROFILE = `GET /profile/${VRC_ME}?asSelf=true`

  it('has four fields to edit, and tells the alerts the status as it was then', async () => {
    const kit = await signedInVrc()
    kit.ownStatus.mockClear()
    kit.web.on(PROFILE, { id: VRC_ME, bio: 'hi', pronouns: null, status: 'busy' })
    expect(await ask(kit, (a, l) => a.getOwnProfile(l))).toEqual({
      platform: 'vrchat',
      bio: 'hi',
      pronouns: '',
      status: 'dnd',
      statusText: ''
    })
    expect(kit.ownStatus.mock.calls).toEqual([['dnd', 1]])
  })

  it.each([
    { id: FRIEND, bio: 'hi' },
    { id: VRC_ME },
    { id: VRC_ME, bio: 7 },
    { id: VRC_ME, bio: '', statusDescription: [] }
  ])('is a failed read when VRX could save over something it did not see (%#)', async (odd) => {
    await expect(answered((a, l) => a.getOwnProfile(l), PROFILE, odd)).rejects.toThrow()
  })
})

describe('a rating', () => {
  const rating: Call = (a, l) => a.getWorldRating(WORLD, l)

  it('is a like, a dislike or none', async () => {
    const what = `GET /worlds/${WORLD}/rating`
    expect(await answered(rating, what, { value: 'dislike' })).toBe('dislike')
    expect(await answered(rating, what, { value: null })).toBeNull()
    await expect(answered(rating, what, { value: 'love' })).rejects.toThrow('Unreadable')
  })
})

describe('the favorites in the user’s account', () => {
  const group = { key: 'friend:group_0', name: 'Besties', capacity: 150 }
  const other = { key: 'friend:group_1', entryId: null }
  const change = {
    kind: 'friend',
    id: FRIEND,
    group,
    on: true,
    current: [],
    groups: [group]
  } as const

  it('are read the way VRCX reads them', async () => {
    const kit = await signedInVrc()
    const asked = [
      'GET /auth/user/favoritelimits',
      'GET /favorite/groups?n=50&offset=0',
      'GET /favorites?type=friend&n=100&offset=0',
      'GET /worlds/favorites?n=100&offset=0'
    ] as const
    kit.web.on(asked[0], { maxFavoriteGroups: { friend: 2, world: 1 } })
    kit.web.on(asked[1], [{ type: 'friend', name: 'group_0', displayName: 'Besties' }])
    kit.web.on(asked[2], [{ id: ENTRY, type: 'friend', favoriteId: FRIEND, tags: ['group_0'] }])
    const world = { id: WORLD, name: 'Sky', favoriteGroup: 'worlds1', favoriteId: ENTRY }
    kit.web.on(asked[3], [world])
    expect(await ask(kit, (a, l) => a.readGameFavorites(l))).toEqual({
      oneGroupPerItem: true,
      groups: {
        friend: [group, { key: 'friend:group_1', name: null, capacity: 150 }],
        world: [{ key: 'world:worlds1', name: null, capacity: 100 }]
      },
      friends: new Map([[FRIEND, [{ key: 'friend:group_0', entryId: ENTRY }]]]),
      worlds: new Map([[WORLD, [{ key: 'world:worlds1', entryId: ENTRY }]]]),
      worldEvidence: [expect.objectContaining({ worldId: WORLD, name: 'Sky' })]
    })
    expect(kit.web.asked).toEqual(asked)
  })

  it('gain one with one request, which says what it is called', async () => {
    const kit = await signedInVrc()
    kit.web.on('POST /favorites', { id: ENTRY, favoriteId: FRIEND })
    const added = await ask(kit, (a, l) => a.writeGameFavorite({ ...change, current: [other] }, l))
    expect(added).toEqual([other, { key: 'friend:group_0', entryId: ENTRY }])
    expect(kit.web.sent).toMatchObject([
      { body: { type: 'friend', favoriteId: FRIEND, tags: ['group_0'] } }
    ])
  })

  it.each([
    [ENTRY, `DELETE /favorites/${ENTRY}`],
    [null, `DELETE /favorites/${FRIEND}`]
  ])('lose one by its own id, or by whose it is (%s)', async (entryId, what) => {
    const current = [{ key: 'friend:group_0', entryId }, other]
    const off = { ...change, on: false, current }
    expect(await answered((a, l) => a.writeGameFavorite(off, l), what, {})).toEqual([other])
  })

  it.each([
    { ...change, id: 'usr' },
    { ...change, kind: 'world' as const },
    { ...change, group: { ...group, key: 'friend:group_0:more' } },
    { ...change, kind: 'world' as const, id: WORLD }
  ])('stay as they are for a favorite that cannot be (%#)', async (odd) => {
    const kit = await signedInVrc()
    await expect(ask(kit, (a, l) => a.writeGameFavorite(odd, l))).rejects.toThrow('Not a VRChat')
    expect(kit.web.asked).toEqual([])
  })
})
