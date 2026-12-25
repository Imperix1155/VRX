import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { LinkedPersonMember } from '@shared/types'
import type {
  LinkChange,
  LinkedProfile,
  LinkProfileFile,
  LinkProfileSnapshot
} from '@shared/linkedProfiles'
import { isPlatformId } from './accountSession'
import { JsonFile, type JsonFileLog, type JsonFileStorage } from './jsonFile'

const MAX_PEOPLE = 5_000

const platformSchema = z.enum(['vrchat', 'chilloutvr'])
const idSchema = z.string().refine(isPlatformId)
const memberSchema = z.strictObject({
  platform: platformSchema,
  platformAccountId: idSchema,
  friendId: idSchema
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
  id: idSchema,
  members: membersSchema,
  customName: z.string().trim().min(1).max(256).nullable(),
  defaultName: z.string().max(256),
  preferredPlatform: platformSchema,
  pictureMode: z.enum(['preferred', 'merged']),
  sharedNote: z.string().max(500),
  revision: revisionSchema
})
/** Every record sits under its own id, and an account belongs to one link. */
const peopleSchema = z.record(z.string(), profileSchema).refine((people) => {
  const entries = Object.entries(people)
  const members = entries.flatMap(([, { members }]) => members.map(memberKey))
  return (
    entries.length <= MAX_PEOPLE &&
    entries.every(([id, person]) => person.id === id) &&
    new Set(members).size === members.length
  )
})
const fileSchema: z.ZodType<LinkProfileFile> = z.strictObject({
  storeFormatVersion: z.literal(2),
  revision: revisionSchema,
  people: peopleSchema
})

/** The link changed since the user looked at it. */
export class StaleLinkError extends Error {}

function memberKey(member: LinkedPersonMember): string {
  return `${member.platform}\u0000${member.platformAccountId}\u0000${member.friendId}`
}

/** Linked people of this installation, in `link-graph.json`. A change names the revision it saw. */
export class LinkGraphStore {
  private readonly file: JsonFile<LinkProfileFile>

  constructor(
    storage: JsonFileStorage,
    log?: JsonFileLog,
    private readonly createPersonId: () => string = () => randomUUID()
  ) {
    const empty: LinkProfileFile = { storeFormatVersion: 2, revision: 1, people: {} }
    this.file = new JsonFile(storage, fileSchema, empty, log)
  }

  /** Every link, or none while the file can't be read. */
  list(): LinkedProfile[] {
    try {
      return this.snapshot().profiles
    } catch {
      return []
    }
  }

  /** Throws while the file can't be read. */
  snapshot(): LinkProfileSnapshot {
    const { revision, people } = this.file.read()
    return {
      storeRevision: revision,
      profiles: Object.values(people).sort((a, b) => a.id.localeCompare(b.id))
    }
  }

  /** Saves the names these people have now. Never alters who is linked, custom names or notes. */
  refreshDefaultNames(names: ReadonlyMap<string, string>): LinkProfileSnapshot {
    const people = { ...this.file.read().people }
    for (const [id, defaultName] of names) {
      const person = people[id]
      if (person) people[id] = { ...person, defaultName, revision: person.revision + 1 }
    }
    return this.commit(people)
  }

  apply(change: LinkChange): LinkProfileSnapshot {
    const people = { ...this.file.read().people }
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
        return this.snapshot()
      const reviewed = new Map(change.expectedPeople.map((person) => [person.id, person.revision]))
      if (
        change.expectedPeople.length !== affected.length ||
        affected.some((person) => reviewed.get(person.id) !== person.revision)
      )
        throw new StaleLinkError()
      for (const old of affected) delete people[old.id]
      const id = this.createPersonId()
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
      if (person?.revision !== change.expectedRevision) throw new StaleLinkError()
      if (change.kind === 'unlink') delete people[person.id]
      else people[person.id] = { ...person, ...change.patch, revision: person.revision + 1 }
    }
    return this.commit(people)
  }

  /** The file checks the whole document: a change that breaks a rule writes nothing. */
  private commit(people: LinkProfileFile['people']): LinkProfileSnapshot {
    const file = this.file.read()
    this.file.write({ ...file, revision: file.revision + 1, people })
    return this.snapshot()
  }
}
