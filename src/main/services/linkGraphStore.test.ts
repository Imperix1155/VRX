import { beforeEach, describe, expect, it } from 'vitest'
import type { LinkChange, LinkedProfile, LinkPatch } from '@shared/linkedProfiles'
import type { Platform } from '@shared/types'
import { AccountSession } from './accountSession'
import { LinkGraphStore } from './linkGraphStore'
import { MemoryJson } from './__testutils__/memoryJson'

/** One saved person, as the file has them. */
interface Saved {
  id: string
  members: { platform: Platform; platformAccountId: string; friendId: string }[]
  [field: string]: unknown
}

function saved(id: string, vrchat: string, chilloutvr: string, more: object = {}): Saved {
  return {
    id,
    members: [
      { platform: 'vrchat', platformAccountId: 'usr_me', friendId: vrchat },
      { platform: 'chilloutvr', platformAccountId: 'cvr_me', friendId: chilloutvr }
    ],
    customName: null,
    defaultName: '',
    preferredPlatform: 'vrchat',
    pictureMode: 'preferred',
    sharedNote: '',
    revision: 1,
    ...more
  }
}

const file = (...people: Saved[]): object => ({
  storeFormatVersion: 2,
  revision: 1,
  people: Object.fromEntries(people.map((person) => [person.id, person]))
})

const link = (vrchat: string, chilloutvr: string, preferred: Platform = 'vrchat'): LinkChange => ({
  kind: 'link',
  friendIds: { vrchat, chilloutvr },
  preferredPlatform: preferred
})

