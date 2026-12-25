import { afterEach, describe, expect, it, vi } from 'vitest'
import { instanceInfo } from '@shared/__testutils__/friends'
import { CVR_ME, cvrKit, cvrMe, signedInCvr, type CvrKit } from './__testutils__/accountKit'
import type { Reply } from './__testutils__/fakeWeb'
import type { CvrAdapter } from './CvrAdapter'
import type { ExploreRequestContext } from './ExploreAdapter'

const KAI = 'a1b2c3d4-0000-4000-8000-000000000009'
const WORLD = '11111111-1111-1111-1111-111111111111'
const AVATAR = '33333333-3333-3333-3333-333333333333'
const GROUP = '22222222-2222-2222-2222-222222222222'
const ROOM = 'i+1111111111111111-111111-111111-11111111'
/** Where ChilloutVR's own app looks for worlds, apart from the rest. */
const DISCOVERY = 'GET https://api.chilloutvr.net'
const PERSON = `GET /users/${KAI}`
const MYSELF = `GET /users/${CVR_ME}`

type Call = (adapter: CvrAdapter, lease: AbortSignal) => Promise<unknown>
const ask = ({ adapter }: CvrKit, call: Call): Promise<unknown> =>
  call(adapter, adapter.captureLease()!)

/** One call, with one answer to whatever it asks for. */
async function answered(call: Call, what: string, data: unknown, reply?: Reply): Promise<unknown> {
  const kit = await signedInCvr()
  kit.web.on(what, data, reply)
  const result = await ask(kit, call)
  expect(kit.web.asked).toEqual([what])
  return result
}

const page = (category: string, number = 0): string =>
  `${DISCOVERY}/2/worlds/list/${category}?page=${number}&sort=Default&direction=Ascending`

afterEach(() => {
  vi.useRealTimers()
})

describe('what a user does goes out as one request', () => {
  it.each<[string, Call, string, unknown]>([
    // ChilloutVR takes these two as a GET.
    [
      'wears an avatar',
      (a, l) => a.switchAvatar(AVATAR, l),
      `GET /avatars/${AVATAR}/switchAvatar`,
      undefined
    ],
    [
      'sets a home world',
      (a, l) => a.setHomeWorld(WORLD, l),
      `GET /worlds/${WORLD}/sethome`,
      undefined
    ],
    [
      'writes a note',
      (a, l) => a.writeAccountNote(KAI, 'hi', l),
      `POST /users/${KAI}/note`,
      { note: 'hi' }
    ],
    [
      'changes the bio',
      (a, l) => a.saveOwnProfile({ bio: 'new' }, l),
      'POST /users/self',
      { ProfileBio: 'new' }
    ],
    [
      'clears the pronouns',
      (a, l) => a.saveOwnProfile({ pronouns: '' }, l),
      'POST /users/self',
      { ProfilePronouns: '' }
    ]
  ])('%s', async (_, call, what, body) => {
    const kit = await signedInCvr()
    kit.web.on(what, null)
    await ask(kit, call)
    expect(kit.web.sent.map((sent) => [sent.what, sent.body])).toEqual([[what, body]])
  })

  it('or one for each field of the profile, and stops at one that fails', async () => {
    const kit = await signedInCvr()
    const both: Call = (a, l) => a.saveOwnProfile({ bio: 'new', pronouns: 'they/them' }, l)
    kit.web.on('POST /users/self', null)
    await ask(kit, both)
    expect(kit.web.sent.map(({ body }) => body)).toEqual([
      { ProfileBio: 'new' },
      { ProfilePronouns: 'they/them' }
    ])
    // The browser part of Electron names the form's boundary itself.
    expect(kit.web.sent[0]!.headers).not.toHaveProperty('Content-Type')
    kit.web.on('POST /users/self', null, 500)
    await expect(ask(kit, both)).rejects.toThrow('HTTP 500')
    expect(kit.web.asked).toHaveLength(3)
  })
})

it.each<[string, Call]>([
  ['a profile', (a, l) => a.getProfile('../auth', l)],
  ['a block', (a, l) => a.getBlocked('x', l)],
  ['somebody’s worlds', (a, l) => a.getProfileWorlds('x?y=1', l)],
  ['somebody’s groups', (a, l) => a.getProfileGroups('', l)],
  ['a note', (a, l) => a.readAccountNote('../auth', l)],
  ['a new note', (a, l) => a.writeAccountNote('usr/..', 'x', l)],
  ['an avatar', (a, l) => a.getAvatarDetails('avtr_1', l)],
  ['another avatar', (a, l) => a.switchAvatar(`${AVATAR}/..`, l)],
  ['a home world', (a, l) => a.setHomeWorld('wrld_1', l)]
])('sends nothing for %s with an odd id', async (_, call) => {
  const kit = await signedInCvr()
  await expect(ask(kit, call)).rejects.toThrow('Not an id of chilloutvr')
  expect(kit.web.asked).toEqual([])
})

