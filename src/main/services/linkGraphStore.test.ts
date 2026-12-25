import { describe, expect, it, vi } from 'vitest'
import type { LinkedPersonMember } from '@shared/types'
import type { LinkChange, LinkedProfile, LinkProfileFile } from '@shared/linkedProfiles'
import { LinkGraphStore, type LinkGraphStorage } from './linkGraphStore'
import { applyTo, findByMember } from './__testutils__/linkGraph'

vi.mock('electron-store', () => ({ default: class {} }))
vi.mock('electron', () => ({ app: { getPath: () => '/fixture-user-data' } }))

class MemoryLinkGraphStorage implements LinkGraphStorage {
  value: unknown = {}
  writes: Array<LinkProfileFile> = []
  writeError: Error | null = null
  backupError: Error | null = null
  reads = 0
  backups = 0

  read(): unknown {
    this.reads += 1
    return this.value
  }

  write(value: LinkProfileFile): void {
    if (this.writeError) throw this.writeError
    this.value = structuredClone(value)
    this.writes.push(structuredClone(value))
  }

  backup(): void {
    if (this.backupError) throw this.backupError
    this.backups += 1
  }
}

interface LegacyLinkedPerson {
  id: string
  members: [LinkedPersonMember, LinkedPersonMember]
  displayName: string | null
}

function asLegacyPerson(profile: LinkedProfile): LegacyLinkedPerson {
  return {
    id: profile.id,
    members: profile.members,
    displayName: profile.customName
  }
}

/**
 * Keeps the pre-v2 hardening cases compact while every mutation still crosses
 * the production v2 apply boundary. New behavior tests below use the real API.
 */
class FixtureLinkGraphStore {
  private readonly graph: LinkGraphStore

  constructor(storage?: LinkGraphStorage, createPersonId?: () => string) {
    this.graph = new LinkGraphStore(storage, createPersonId)
  }

  list(): LegacyLinkedPerson[] {
    return this.graph.list().map(asLegacyPerson)
  }

  getByMember(member: LinkedPersonMember): LegacyLinkedPerson | null {
    const profile = findByMember(this.graph, member)
    return profile === null ? null : asLegacyPerson(profile)
  }

  link(
    firstMember: LinkedPersonMember,
    secondMember: LinkedPersonMember,
    displayName: string | null = null
  ): LegacyLinkedPerson {
    let profile = applyTo(this.graph, {
      kind: 'replace',
      members: [firstMember, secondMember],
      preferredPlatform: 'vrchat',
      defaultName: displayName ?? '',
      expectedPeople: []
    })
    if (displayName !== null) {
      profile = applyTo(this.graph, {
        kind: 'update',
        personId: profile.id,
        expectedRevision: profile.revision,
        patch: { customName: displayName }
      })
    }
    return asLegacyPerson(profile)
  }

  unlink(personId: string): LegacyLinkedPerson {
    const profile = this.graph.list().find((candidate) => candidate.id === personId)
    const removed = applyTo(this.graph, {
      kind: 'unlink',
      personId,
      expectedRevision: profile?.revision ?? 1
    })
    return asLegacyPerson(removed)
  }
}

const vrchatA = { platform: 'vrchat' as const, platformAccountId: 'usr_a', friendId: 'usr_shared' }
const vrchatB = { platform: 'vrchat' as const, platformAccountId: 'usr_b', friendId: 'usr_shared' }
const chilloutvrA = {
  platform: 'chilloutvr' as const,
  platformAccountId: 'cvr_a',
  friendId: 'cvr_shared'
}
const chilloutvrB = {
  platform: 'chilloutvr' as const,
  platformAccountId: 'cvr_b',
  friendId: 'cvr_second'
}