describe('LinkGraphStore', () => {
  let storage: MemoryJson
  let accounts: AccountSession
  let names: Record<string, string>

  const open = (): LinkGraphStore => {
    let id = 0
    return new LinkGraphStore(
      accounts,
      (platform, friendId) => names[`${platform}:${friendId}`] ?? null,
      storage,
      undefined,
      () => `person_${++id}`
    )
  }

  beforeEach(() => {
    storage = new MemoryJson()
    accounts = new AccountSession()
    accounts.setAccount('vrchat', 'usr_me')
    accounts.setAccount('chilloutvr', 'cvr_me')
    names = { 'vrchat:usr_a': 'Alex', 'chilloutvr:cvr_a': 'Alex in CVR' }
  })

  /** Makes a change that has to work, and answers with everyone linked after it. */
  const change = (graph: LinkGraphStore, next: LinkChange): LinkedProfile[] => {
    const result = graph.apply(next)
    if (!result.ok) throw new Error(result.reason)
    return result.people
  }

  it('links two friends of the signed-in accounts, and a later run reads it back', () => {
    const people = change(open(), link('usr_a', 'cvr_a', 'chilloutvr'))
    expect(people).toEqual([
      {
        id: 'person_1',
        friendIds: { vrchat: 'usr_a', chilloutvr: 'cvr_a' },
        customName: null,
        defaultName: 'Alex in CVR',
        preferredPlatform: 'chilloutvr',
        pictureMode: 'preferred',
        sharedNote: ''
      }
    ])
    // VRX 1.5 reads the same file.
    expect(storage.value).toEqual(
      file(
        saved('person_1', 'usr_a', 'cvr_a', {
          defaultName: 'Alex in CVR',
          preferredPlatform: 'chilloutvr'
        })
      )
    )
    expect(open().list()).toEqual(people)
  })

  it('takes the place of both links the two friends had, in one write', () => {
    const other = {
      ...saved('other', 'usr_a', 'cvr_a'),
      members: [
        { platform: 'vrchat' as const, platformAccountId: 'usr_other', friendId: 'usr_a' },
        { platform: 'chilloutvr' as const, platformAccountId: 'cvr_other', friendId: 'cvr_a' }
      ]
    }
    const kept = saved('kept', 'usr_c', 'cvr_c')
    storage.value = file(
      saved('one', 'usr_a', 'cvr_a'),
      saved('two', 'usr_b', 'cvr_b'),
      kept,
      other
    )
    const graph = open()
    expect(change(graph, link('usr_a', 'cvr_b')).map(({ id }) => id)).toEqual(['kept', 'person_1'])
    expect(storage.writes).toBe(1)
    // The same friend linked by another account of the user's is another matter.
    expect(storage.value).toMatchObject({ people: { kept, other } })
  })

  it('leaves two friends who are linked already as they are', () => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a', { sharedNote: 'keep', customName: 'Al' }))
    const graph = open()
    const before = graph.list()
    expect(change(graph, link('usr_a', 'cvr_a', 'chilloutvr'))).toEqual(before)
    expect(storage.writes).toBe(0)
  })

  it.each(['vrchat', 'chilloutvr'] as const)('links nobody without a %s account', (platform) => {
    accounts.setAccount(platform, null)
    expect(open().apply(link('usr_a', 'cvr_a'))).toEqual({ ok: false, reason: 'unavailable' })
    expect(storage.writes).toBe(0)
  })

  it('shows a link as the accounts signed in now see it', () => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a'))
    const graph = open()
    accounts.setAccount('vrchat', null)
    expect(graph.list()).toMatchObject([{ friendIds: { vrchat: null, chilloutvr: 'cvr_a' } }])
    accounts.setAccount('chilloutvr', 'cvr_other')
    expect(graph.list()).toEqual([])
    accounts.setAccount('vrchat', 'usr_me')
    expect(graph.list()).toMatchObject([{ friendIds: { vrchat: 'usr_a', chilloutvr: null } }])
  })

  it('changes one person and nothing else about them', () => {
    // The numbers mean nothing here, but a file keeps those it has.
    storage.value = {
      ...file(
        saved('one', 'usr_a', 'cvr_a', { defaultName: 'Alex', revision: 7 }),
        saved('two', 'usr_b', 'cvr_b')
      ),
      revision: 12
    }
    const graph = open()
    const before = graph.list()
    const patch = { sharedNote: 'met at a party', customName: 'Al', pictureMode: 'merged' } as const
    const [one, two] = change(graph, { kind: 'update', personId: 'one', patch })
    expect(one).toEqual({ ...before[0], ...patch })
    expect(two).toEqual(before[1])
    expect(storage.value).toMatchObject({ revision: 12, people: { one: { revision: 7 } } })
  })

  it('keeps the name of the preferred account while it can be seen', () => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a', { defaultName: 'Old name' }))
    const graph = open()
    const nameAfter = (patch: LinkPatch): string | undefined =>
      change(graph, { kind: 'update', personId: 'one', patch })[0]?.defaultName
    expect(nameAfter({ sharedNote: 'x' })).toBe('Alex')
    expect(nameAfter({ preferredPlatform: 'chilloutvr' })).toBe('Alex in CVR')
    accounts.setAccount('vrchat', null)
    expect(nameAfter({ preferredPlatform: 'vrchat' })).toBe('Alex in CVR')
  })

  it('unlinks also while only one of the two accounts is signed in', () => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a'), saved('two', 'usr_b', 'cvr_b'))
    accounts.setAccount('chilloutvr', null)
    const people = change(open(), { kind: 'unlink', personId: 'one' })
    expect(people.map(({ id }) => id)).toEqual(['two'])
  })

  it.each([
    ['someone who is not there', () => 'nobody'],
    ['a name every object has', () => 'toString'],
    [
      "another account's link",
      () => {
        accounts.setAccount('vrchat', 'usr_other')
        accounts.setAccount('chilloutvr', null)
        return 'one'
      }
    ]
  ])('changes nothing about %s', (_who, setUp) => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a'))
    const personId = setUp()
    const graph = open()
    for (const next of [
      { kind: 'unlink', personId },
      { kind: 'update', personId, patch: { sharedNote: 'x' } }
    ] as const) {
      expect(graph.apply(next)).toEqual({ ok: false, reason: 'failed' })
    }
    expect(storage.writes).toBe(0)
  })

  it('writes nothing that breaks a rule of the file', () => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a'))
    const graph = open()
    for (const patch of [{ customName: '  ' }, { sharedNote: 'n'.repeat(501) }]) {
      expect(graph.apply({ kind: 'update', personId: 'one', patch }).ok).toBe(false)
    }
    expect(graph.apply(link('usr_b', '../bad')).ok).toBe(false)
    expect(storage.writes).toBe(0)
    // Only what is not blank counts, as in the field.
    const sharedNote = `${'n'.repeat(500)}  \n`
    const [one] = change(graph, { kind: 'update', personId: 'one', patch: { sharedNote } })
    expect(one?.sharedNote).toBe('n'.repeat(500))
  })

  it('stops at 5,000 people', () => {
    storage.value = file(
      ...Array.from({ length: 5_000 }, (_, i) => saved(`full_${i}`, `usr_${i}`, `cvr_${i}`))
    )
    const graph = open()
    expect(graph.list()).toHaveLength(5_000)
    expect(graph.apply(link('usr_a', 'cvr_a'))).toEqual({ ok: false, reason: 'failed' })
    expect(storage.writes).toBe(0)
  })

  it('saves new names in one write, only for friends it can see', () => {
    storage.value = file(
      saved('one', 'usr_a', 'cvr_a', { defaultName: 'Was Alex', sharedNote: 'Keep' }),
      saved('two', 'usr_b', 'cvr_b', { defaultName: 'Bea', preferredPlatform: 'chilloutvr' }),
      saved('three', 'usr_c', 'cvr_c', { defaultName: 'Cy' })
    )
    names = {
      'vrchat:usr_a': 'Alex',
      'chilloutvr:cvr_a': 'Not the preferred one',
      'chilloutvr:cvr_b': 'Bea'.padEnd(300, '!')
    }
    const graph = open()
    expect(graph.refreshNames()).toBe(true)
    expect(graph.list()).toMatchObject([
      { defaultName: 'Alex', sharedNote: 'Keep' },
      { defaultName: 'Bea'.padEnd(256, '!') },
      { defaultName: 'Cy' }
    ])
    expect(storage.writes).toBe(1)
    expect(graph.refreshNames()).toBe(false)

    // Another account may have a friend with the same id, or a name for them.
    accounts.setAccount('vrchat', 'usr_other')
    names['vrchat:usr_a'] = 'Someone else'
    expect(graph.refreshNames()).toBe(false)
    expect(storage.writes).toBe(1)
  })

  it('keeps everything as it was when it cannot save', () => {
    storage.value = file(saved('one', 'usr_a', 'cvr_a', { defaultName: 'Was Alex' }))
    const graph = open()
    const before = graph.list()
    storage.writeError = new Error('disk full')
    expect(graph.apply(link('usr_a', 'cvr_b'))).toEqual({ ok: false, reason: 'failed' })
    expect(graph.refreshNames()).toBe(false)
    expect(graph.list()).toEqual(before)
    storage.writeError = null
    expect(graph.refreshNames()).toBe(true)
  })

  it('answers nothing while the file cannot be read, and leaves it alone', () => {
    storage.readError = new Error('locked')
    const graph = open()
    expect(() => graph.list()).toThrow('locked')
    expect(graph.apply(link('usr_a', 'cvr_a'))).toEqual({ ok: false, reason: 'failed' })
    expect(graph.refreshNames()).toBe(false)
    expect(storage.writes).toBe(0)
    storage.readError = null
    expect(change(graph, link('usr_a', 'cvr_a'))).toHaveLength(1)
  })

  it.each([
    ['a person under another id', { ...file(), people: { other: saved('one', 'usr_a', 'cvr_a') } }],
    ['a friend in two links', file(saved('one', 'usr_a', 'cvr_a'), saved('two', 'usr_a', 'cvr_b'))],
    [
      'two friends of one platform',
      file({
        ...saved('one', 'usr_a', 'cvr_a'),
        members: [
          { platform: 'vrchat', platformAccountId: 'usr_me', friendId: 'usr_a' },
          { platform: 'vrchat', platformAccountId: 'usr_me', friendId: 'usr_b' }
        ]
      })
    ]
  ])('sets a file aside that holds %s', (_what, value) => {
    storage.value = value
    expect(open().list()).toEqual([])
    expect(storage.aside).toHaveLength(1)
  })
})