describe('a person', () => {
  const kai = { id: KAI, name: 'Kai', profileBio: 'hi', note: 'from the pug', isBlocked: true }
  const profile: Call = (a, l) => a.getProfile(KAI, l)
  const blocked: Call = (a, l) => a.getBlocked(KAI, l)
  const note: Call = (a, l) => a.readAccountNote(KAI, l)

  it('is read once for the note, the profile and the block, unless the note may be written next', async () => {
    vi.useFakeTimers()
    const kit = await signedInCvr()
    kit.web.on(PERSON, kai)
    expect(await ask(kit, note)).toBe('from the pug')
    expect(await ask(kit, profile)).toMatchObject({ displayName: 'Kai', bio: 'hi' })
    expect(await ask(kit, blocked)).toBe(true)
    expect(kit.web.asked).toEqual([PERSON])
    await ask(kit, note)
    expect(kit.web.asked).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(30_000)
    await ask(kit, blocked)
    expect(kit.web.asked).toHaveLength(3)
  })

  it('is read anew for the next account, whose note is another', async () => {
    const kit = await signedInCvr()
    kit.web.on(PERSON, kai)
    await ask(kit, note)
    kit.adapter.clearSession()
    kit.web.on('POST /users/auth', cvrMe({ username: 'morpheus', accessKey: 'key-2' }))
    await kit.adapter.login({ username: 'morpheus', password: 'x' })
    kit.web.sent.length = 0
    await ask(kit, profile)
    expect(kit.web.asked).toEqual([PERSON])
  })

  it('who is gone is not a failure, and an answer about somebody else is', async () => {
    expect(await answered(profile, PERSON, null, 404)).toBeNull()
    for (const call of [profile, blocked, note]) {
      await expect(answered(call, PERSON, { ...kai, id: CVR_ME })).rejects.toThrow('not about')
      await expect(answered(call, PERSON, null, 500)).rejects.toThrow('HTTP 500')
    }
  })

  it('may leave out whether they are blocked', async () => {
    expect(await answered(blocked, PERSON, { ...kai, isBlocked: false })).toBe(false)
    expect(await answered(blocked, PERSON, { id: KAI, name: 'Kai' })).toBeNull()
  })

  it('has worlds and groups', async () => {
    const worlds: Call = (a, l) => a.getProfileWorlds(KAI, l)
    expect(await answered(worlds, `${PERSON}/worlds`, [{ id: WORLD, name: 'Sky' }])).toMatchObject({
      complete: true,
      items: [{ worldId: WORLD, name: 'Sky' }]
    })
    const mine = { owned: [{ id: GROUP, name: 'Users' }], member: [] }
    const groups: Call = (a, l) => a.getProfileGroups(KAI, l)
    expect(await answered(groups, `${PERSON}/groups`, mine)).toMatchObject({
      items: [{ groupId: GROUP, role: null }]
    })
    // Only of their own can the user say what they are in it.
    expect(await answered((a, l) => a.getMyGroups(l), 'GET /groups', mine)).toMatchObject({
      items: [{ groupId: GROUP, role: 'owner' }]
    })
  })
})

describe('looking around', () => {
  const search =
    (term: string): Call =>
    (a, l) =>
      a.search(term, l)

  it('searches people and worlds with one request, the text as one step of its address', async () => {
    const found = [
      { type: 'user', id: KAI, name: 'Kai' },
      { type: 'world', id: WORLD, name: 'Sky' },
      { type: 'prop', id: AVATAR, name: 'Chair' }
    ]
    expect(await answered(search('sky/&?'), 'GET /search/sky%2F%26%3F', found)).toMatchObject({
      people: [{ userId: KAI }],
      worlds: [{ worldId: WORLD }]
    })
  })

  it.each(['.', '..'])('finds nothing for “%s”, which cannot be such a step', async (term) => {
    const kit = await signedInCvr()
    expect(await ask(kit, search(term))).toEqual({ people: [], worlds: [] })
    expect(kit.web.asked).toEqual([])
  })

  it.each([
    ['new', 'wrldnew'],
    ['updated', 'wrldrecentlyupdated']
  ] as const)('lists the %s worlds as CVRX does', async (list, category) => {
    const entries = Array.from({ length: 13 }, (_, index) => ({
      id: WORLD.replace(/1$/, index.toString(16)),
      name: `World ${index}`
    }))
    const worlds = await answered((a, l) => a.getWorldList(list, l), page(category), { entries })
    expect(worlds).toHaveLength(12)
  })

  it('counts who is online', async () => {
    const players: Call = (a, l) => a.getPlayersOnline(l)
    const what = `${DISCOVERY}/1/public/userstats`
    expect(await answered(players, what, { usersOnline: { overall: 412 } })).toBe(412)
    await expect(answered(players, what, { usersOnline: {} })).rejects.toThrow('no player count')
  })
})

