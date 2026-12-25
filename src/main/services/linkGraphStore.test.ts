import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkChange, LinkedProfile, LinkProfileFile } from '@shared/linkedProfiles'
import type { LinkedPersonMember } from '@shared/types'
import { LinkGraphStore, StaleLinkError } from './linkGraphStore'
import { applyTo, findByMember } from './__testutils__/linkGraph'
import { MemoryJson } from './__testutils__/memoryJson'

const vrc = { platform: 'vrchat', platformAccountId: 'usr_me', friendId: 'usr_a' } as const
const cvr = { platform: 'chilloutvr', platformAccountId: 'cvr_me', friendId: 'cvr_a' } as const
const vrc2 = { ...vrc, friendId: 'usr_b' }
const cvr2 = { ...cvr, friendId: 'cvr_b' }

function pair(
  members: [LinkedPersonMember, LinkedPersonMember],
  reviewed: LinkedProfile[] = [],
  defaultName = 'Alex'
): LinkChange {
  return {
    kind: 'replace',
    members,
    preferredPlatform: 'vrchat',
    defaultName,
    expectedPeople: reviewed.map(({ id, revision }) => ({ id, revision }))
  }
}

describe('LinkGraphStore', () => {
  let storage: MemoryJson
  let createId: ReturnType<typeof vi.fn<() => string>>
  let graph: LinkGraphStore

  beforeEach(() => {
    let id = 0
    storage = new MemoryJson()
    createId = vi.fn(() => `person_${++id}`)
    graph = new LinkGraphStore(storage, undefined, createId)
  })

  const update = (
    person: LinkedProfile,
    patch: Extract<LinkChange, { kind: 'update' }>['patch']
  ): LinkedProfile =>
    applyTo(graph, {
      kind: 'update',
      personId: person.id,
      expectedRevision: person.revision,
      patch
    })

  it('links two accounts with a blank shared note, and a later run reads it back', () => {
    const person = applyTo(graph, pair([vrc, cvr]))
    expect(person).toEqual({
      id: 'person_1',
      members: [vrc, cvr],
      customName: null,
      defaultName: 'Alex',
      preferredPlatform: 'vrchat',
      pictureMode: 'preferred',
      sharedNote: '',
      revision: 1
    })
    expect(storage.value).toEqual({
      storeFormatVersion: 2,
      revision: 2,
      people: { person_1: person }
    })
    expect(new LinkGraphStore(storage).list()).toEqual([person])
  })

  it('changes a link and moves both its revision and the file revision', () => {
    const person = applyTo(graph, pair([vrc, cvr]))
    const before = graph.snapshot().storeRevision
    const patch = { sharedNote: 'shared', customName: 'Local name', pictureMode: 'merged' } as const
    expect(update(person, patch)).toEqual({ ...person, ...patch, revision: 2 })
    expect(graph.snapshot().storeRevision).toBe(before + 1)
  })

  it('unlinks without touching other links, also for the same friend of another account', () => {
    const own = applyTo(graph, pair([vrc, cvr]))
    const other = applyTo(
      graph,
      pair([
        { ...vrc, platformAccountId: 'usr_other' },
        { ...cvr, platformAccountId: 'cvr_other' }
      ])
    )
    expect(graph.list()).toEqual([own, other])
    expect(applyTo(graph, { kind: 'unlink', personId: own.id, expectedRevision: 1 })).toEqual(own)
    expect(graph.list()).toEqual([other])
  })

  it('replaces two reviewed links in one write and leaves their other accounts unlinked', () => {
    const a = applyTo(graph, pair([vrc, cvr]))
    const b = applyTo(graph, pair([vrc2, cvr2]))
    const writes = storage.writes
    const replacement = applyTo(graph, pair([vrc, cvr2], [a, b]))
    expect(storage.writes).toBe(writes + 1)
    expect(graph.list()).toEqual([replacement])
    expect(findByMember(graph, cvr)).toBeNull()
    expect(findByMember(graph, vrc2)).toBeNull()
  })

  it('does nothing when the same pair is linked again', () => {
    const edited = update(applyTo(graph, pair([vrc, cvr])), { sharedNote: 'keep' })
    const writes = storage.writes
    expect(applyTo(graph, pair([cvr, vrc], [], 'Other'))).toEqual(edited)
    expect(storage.writes).toBe(writes)
    expect(createId).toHaveBeenCalledTimes(1)
  })

  it('refuses a change to a link the user has not seen as it is now', () => {
    const seen = applyTo(graph, pair([vrc, cvr]))
    update(seen, { sharedNote: 'new text' })
    const saved = structuredClone(storage.value)
    const stale: LinkChange[] = [
      pair([vrc, cvr2]),
      pair([vrc, cvr2], [seen]),
      { kind: 'unlink', personId: seen.id, expectedRevision: seen.revision },
      { kind: 'update', personId: seen.id, expectedRevision: seen.revision, patch: {} },
      { kind: 'unlink', personId: 'someone_else', expectedRevision: 1 },
      { kind: 'unlink', personId: 'toString', expectedRevision: 1 }
    ]
    for (const change of stale) expect(() => graph.apply(change)).toThrow(StaleLinkError)
    expect(storage.value).toEqual(saved)
  })

  it('writes nothing that breaks a rule', () => {
    const person = applyTo(graph, pair([vrc, cvr]))
    const saved = structuredClone(storage.value)
    expect(() => graph.apply(pair([vrc2, { ...vrc2, friendId: 'usr_c' }]))).toThrow()
    expect(() => update(person, { customName: '' })).toThrow()
    expect(() => update(person, { sharedNote: 'n'.repeat(501) })).toThrow()
    expect(() => graph.apply(pair([vrc2, { ...cvr2, friendId: '../bad' }]))).toThrow()
    expect(storage.value).toEqual(saved)
  })

  it('stops at 5,000 people', () => {
    const people = Object.fromEntries(
      Array.from({ length: 5_000 }, (_, index): [string, LinkedProfile] => {
        const id = `full_${index}`
        const members: LinkedProfile['members'] = [
          { ...vrc, friendId: `usr_${index}` },
          { ...cvr, friendId: `cvr_${index}` }
        ]
        return [
          id,
          {
            id,
            members,
            customName: null,
            defaultName: '',
            preferredPlatform: 'vrchat',
            pictureMode: 'preferred',
            sharedNote: '',
            revision: 1
          }
        ]
      })
    )
    const full: LinkProfileFile = { storeFormatVersion: 2, revision: 1, people }
    storage.value = full
    expect(graph.list()).toHaveLength(5_000)
    expect(() => graph.apply(pair([vrc, cvr]))).toThrow()
    expect(storage.writes).toBe(0)
  })

  it('keeps the links it had when a save fails', () => {
    const person = applyTo(graph, pair([vrc, cvr]))
    storage.writeError = new Error('disk full')
    expect(() => graph.apply(pair([vrc, cvr2], [person]))).toThrow('disk full')
    expect(() => graph.refreshDefaultNames(new Map([[person.id, 'Renamed']]))).toThrow('disk full')
    expect(graph.list()).toEqual([person])
  })

  it('refreshes several names in one write and keeps notes and custom names', () => {
    const a = update(applyTo(graph, pair([vrc, cvr], [], 'A')), {
      sharedNote: 'Keep',
      customName: 'Custom'
    })
    const b = applyTo(graph, pair([vrc2, cvr2], [], 'B'))
    const writes = storage.writes
    const names = new Map([
      [a.id, 'Renamed A'],
      [b.id, 'Renamed B']
    ])
    expect(graph.refreshDefaultNames(names).profiles).toEqual([
      { ...a, defaultName: 'Renamed A', revision: a.revision + 1 },
      { ...b, defaultName: 'Renamed B', revision: b.revision + 1 }
    ])
    expect(storage.writes).toBe(writes + 1)
  })

  it('lists nobody while the file cannot be read, and changes nothing', () => {
    storage.value = { storeFormatVersion: 3, people: {} }
    expect(graph.list()).toEqual([])
    expect(() => graph.snapshot()).toThrow('newer version')
    expect(() => graph.apply(pair([vrc, cvr]))).toThrow('newer version')
    expect(storage.writes).toBe(0)
  })

  it.each([
    ['a link under another id', (person: LinkedProfile) => ({ other: person })],
    [
      'an account in two links',
      (person: LinkedProfile) => ({
        [person.id]: person,
        second: { ...person, id: 'second', members: [vrc, cvr2] }
      })
    ]
  ])('sets a file aside that holds %s', (_case, people) => {
    const person = applyTo(graph, pair([vrc, cvr]))
    storage.value = { storeFormatVersion: 2, revision: 1, people: people(person) }
    expect(new LinkGraphStore(storage).list()).toEqual([])
    expect(storage.aside).toHaveLength(1)
  })
})
