import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { LinkedPersonMember, Platform } from '@shared/types'
import type {
  LinkChange,
  LinkedProfile,
  LinkProfileFile,
  LinkProfileSnapshot
} from '@shared/linkedProfiles'
import { isPlatformAccountId } from './accountSession'
import { LinkProfileStorage } from './linkProfileStorage'

export const LINK_GRAPH_MAX_PEOPLE = 5_000
const PROFILE_VERSION = 2

const ID_PATTERN = /^[A-Za-z0-9_-]+$/
const SERIALIZED_FORMAT_VERSION_PATTERN = /["']storeFormatVersion["']\s*:\s*(\d+)/
const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const platformSchema = z.enum(['vrchat', 'chilloutvr'] satisfies readonly Platform[])
const personIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(ID_PATTERN)
  .refine((id) => !DANGEROUS_OBJECT_KEYS.has(id))
const memberSchema = z.strictObject({
  platform: platformSchema,
  platformAccountId: z.string().refine(isPlatformAccountId),
  friendId: z.string().min(1).max(256).regex(ID_PATTERN)
})
const membersSchema = z
  .tuple([memberSchema, memberSchema])
  .refine(([a, b]) => a.platform !== b.platform, 'link graph: one member per platform required')
const revisionSchema = z
  .number()
  .int()
  .min(1)
  .max(Number.MAX_SAFE_INTEGER - 1)
const profileSchema = z.strictObject({
  id: personIdSchema,
  members: membersSchema,
  customName: z.string().trim().min(1).max(256).nullable(),
  defaultName: z.string().max(256),
  preferredPlatform: platformSchema,
  pictureMode: z.enum(['preferred', 'merged']),
  sharedNote: z.string().max(500),
  revision: revisionSchema
})
const legacyPersonSchema = z.strictObject({
  id: personIdSchema,
  members: membersSchema,
  displayName: z.string().max(256).nullable()
})

/** Every record sits under its own id, and an account belongs to one link. */
function peopleOf<P extends Pick<LinkedProfile, 'id' | 'members'>>(
  person: z.ZodType<P>
): z.ZodType<Record<string, P>> {
  return (
    z
      // Zod skips a `__proto__` key without a word; a file holding one is refused.
      .custom((people) => !Object.hasOwn(Object(people) as object, '__proto__'))
      .pipe(z.record(z.string(), person))
      .refine((people) => {
        const entries = Object.entries(people)
        const members = entries.flatMap(([, { members }]) => members.map(memberKey))
        return (
          entries.length <= LINK_GRAPH_MAX_PEOPLE &&
          entries.every(([id, person]) => person.id === id) &&
          new Set(members).size === members.length
        )
      })
  )
}

const profileFileSchema = z.strictObject({
  storeFormatVersion: z.literal(PROFILE_VERSION),
  revision: revisionSchema,
  people: peopleOf(profileSchema)
})
const legacyFileSchema = z.strictObject({
  storeFormatVersion: z.literal(1),
  people: peopleOf(legacyPersonSchema)
})

export interface LinkGraphStorage {
  read(): unknown
  write(value: LinkProfileFile): void
  backup?(): void
  /**
   * Move a damaged file aside (renamed, never deleted) so the next write
   * starts a fresh one. Throws when the file could not be moved.
   */
  setAside?(): void
}

function memberKey(member: LinkedPersonMember): string {
  return `${member.platform}\u0000${member.platformAccountId}\u0000${member.friendId}`
}

/** Only a plain system error code is logged; a message could carry a path. */
function errorCode(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  return typeof code === 'string' && /^E[A-Z0-9_]{1,31}$/.test(code) ? code : 'unknown'
}

/** The version a file claims, also when its JSON is cut short. */
function serializedFormatVersion(raw: string): number {
  return Number(SERIALIZED_FORMAT_VERSION_PATTERN.exec(raw)?.[1] ?? 0)
}

function toProfile(person: z.infer<typeof legacyPersonSchema>): LinkedProfile {
  return {
    id: person.id,
    members: person.members,
    customName: person.displayName?.trim() || null,
    defaultName: person.displayName ?? '',
    preferredPlatform: person.members[0].platform,
    pictureMode: 'preferred',
    sharedNote: '',
    revision: 1
  }
}

function parseProfiles(raw: unknown): { file: LinkProfileFile; legacy: boolean } {
  const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
  const version = z.looseObject({ storeFormatVersion: z.unknown().optional() }).safeParse(value)
    .data?.storeFormatVersion
  if (typeof version === 'number' && version > PROFILE_VERSION)
    throw new Error('link graph: refusing to overwrite data written by a newer version')
  const current = profileFileSchema.safeParse(value)
  if (current.success) return { file: current.data, legacy: false }
  const legacy = legacyFileSchema.safeParse(value)
  // No file yet reads as `{}`.
  if (!legacy.success && !z.strictObject({}).safeParse(value).success)
    throw new Error('link graph: storage could not be loaded')
  const people = Object.values(legacy.data?.people ?? {}).map(toProfile)
  return {
    file: {
      storeFormatVersion: PROFILE_VERSION,
      revision: 1,
      people: Object.fromEntries(people.map((person) => [person.id, person]))
    },
    legacy: legacy.success
  }
}

/** Installation-global profiles. All mutations require reviewed revisions. */
export class LinkGraphStore {
  constructor(
    private readonly storage: LinkGraphStorage = new LinkProfileStorage(),
    private readonly createPersonId: () => string = () => randomUUID()
  ) {}

  /** Every link, or none when the file cannot be read. */
  list(): LinkedProfile[] {
    try {
      return this.snapshot().profiles
    } catch {
      return []
    }
  }

  snapshot(): LinkProfileSnapshot {
    const { file, legacy } = parseProfiles(this.storage.read())
    if (legacy) {
      try {
        this.commit(file, true)
      } catch {
        /* Keep valid v1 readable. */
      }
    }
    return profileSnapshot(file)
  }

  /** Main-owned name observations never alter membership, custom names or notes. */
  refreshDefaultNames(
    updates: Array<{
      personId: string
      expectedRevision: number
      member: LinkedPersonMember
      defaultName: string
    }>
  ): LinkProfileSnapshot {
    const { file, legacy } = parseProfiles(this.storage.read())
    const people = { ...file.people }
    let changed = false
    for (const update of updates) {
      const person = Object.hasOwn(people, update.personId) ? people[update.personId] : undefined
      const preferred = person?.members.find(
        (member) => member.platform === person.preferredPlatform
      )
      if (
        !person ||
        !preferred ||
        person.revision !== update.expectedRevision ||
        memberKey(preferred) !== memberKey(update.member) ||
        person.defaultName === update.defaultName
      )
        continue
      people[person.id] = {
        ...person,
        defaultName: update.defaultName,
        revision: person.revision + 1
      }
      changed = true
    }
    if (!changed) return profileSnapshot(file)
    return this.commit({ ...file, revision: file.revision + 1, people }, legacy)
  }

  apply(change: LinkChange): LinkProfileSnapshot {
    const { file, legacy } = parseProfiles(this.storage.read())
    const people = { ...file.people }
    if (change.kind === 'replace') {
      const selected = new Set(change.members.map(memberKey))
      const affected = Object.values(people).filter((person) =>
        person.members.some((member) => selected.has(memberKey(member)))
      )
      // An identical pair is a non-destructive no-op, even for an old confirmation.
      if (
        affected.length === 1 &&
        affected[0]!.members.every((member) => selected.has(memberKey(member)))
      )
        return profileSnapshot(file)
      const reviewed = new Map(change.expectedPeople.map((person) => [person.id, person.revision]))
      if (
        change.expectedPeople.length !== affected.length ||
        affected.some((person) => reviewed.get(person.id) !== person.revision)
      )
        throw new Error('link graph: stale confirmation')
      const id = personIdSchema.parse(this.createPersonId())
      if (Object.hasOwn(people, id)) throw new Error('link graph: generated a duplicate person id')
      for (const old of affected) delete people[old.id]
      if (Object.keys(people).length >= LINK_GRAPH_MAX_PEOPLE)
        throw new Error('link graph: maximum linked people reached')
      people[id] = {
        id,
        members: change.members,
        customName: null,
        defaultName: change.defaultName,
        preferredPlatform: change.preferredPlatform,
        pictureMode: 'preferred',
        sharedNote: '',
        revision: 1
      }
    } else {
      const person = Object.hasOwn(people, change.personId) ? people[change.personId] : undefined
      if (!person || person.revision !== change.expectedRevision)
        throw new Error('link graph: stale confirmation')
      if (change.kind === 'unlink') delete people[person.id]
      else people[person.id] = { ...person, ...change.patch, revision: person.revision + 1 }
    }
    return this.commit({ ...file, revision: file.revision + 1, people }, legacy)
  }

  /** Checks the exact outgoing document: a change that breaks a rule writes nothing. */
  private commit(next: LinkProfileFile, migrating: boolean): LinkProfileSnapshot {
    const file = profileFileSchema.parse(next)
    if (migrating) this.storage.backup?.()
    this.storage.write(file)
    return profileSnapshot(file)
  }

  /**
   * Run once at launch. A file this build can't read (damaged JSON or the
   * wrong shape) is moved aside as `link-graph.corrupt-<time>.json` and links
   * start empty, like social.json; otherwise every read and change would fail
   * for good with a Retry that can never work. A file from a newer build, or
   * one that could not be read at all (I/O, permissions), stays untouched.
   */
  recoverDamagedFile(log: (message: string, detail?: string) => void = () => undefined): void {
    let raw: unknown
    try {
      raw = this.storage.read()
    } catch (error) {
      log('link graph: could not read the file; keeping it', errorCode(error))
      return
    }
    try {
      parseProfiles(raw)
      return
    } catch (error) {
      const newer =
        (error instanceof Error && error.message.includes('written by a newer version')) ||
        (typeof raw === 'string' && serializedFormatVersion(raw) > PROFILE_VERSION)
      if (newer) return
    }
    try {
      if (!this.storage.setAside) throw new Error('no set-aside in this storage')
      this.storage.setAside()
      log('link graph: damaged file kept as link-graph.corrupt-*.json; starting fresh')
    } catch (error) {
      log('link graph: could not move the damaged file aside', errorCode(error))
    }
  }
}

function profileSnapshot(file: LinkProfileFile): LinkProfileSnapshot {
  return {
    storeRevision: file.revision,
    profiles: Object.values(file.people).sort((a, b) => a.id.localeCompare(b.id))
  }
}