describe('public worlds and rooms', () => {
  const context = ({ adapter }: CvrKit): ExploreRequestContext => ({
    signal: adapter.captureLease()!,
    priority: 'background',
    begun: vi.fn()
  })
  const world = { id: WORLD, name: 'Sky', instances: [{ id: ROOM }] }
  const askRoom = `${DISCOVERY}/1/instances/${encodeURIComponent(ROOM)}`

  it('are the first twelve that are busy now, unreadable ones left out', async () => {
    const kit = await signedInCvr()
    const odd = Array.from({ length: 11 }, () => ({ id: 'odd' }))
    const next = { ...world, id: AVATAR }
    kit.web.on(page('wrldactive'), { entries: [...odd, world, next], totalPages: 1 })
    const asked = context(kit)
    expect(await kit.adapter.getExploreCandidates(asked)).toMatchObject([
      { platform: 'chilloutvr', worldId: WORLD }
    ])
    expect(asked.begun).toHaveBeenCalledOnce()
    kit.web.on(page('wrldactive'), { odd: true })
    await expect(kit.adapter.getExploreCandidates(asked)).rejects.toThrow('no list')
  })

  it('come with their rooms, at most a hundred of them', async () => {
    const kit = await signedInCvr()
    const what = `${DISCOVERY}/1/worlds/${WORLD}`
    kit.web.on(what, world)
    expect(await kit.adapter.getExploreWorld(WORLD, context(kit))).toMatchObject({
      roomIds: [ROOM],
      roomsComplete: true
    })
    const many = Array.from({ length: 101 }, () => ({ id: ROOM }))
    kit.web.on(what, { ...world, instances: many })
    expect(await kit.adapter.getExploreWorld(WORLD, context(kit))).toMatchObject({
      roomIds: [ROOM],
      roomsComplete: false
    })
    kit.web.on(what, { ...world, id: AVATAR })
    await expect(kit.adapter.getExploreWorld(WORLD, context(kit))).rejects.toThrow('Unreadable')
  })

  it('show a room when it is known to be public', async () => {
    const kit = await signedInCvr()
    const read = (): Promise<unknown> =>
      kit.adapter.getExploreRoom({ worldId: WORLD, instanceId: ROOM }, context(kit))
    const room = { id: ROOM, world: { id: WORLD }, currentPlayerCount: 3 }
    kit.web.on(askRoom, { ...room, privacy: 'GroupPublic' })
    expect(await read()).toMatchObject({ roomId: ROOM, access: 'group-public' })
    kit.web.on(askRoom, { ...room, privacy: 'Friends' })
    expect(await read()).toBeNull()
    // It may be public, so it is not left out as a private one.
    for (const privacy of [undefined, 'FuturePrivacy', 0]) {
      kit.web.on(askRoom, { ...room, privacy })
      await expect(read()).rejects.toThrow('who may enter')
    }
    kit.web.on(askRoom, { ...room, world: { id: AVATAR }, privacy: 'Friends' })
    await expect(read()).rejects.toThrow('not about that')
  })

  it('are not asked for with an odd id', async () => {
    const kit = await signedInCvr()
    const odd = { worldId: WORLD, instanceId: 'https://elsewhere.example' }
    await expect(kit.adapter.getExploreRoom(odd, context(kit))).rejects.toThrow('Not a')
    await expect(kit.adapter.getExploreWorld('x', context(kit))).rejects.toThrow('Not an id')
    expect(kit.web.asked).toEqual([])
  })
})