describe('LinkGraphStore', () => {
  it('does no storage I/O during construction', () => {
    const storage = new MemoryLinkGraphStorage()

    new LinkGraphStore(storage)

    expect(storage.reads).toBe(0)
    expect(storage.writes).toHaveLength(0)
  })

  describe('recoverDamagedFile', () => {
    it('moves a file it cannot read aside, so links work again from empty', () => {
      for (const damaged of ['{"storeFormatVersion":2,"people":{', { storeFormatVersion: 2 }]) {
        const storage = new MemoryLinkGraphStorage()
        storage.value = damaged
        const setAside = vi.fn(() => {
          storage.value = {}
        })
        const log = vi.fn()
        const store = new LinkGraphStore(Object.assign(storage, { setAside }))
        expect(() => store.snapshot()).toThrow()

        store.recoverDamagedFile(log)

        expect(setAside).toHaveBeenCalledOnce()
        expect(log).toHaveBeenCalledWith(
          'link graph: damaged file kept as link-graph.corrupt-*.json; starting fresh'
        )
        expect(store.snapshot().profiles).toEqual([])
      }
    })

    it("leaves a readable file, an empty one and a newer version's file alone", () => {
      for (const kept of [
        {},
        { storeFormatVersion: 2, revision: 1, people: {} },
        { storeFormatVersion: 999, people: {} },
        '{"storeFormatVersion":999,"people":{'
      ]) {
        const storage = new MemoryLinkGraphStorage()
        storage.value = kept
        const setAside = vi.fn()
        new LinkGraphStore(Object.assign(storage, { setAside })).recoverDamagedFile()
        expect(setAside).not.toHaveBeenCalled()
        expect(storage.writes).toHaveLength(0)
      }
    })

    it('keeps a file it could not read at all, and one it could not move', () => {
      const log = vi.fn()
      const unreadable = new MemoryLinkGraphStorage()
      const setAside = vi.fn()
      unreadable.read = () => {
        throw Object.assign(new Error("EACCES: permission denied, open '/srv/link-graph.json'"), {
          code: 'EACCES'
        })
      }
      new LinkGraphStore(Object.assign(unreadable, { setAside })).recoverDamagedFile(log)
      expect(setAside).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith('link graph: could not read the file; keeping it', 'EACCES')

      const stuck = new MemoryLinkGraphStorage()
      stuck.value = 'not json'
      const busy = vi.fn(() => {
        throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })
      })
      new LinkGraphStore(Object.assign(stuck, { setAside: busy })).recoverDamagedFile(log)
      expect(log).toHaveBeenCalledWith('link graph: could not move the damaged file aside', 'EBUSY')
    })
  })

  it('creates a complete v2 profile through apply', () => {
    const storage = new MemoryLinkGraphStorage()
    const graph = new LinkGraphStore(storage, () => 'person_v2')

    expect(
      applyTo(graph, {
        kind: 'replace',
        members: [vrchatA, chilloutvrA],
        preferredPlatform: 'chilloutvr',
        defaultName: 'Casey',
        expectedPeople: []
      })
    ).toEqual({
      id: 'person_v2',
      members: [vrchatA, chilloutvrA],
      customName: null,
      defaultName: 'Casey',
      preferredPlatform: 'chilloutvr',
      pictureMode: 'preferred',
      sharedNote: '',
      revision: 1
    })
    expect(storage.value).toEqual({
      storeFormatVersion: 2,
      revision: expect.any(Number),
      people: {
        person_v2: {
          id: 'person_v2',
          members: [vrchatA, chilloutvrA],
          customName: null,
          defaultName: 'Casey',
          preferredPlatform: 'chilloutvr',
          pictureMode: 'preferred',
          sharedNote: '',
          revision: 1
        }
      }
    })
  })

  it('returns the existing profile for a repeated same-pair replacement without writing or generating an id', () => {
    const storage = new MemoryLinkGraphStorage()
    const createPersonId = vi.fn(() => 'person_same_pair')
    const graph = new LinkGraphStore(storage, createPersonId)
    const change: LinkChange = {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    }
    const first = applyTo(graph, change)

    expect(applyTo(graph, change)).toEqual(first)
    expect(createPersonId).toHaveBeenCalledTimes(1)
    expect(storage.writes).toHaveLength(1)
  })

  it('rejects an unreviewed replacement that conflicts with an existing profile', () => {
    const storage = new MemoryLinkGraphStorage()
    const ids = ['person_existing', 'person_unreviewed']
    const graph = new LinkGraphStore(storage, () => ids.shift() ?? 'unexpected')
    applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    })

    expect(() =>
      applyTo(graph, {
        kind: 'replace',
        members: [vrchatA, chilloutvrB],
        preferredPlatform: 'vrchat',
        defaultName: 'Alex',
        expectedPeople: []
      })
    ).toThrow(/stale/)
    expect(storage.writes).toHaveLength(1)
  })

  it('replaces two reviewed profiles in one write and leaves both unselected members unlinked', () => {
    const storage = new MemoryLinkGraphStorage()
    const ids = ['person_a', 'person_b', 'person_replacement']
    const graph = new LinkGraphStore(storage, () => ids.shift() ?? 'unexpected')
    const personA = applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    })
    const personB = applyTo(graph, {
      kind: 'replace',
      members: [vrchatB, chilloutvrB],
      preferredPlatform: 'chilloutvr',
      defaultName: 'Blair',
      expectedPeople: []
    })
    const revisedA = applyTo(graph, {
      kind: 'update',
      personId: personA.id,
      expectedRevision: personA.revision,
      patch: { sharedNote: 'note a' }
    })
    const revisedB = applyTo(graph, {
      kind: 'update',
      personId: personB.id,
      expectedRevision: personB.revision,
      patch: { sharedNote: 'note b' }
    })
    const writesBeforeReplacement = storage.writes.length

    const replacement = applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrB],
      preferredPlatform: 'chilloutvr',
      defaultName: 'Casey',
      expectedPeople: [
        { id: revisedA.id, revision: revisedA.revision },
        { id: revisedB.id, revision: revisedB.revision }
      ]
    })

    expect(replacement).toMatchObject({
      id: 'person_replacement',
      members: [vrchatA, chilloutvrB],
      defaultName: 'Casey',
      preferredPlatform: 'chilloutvr',
      sharedNote: '',
      revision: 1
    })
    expect(findByMember(graph, chilloutvrA)).toBeNull()
    expect(findByMember(graph, vrchatB)).toBeNull()
    expect(graph.list()).toEqual([replacement])
    expect(storage.writes).toHaveLength(writesBeforeReplacement + 1)
  })

  it('keeps both old profiles and notes when a reviewed replacement cannot commit', () => {
    const storage = new MemoryLinkGraphStorage()
    const ids = ['person_a', 'person_b', 'person_replacement']
    const graph = new LinkGraphStore(storage, () => ids.shift() ?? 'unexpected')
    const personA = applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    })
    const personB = applyTo(graph, {
      kind: 'replace',
      members: [vrchatB, chilloutvrB],
      preferredPlatform: 'chilloutvr',
      defaultName: 'Blair',
      expectedPeople: []
    })
    const revisedA = applyTo(graph, {
      kind: 'update',
      personId: personA.id,
      expectedRevision: personA.revision,
      patch: { sharedNote: 'keep a' }
    })
    const revisedB = applyTo(graph, {
      kind: 'update',
      personId: personB.id,
      expectedRevision: personB.revision,
      patch: { sharedNote: 'keep b' }
    })
    const before = structuredClone(storage.value)
    storage.writeError = new Error('fixture write failure')

    expect(() =>
      applyTo(graph, {
        kind: 'replace',
        members: [vrchatA, chilloutvrB],
        preferredPlatform: 'vrchat',
        defaultName: 'Casey',
        expectedPeople: [
          { id: revisedA.id, revision: revisedA.revision },
          { id: revisedB.id, revision: revisedB.revision }
        ]
      })
    ).toThrow('fixture write failure')
    expect(storage.value).toEqual(before)
  })

  it('rejects an unlink confirmation after the shared note revision changes', () => {
    const storage = new MemoryLinkGraphStorage()
    const graph = new LinkGraphStore(storage, () => 'person_stale_note')
    const reviewed = applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    })
    applyTo(graph, {
      kind: 'update',
      personId: reviewed.id,
      expectedRevision: reviewed.revision,
      patch: { sharedNote: 'new text' }
    })

    expect(() =>
      applyTo(graph, {
        kind: 'unlink',
        personId: reviewed.id,
        expectedRevision: reviewed.revision
      })
    ).toThrow(/stale/)
  })

  it('increments both the profile and file revision for an update', () => {
    const storage = new MemoryLinkGraphStorage()
    const graph = new LinkGraphStore(storage, () => 'person_revision')
    const created = applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    })
    const beforeFileRevision = (storage.value as LinkProfileFile).revision

    const updated = applyTo(graph, {
      kind: 'update',
      personId: created.id,
      expectedRevision: created.revision,
      patch: { pictureMode: 'merged' }
    })

    expect(updated.revision).toBe(created.revision + 1)
    expect((storage.value as LinkProfileFile).revision).toBe(beforeFileRevision + 1)
  })

  it.each([
    ['an empty custom name', { customName: '' }],
    ['an overlength shared note', { sharedNote: 'n'.repeat(501) }]
  ] as const)('rejects %s without writing', (_case, patch) => {
    const storage = new MemoryLinkGraphStorage()
    const graph = new LinkGraphStore(storage, () => 'person_invalid_patch')
    const created = applyTo(graph, {
      kind: 'replace',
      members: [vrchatA, chilloutvrA],
      preferredPlatform: 'vrchat',
      defaultName: 'Alex',
      expectedPeople: []
    })
    const writesBefore = storage.writes.length

    expect(() =>
      applyTo(graph, {
        kind: 'update',
        personId: created.id,
        expectedRevision: created.revision,
        patch
      })
    ).toThrow()
    expect(storage.writes).toHaveLength(writesBefore)
  })

  it('migrates a fully valid v1 profile once and preserves its identity and member order', () => {
    const storage = new MemoryLinkGraphStorage()
    storage.value = {
      storeFormatVersion: 1,
      people: {
        person_legacy: {
          id: 'person_legacy',
          members: [chilloutvrA, vrchatA],
          displayName: 'Legacy name'
        }
      }
    }
    const graph = new LinkGraphStore(storage)

    expect(graph.list()).toEqual([
      {
        id: 'person_legacy',
        members: [chilloutvrA, vrchatA],
        customName: 'Legacy name',
        defaultName: 'Legacy name',
        preferredPlatform: 'chilloutvr',
        pictureMode: 'preferred',
        sharedNote: '',
        revision: 1
      }
    ])
    expect(storage.backups).toBe(1)
    expect(storage.writes).toHaveLength(1)
    expect(storage.value).toMatchObject({ storeFormatVersion: 2 })

    graph.list()
    expect(storage.backups).toBe(1)
    expect(storage.writes).toHaveLength(1)
  })

  it('migrates v1 on a lookup as the first public operation', () => {
    const storage = new MemoryLinkGraphStorage()
    storage.value = {
      storeFormatVersion: 1,
      people: {
        person_legacy_lookup: {
          id: 'person_legacy_lookup',
          members: [vrchatA, chilloutvrA],
          displayName: null
        }
      }
    }
    const graph = new LinkGraphStore(storage)

    expect(findByMember(graph, vrchatA)?.id).toBe('person_legacy_lookup')
    expect(storage.backups).toBe(1)
    expect(storage.writes).toHaveLength(1)
    expect(storage.value).toMatchObject({ storeFormatVersion: 2 })
  })

  it('keeps valid v1 bytes readable and untouched when the migration backup fails', () => {
    const storage = new MemoryLinkGraphStorage()
    const legacy = {
      storeFormatVersion: 1,
      people: {
        person_legacy_failure: {
          id: 'person_legacy_failure',
          members: [vrchatA, chilloutvrA],
          displayName: null
        }
      }
    }
    storage.value = structuredClone(legacy)
    storage.backupError = new Error('backup unavailable')
    const graph = new LinkGraphStore(storage)

    expect(graph.list().map((profile) => profile.id)).toEqual(['person_legacy_failure'])
    expect(storage.value).toEqual(legacy)
    expect(storage.writes).toHaveLength(0)
  })

  it('keeps identical upstream friend ids from distinct accounts as separate members', () => {
    const storage = new MemoryLinkGraphStorage()
    const ids = ['person_a', 'person_b']
    const store = new FixtureLinkGraphStore(storage, () => ids.shift() ?? 'unexpected')

    store.link(vrchatA, chilloutvrA)
    store.link(vrchatB, chilloutvrB)

    expect(store.list()).toEqual([
      {
        id: 'person_a',
        members: [vrchatA, chilloutvrA],
        displayName: null
      },
      {
        id: 'person_b',
        members: [vrchatB, chilloutvrB],
        displayName: null
      }
    ])
  })

  it('round-trips a link through a new store instance', () => {
    const storage = new MemoryLinkGraphStorage()
    const writer = new FixtureLinkGraphStore(storage, () => 'person_roundtrip')
    const expected: LegacyLinkedPerson = {
      id: 'person_roundtrip',
      members: [vrchatA, chilloutvrA],
      displayName: 'Alex'
    }

    expect(writer.link(vrchatA, chilloutvrA, 'Alex')).toEqual(expected)

    const reader = new FixtureLinkGraphStore(storage)
    expect(reader.list()).toEqual([expected])
    expect(reader.getByMember(vrchatA)).toEqual(expected)
  })

  it('rejects a link with two members from the same platform without persisting it', () => {
    const storage = new MemoryLinkGraphStorage()
    const store = new FixtureLinkGraphStore(storage, () => 'person_same_platform')

    expect(() => store.link(vrchatA, vrchatB)).toThrow('one member per platform')
    expect(storage.writes).toHaveLength(0)
  })

  it('rejects a conflicting fixture link as stale without persisting a second person', () => {
    const storage = new MemoryLinkGraphStorage()
    const ids = ['person_first', 'person_second']
    const store = new FixtureLinkGraphStore(storage, () => ids.shift() ?? 'unexpected')
    store.link(vrchatA, chilloutvrA)

    expect(() => store.link(vrchatA, chilloutvrB)).toThrow(/stale/)
    expect(store.list()).toHaveLength(1)
    expect(storage.writes).toHaveLength(1)
  })

  it('unlinks only graph references and returns the removed person losslessly', () => {
    const storage = new MemoryLinkGraphStorage()
    const store = new FixtureLinkGraphStore(storage, () => 'person_unlink')
    const person = store.link(vrchatA, chilloutvrA)

    expect(store.unlink(person.id)).toEqual(person)
    expect(store.getByMember(vrchatA)).toBeNull()
    expect(store.getByMember(chilloutvrA)).toBeNull()
    expect(store.list()).toEqual([])
  })

  it('fails closed on corrupt storage and does not overwrite it', () => {
    const storage = new MemoryLinkGraphStorage()
    storage.value = { storeFormatVersion: 1, people: [] }
    const store = new FixtureLinkGraphStore(storage, () => 'person_corrupt')

    expect(store.list()).toEqual([])
    expect(() => store.link(vrchatA, chilloutvrA)).toThrow('storage could not be loaded')
    expect(storage.writes).toHaveLength(0)
  })

  it.each([
    ['corrupt', { storeFormatVersion: 1, people: [] }, 'storage could not be loaded'],
    ['future', { storeFormatVersion: 999, people: {} }, 'written by a newer version']
  ] as const)(
    'fails closed instead of reporting a missing unlink when storage is %s',
    (_kind, value, expectedError) => {
      const storage = new MemoryLinkGraphStorage()
      storage.value = value
      const store = new FixtureLinkGraphStore(storage)

      expect(() => store.unlink('person_maybe_present')).toThrow(expectedError)
      expect(storage.writes).toHaveLength(0)
    }
  )

  it('refuses to overwrite a graph written by a newer build', () => {
    const storage = new MemoryLinkGraphStorage()
    storage.value = { storeFormatVersion: 999, people: {}, futureField: 'preserve' }
    const store = new FixtureLinkGraphStore(storage, () => 'person_future')

    expect(() => store.link(vrchatA, chilloutvrA)).toThrow('written by a newer version')
    expect(storage.writes).toHaveLength(0)
  })

  it('fails closed instead of dropping an own __proto__ persisted person', () => {
    const storage = new MemoryLinkGraphStorage()
    storage.value = JSON.parse(`{
      "storeFormatVersion": 1,
      "people": {
        "__proto__": {
          "id": "__proto__",
          "members": [
            { "platform": "vrchat", "platformAccountId": "usr_a", "friendId": "usr_shared" },
            { "platform": "chilloutvr", "platformAccountId": "cvr_a", "friendId": "cvr_shared" }
          ],
          "displayName": null
        }
      }
    }`)
    const store = new FixtureLinkGraphStore(storage, () => 'person_after_corruption')

    expect(store.list()).toEqual([])
    expect(() => store.link(vrchatA, chilloutvrA)).toThrow('storage could not be loaded')
    expect(storage.writes).toHaveLength(0)
  })

  it('rejects a prototype-dangerous generated person id without persisting', () => {
    const storage = new MemoryLinkGraphStorage()
    const store = new FixtureLinkGraphStore(storage, () => '__proto__')

    expect(() => store.link(vrchatA, chilloutvrA)).toThrow()
    expect(storage.writes).toHaveLength(0)
  })

  it.each(['toString', 'valueOf', 'hasOwnProperty', '__defineGetter__'])(
    'creates and removes a schema-valid person id named %s',
    (personId) => {
      const storage = new MemoryLinkGraphStorage()
      const store = new FixtureLinkGraphStore(storage, () => personId)

      const person = store.link(vrchatA, chilloutvrA)

      expect(person.id).toBe(personId)
      expect(store.unlink(personId)).toEqual(person)
      expect(store.list()).toEqual([])
    }
  )

  it.each(['toString', 'valueOf', 'hasOwnProperty', '__defineGetter__'])(
    'does not treat inherited Object.prototype name %s as an existing person',
    (personId) => {
      const storage = new MemoryLinkGraphStorage()
      const store = new FixtureLinkGraphStore(storage)

      expect(() => store.unlink(personId)).toThrow(/stale/)
      expect(storage.writes).toHaveLength(0)
    }
  )

  it('does not depend on the active-account epoch to preserve installation-global links', () => {
    const storage = new MemoryLinkGraphStorage()
    const writer = new FixtureLinkGraphStore(storage, () => 'person_global')
    writer.link(vrchatA, chilloutvrA)

    const storeAfterAccountChange = new FixtureLinkGraphStore(storage)
    expect(storeAfterAccountChange.getByMember(vrchatA)?.id).toBe('person_global')
  })

  it('refreshes list and getByMember from another live store instance', () => {
    const storage = new MemoryLinkGraphStorage()
    const writer = new FixtureLinkGraphStore(storage, () => 'person_writer')
    const reader = new FixtureLinkGraphStore(storage, () => 'person_reader')

    writer.link(vrchatA, chilloutvrA)

    expect(reader.list()).toEqual([
      { id: 'person_writer', members: [vrchatA, chilloutvrA], displayName: null }
    ])
    expect(reader.getByMember(vrchatA)?.id).toBe('person_writer')
  })

  it('preserves sequential links made through two live store instances', () => {
    const storage = new MemoryLinkGraphStorage()
    const first = new FixtureLinkGraphStore(storage, () => 'person_first')
    const second = new FixtureLinkGraphStore(storage, () => 'person_second')

    first.link(vrchatA, chilloutvrA)
    second.link(vrchatB, chilloutvrB)

    expect(new FixtureLinkGraphStore(storage).list().map((person) => person.id)).toEqual([
      'person_first',
      'person_second'
    ])
  })

  it('preserves another instance’s link when unlinking after its write', () => {
    const storage = new MemoryLinkGraphStorage()
    const first = new FixtureLinkGraphStore(storage, () => 'person_first')
    const second = new FixtureLinkGraphStore(storage, () => 'person_second')
    first.link(vrchatA, chilloutvrA)
    second.link(vrchatB, chilloutvrB)

    first.unlink('person_first')

    expect(new FixtureLinkGraphStore(storage).list()).toEqual([
      { id: 'person_second', members: [vrchatB, chilloutvrB], displayName: null }
    ])
  })

  it('refreshes duplicate-id and capacity decisions before linking', () => {
    const storage = new MemoryLinkGraphStorage()
    const first = new FixtureLinkGraphStore(storage, () => 'person_duplicate')
    const duplicateId = new FixtureLinkGraphStore(storage, () => 'person_duplicate')
    first.link(vrchatA, chilloutvrA)

    expect(() => duplicateId.link(vrchatB, chilloutvrB)).toThrow('generated a duplicate person id')

    const fullPeople = Object.fromEntries(
      Array.from({ length: 5_000 }, (_, index) => [
        `person_${index}`,
        {
          id: `person_${index}`,
          members: [
            { platform: 'vrchat', platformAccountId: `usr_${index}`, friendId: `friend_${index}` },
            {
              platform: 'chilloutvr',
              platformAccountId: `cvr_${index}`,
              friendId: `cvr_friend_${index}`
            }
          ],
          displayName: null
        }
      ])
    )
    const capped = new FixtureLinkGraphStore(storage, () => 'person_over_capacity')
    storage.value = { storeFormatVersion: 1, people: fullPeople }

    expect(() => capped.link(vrchatA, chilloutvrA)).toThrow('maximum linked people reached')
  })

  it.each([
    ['corrupt', { storeFormatVersion: 1, people: [] }, 'storage could not be loaded'],
    ['future', { storeFormatVersion: 999, people: {} }, 'written by a newer version']
  ] as const)(
    'fails closed without overwrite when another instance replaces storage with %s data',
    (_kind, replacement, expectedError) => {
      const storage = new MemoryLinkGraphStorage()
      const stale = new FixtureLinkGraphStore(storage, () => 'person_stale')
      storage.value = replacement

      expect(() => stale.link(vrchatA, chilloutvrA)).toThrow(expectedError)
      expect(storage.writes).toHaveLength(0)
    }
  )

  it('does not retain a stale graph after a write failure', () => {
    const storage = new MemoryLinkGraphStorage()
    const stale = new FixtureLinkGraphStore(storage, () => 'person_failed')
    const writer = new FixtureLinkGraphStore(storage, () => 'person_external')
    writer.link(vrchatA, chilloutvrA)
    storage.writeError = new Error('disk unavailable')

    expect(() => stale.link(vrchatB, chilloutvrB)).toThrow('disk unavailable')

    storage.writeError = null
    expect(stale.list()).toEqual([
      { id: 'person_external', members: [vrchatA, chilloutvrA], displayName: null }
    ])
    stale.link(vrchatB, chilloutvrB)
    expect(new FixtureLinkGraphStore(storage).list().map((person) => person.id)).toEqual([
      'person_external',
      'person_failed'
    ])
  })
})