describe('the user’s avatars and profile', () => {
  const robot = { id: AVATAR, name: 'Robot' }
  const worn = { avatarId: AVATAR, name: 'Robot' }

  it('are their own uploads, the one they wear and the details of one', async () => {
    const listed = [
      { ...robot, categories: ['avtrmine'] },
      { id: WORLD, name: 'A gift', categories: ['avtrshared'] }
    ]
    expect(await answered((a, l) => a.getOwnAvatars(l), 'GET /avatars', listed)).toMatchObject({
      complete: true,
      items: [{ avatarId: AVATAR, authorName: 'trinity' }]
    })
    const wears: Call = (a, l) => a.getCurrentAvatar(l)
    expect(await answered(wears, MYSELF, { id: CVR_ME, avatar: robot })).toMatchObject(worn)
    const details: Call = (a, l) => a.getAvatarDetails(AVATAR.toUpperCase(), l)
    const what = `GET /avatars/${AVATAR.toUpperCase()}`
    expect(await answered(details, what, robot)).toMatchObject(worn)
    for (const odd of [{ ...robot, id: WORLD }, { odd: true }]) {
      await expect(answered(details, what, odd)).rejects.toThrow('Unreadable')
    }
  })

  it('has two fields to edit', async () => {
    const own: Call = (a, l) => a.getOwnProfile(l)
    const wire = { id: CVR_ME.toUpperCase(), profileBio: ' hi ', profilePronouns: null }
    expect(await answered(own, MYSELF, wire)).toEqual({
      platform: 'chilloutvr',
      bio: 'hi',
      pronouns: '',
      status: null,
      statusText: null
    })
    await expect(answered(own, MYSELF, { ...wire, id: KAI })).rejects.toThrow('not about')
    await expect(answered(own, MYSELF, { ...wire, profileBio: 7 })).rejects.toThrow('no text')
  })

  it('go by the id ChilloutVR gave the user, in the letters it used', async () => {
    const kit = cvrKit()
    const id = CVR_ME.toUpperCase()
    kit.web.on('POST /users/auth', cvrMe({ userId: id }))
    await kit.adapter.login({ username: 'trinity', password: 'x' })
    expect(kit.accounts.at(-1)).toBe(id)
    kit.web.on(`GET /users/${id}`, { id: CVR_ME, avatar: robot })
    expect(await ask(kit, (a, l) => a.getCurrentAvatar(l))).toMatchObject(worn)
    const myself: Call = (a, l) => a.act('block', { userId: CVR_ME, requestId: null }, l)
    await expect(ask(kit, myself)).rejects.toMatchObject({ name: 'ActionRefusedError' })
  })
})

describe('the favorites in the user’s account', () => {
  const ASSIGN = 'POST /categories/assign'
  const hangouts = { key: 'worlds_a', name: 'Hangouts', capacity: null }
  const clubs = { key: 'worlds_b', name: 'Clubs', capacity: null }
  const best = { key: 'friends_1', name: 'Best', capacity: null }
  const askWorld = `${DISCOVERY}/1/worlds/${WORLD}`
  const change = {
    kind: 'world',
    id: WORLD,
    group: clubs,
    on: true,
    current: [],
    groups: [hangouts, clubs]
  } as const

  it('are the user’s own categories, and the worlds in each, page by page', async () => {
    const kit = await signedInCvr()
    kit.web.on('GET /categories', {
      friends: [
        { id: 'friends_online', name: 'Online' },
        { id: 'friends_1', name: 'Best' }
      ],
      worlds: [
        { id: 'wrldactive', name: 'Active' },
        { id: 'worlds_a', name: 'Hangouts' },
        { id: 'worlds_b', name: 'Clubs' }
      ]
    })
    const sky = { id: WORLD, name: 'Sky' }
    const moon = { id: AVATAR, name: 'Moon' }
    kit.web.on(page('worlds_a'), { entries: [sky], totalPages: 2 })
    kit.web.on(page('worlds_a', 1), { entries: [moon], totalPages: 2 })
    kit.web.on(page('worlds_b'), { entries: [sky], totalPages: 1 })
    const inA = { key: 'worlds_a', entryId: null }
    expect(await ask(kit, (a, l) => a.readGameFavorites(l))).toEqual({
      oneGroupPerItem: false,
      groups: { friend: [best], world: [hangouts, clubs] },
      friends: null,
      worlds: new Map([
        [WORLD, [inA, { key: 'worlds_b', entryId: null }]],
        [AVATAR, [inA]]
      ]),
      worldEvidence: [
        expect.objectContaining({ worldId: WORLD, sourceOrder: 0 }),
        expect.objectContaining({ worldId: AVATAR, sourceOrder: 1 })
      ]
    })
    expect(kit.web.asked).toHaveLength(4)
  })

  it('stop at four hundred worlds', async () => {
    const kit = await signedInCvr()
    const categories = ['worlds_a', 'worlds_b'].map((id) => ({ id, name: id }))
    kit.web.on('GET /categories', { worlds: categories })
    const entries = Array.from({ length: 400 }, (_, index) => ({
      id: `${WORLD.slice(0, -3)}${100 + index}`,
      name: 'Sky'
    }))
    kit.web.on(page('worlds_a'), { entries, totalPages: 2 })
    const read = await ask(kit, (a, l) => a.readGameFavorites(l))
    expect(read).toMatchObject({ worlds: { size: 400 }, worldEvidence: { length: 400 } })
    expect(kit.web.asked).toEqual(['GET /categories', page('worlds_a')])
  })

  it('stop at eight pages of one category', async () => {
    const kit = await signedInCvr()
    kit.web.on('GET /categories', { worlds: [{ id: 'worlds_a', name: 'All' }] })
    for (let i = 0; i < 9; i++) kit.web.on(page('worlds_a', i), { entries: [], totalPages: 99 })
    await ask(kit, (a, l) => a.readGameFavorites(l))
    expect(kit.web.asked).toHaveLength(1 + 8)
  })

  it.each([
    [true, ['wrldmine', 'worlds_a', 'worlds_z', 'worlds_a'], ['worlds_a', 'worlds_z', 'worlds_b']],
    [false, ['worlds_b', 'worlds_a', 'worlds_b'], ['worlds_a']]
  ])('change one (%s) and keep all others the world is in', async (on, before, after) => {
    const kit = await signedInCvr()
    kit.web.on(askWorld, { id: WORLD, name: 'Sky', categories: before })
    kit.web.on(ASSIGN, null)
    const known = await ask(kit, (a, l) => a.writeGameFavorite({ ...change, on }, l))
    expect(kit.web.asked).toEqual([askWorld, ASSIGN])
    // ChilloutVR's own categories are never named, one VRX does not list is kept.
    expect(kit.web.sent[1]!.body).toEqual({
      Uuid: WORLD,
      CategoryType: 'Worlds',
      Categories: after
    })
    expect(known).toEqual(
      after.filter((key) => key !== 'worlds_z').map((key) => ({ key, entryId: null }))
    )
  })

  it('send no write for what is so already', async () => {
    const kit = await signedInCvr()
    kit.web.on(askWorld, { id: WORLD, name: 'Sky', categories: ['worlds_b'] })
    await ask(kit, (a, l) => a.writeGameFavorite(change, l))
    expect(kit.web.asked).toEqual([askWorld])
  })

  it('remember which category a friend was put into', async () => {
    const kit = await signedInCvr()
    kit.web.on(PERSON, { id: KAI, name: 'Kai', categories: ['frndoffline', 'friends_2'] })
    kit.web.on(ASSIGN, null)
    const friend = { ...change, kind: 'friend', id: KAI, group: best, groups: [best] } as const
    expect(await ask(kit, (a, l) => a.writeGameFavorite(friend, l))).toEqual([
      { key: 'friends_1', entryId: null }
    ])
    expect(kit.web.sent[1]!.body).toMatchObject({ Uuid: KAI, CategoryType: 'Friends' })
    expect(kit.adapter.friendFavoriteGroups().get(KAI)).toEqual(['friends_2', 'friends_1'])
  })

  it.each([undefined, null, ['worlds_a', 7]])(
    'stay as they are when ChilloutVR does not name the categories (%j)',
    async (categories) => {
      const kit = await signedInCvr()
      kit.web.on(askWorld, { id: WORLD, name: 'Sky', categories })
      const write: Call = (a, l) => a.writeGameFavorite(change, l)
      await expect(ask(kit, write)).rejects.toThrow('did not name')
      expect(kit.web.asked).toEqual([askWorld])
    }
  )

  it.each([
    { ...change, group: { ...clubs, key: 'wrldactive' } },
    { ...change, group: best },
    { ...change, id: `${WORLD}/../x` },
    { ...change, kind: 'friend' as const, id: KAI }
  ])('send nothing for a favorite that cannot be (%#)', async (odd) => {
    const kit = await signedInCvr()
    await expect(ask(kit, (a, l) => a.writeGameFavorite(odd, l))).rejects.toThrow(
      'Not a ChilloutVR'
    )
    expect(kit.web.asked).toEqual([])
  })
})

it('joins with a link of its own, and has no invites to oneself', async () => {
  const { adapter } = await signedInCvr()
  const instance = instanceInfo({ worldId: WORLD, instanceId: ROOM })
  expect(adapter.buildJoinUrl(instance, 'desktop')).toContain(encodeURIComponent(ROOM))
  await expect(adapter.selfInvite()).rejects.toThrow('no invites')
})
