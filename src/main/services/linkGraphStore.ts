import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PLATFORMS, type Platform } from '@shared/types'
import type { LinkChange, LinkedProfile, LinkResult } from '@shared/linkedProfiles'
import { isPlatformId, type AccountSession } from './accountSession'
import { JsonFile, type JsonFileLog, type JsonFileStorage } from './jsonFile'

const MAX_PEOPLE = 5_000
const MAX_NAME_LENGTH = 256
const MAX_NOTE_LENGTH = 500

const platform = z.enum(PLATFORMS)
const id = z.string().refine(isPlatformId)
/** VRX 1.5 counts changes with it and can't read the file without it. */
const revision = z.number().int().min(1)
/** A friend, and which of the user's own accounts has them. */
const memberSchema = z.strictObject({ platform, platformAccountId: id, friendId: id })
const personSchema = z.strictObject({
  id,
  members: z.tuple([memberSchema, memberSchema]).refine(([a, b]) => a.platform !== b.platform),
  customName: z.string().trim().min(1).max(MAX_NAME_LENGTH).nullable(),
  defaultName: z.string().max(MAX_NAME_LENGTH),
  preferredPlatform: platform,
  pictureMode: z.enum(['preferred', 'merged']),
  sharedNote: z
    .string()
    .transform((note) => note.trimEnd())
    .pipe(z.string().max(MAX_NOTE_LENGTH)),
  revision
})
type Member = z.infer<typeof memberSchema>
type Person = z.infer<typeof personSchema>

/** Everyone sits under their own id, and a friend is part of one link. */
const peopleSchema = z.record(z.string(), personSchema).refine((people) => {
  const entries = Object.entries(people)
  const members = entries.flatMap(([, { members }]) =>
    members.map((member) => [member.platform, member.platformAccountId, member.friendId].join())
  )
  return (
    entries.length <= MAX_PEOPLE &&
    entries.every(([key, person]) => person.id === key) &&
    new Set(members).size === members.length
  )
})
const fileSchema = z.strictObject({
  storeFormatVersion: z.literal(2),
  revision,
  people: peopleSchema
})

/** What the window may change about a person, by the file's own rules. */
export const linkPatchSchema = personSchema
  .pick({ customName: true, preferredPlatform: true, pictureMode: true, sharedNote: true })
  .partial()

/**
 * The people the user linked, in `link-graph.json`. The file belongs to this
 * installation and says which of the user's accounts has each friend. What goes
 * in and comes out here is about the accounts signed in now.
 */
export class LinkGraphStore {
  private readonly file: JsonFile<z.infer<typeof fileSchema>>

  constructor(
    private readonly accounts: AccountSession,
    /** A friend's name, or null while VRX does not know them. */
    private readonly nameOf: (platform: Platform, friendId: string) => string | null,
    storage: JsonFileStorage,
    log?: JsonFileLog,
    private readonly newId: () => string = () => randomUUID()
  ) {
    const empty = { storeFormatVersion: 2 as const, revision: 1, people: {} }
    this.file = new JsonFile(storage, fileSchema, empty, log)
  }

  /** Everyone with a friend of a signed-in account. Throws while the file can't be read. */
  list(): LinkedProfile[] {
    return Object.values(this.file.read().people).flatMap((person) => {
      const { id, customName, defaultName, preferredPlatform, pictureMode, sharedNote } = person
      const friendIds = this.friendIdsOf(person)
      return friendIds.vrchat === null && friendIds.chilloutvr === null
        ? []
        : { id, friendIds, customName, defaultName, preferredPlatform, pictureMode, sharedNote }
    })
  }

  /** Makes one change, or leaves everything as it was. */
  apply(change: LinkChange): LinkResult {
    try {
      const people = { ...this.file.read().people }
      if (change.kind === 'link') {
        const { friendIds, preferredPlatform } = change
        const vrchat = this.memberOf('vrchat', friendIds.vrchat)
        const chilloutvr = this.memberOf('chilloutvr', friendIds.chilloutvr)
        if (!vrchat || !chilloutvr) return { ok: false, reason: 'unavailable' }
        for (const person of this.list()) {
          const theirs = PLATFORMS.filter((on) => person.friendIds[on] === friendIds[on])
          // The same two again: their note and name stay.
          if (theirs.length === PLATFORMS.length) return { ok: true, people: this.list() }
          if (theirs.length > 0) delete people[person.id]
        }
        const id = this.newId()
        people[id] = this.named({
          id,
          members: [vrchat, chilloutvr],
          customName: null,
          defaultName: '',
          preferredPlatform,
          pictureMode: 'preferred',
          sharedNote: '',
          revision: 1
        })
      } else {
        const person = this.list().some(({ id }) => id === change.personId)
          ? people[change.personId]
          : undefined
        if (!person) return { ok: false, reason: 'failed' }
        if (change.kind === 'unlink') delete people[person.id]
        else people[person.id] = this.named({ ...person, ...change.patch })
      }
      this.save(people)
      return { ok: true, people: this.list() }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }

  /** Saves the names the preferred accounts have now. Says whether any is new;
   *  one that can't be saved waits for the next friends list. */
  refreshNames(): boolean {
    try {
      const { people } = this.file.read()
      const renamed = Object.values(people)
        .map((person) => this.named(person))
        .filter((person) => person !== people[person.id])
      if (renamed.length === 0) return false
      this.save({ ...people, ...Object.fromEntries(renamed.map((person) => [person.id, person])) })
      return true
    } catch {
      return false
    }
  }

  private memberOf(platform: Platform, friendId: string): Member | null {
    const platformAccountId = this.accounts.accountId(platform)
    return platformAccountId === null ? null : { platform, platformAccountId, friendId }
  }

  private friendIdsOf({ members }: Person): LinkedProfile['friendIds'] {
    const friendIds: LinkedProfile['friendIds'] = { vrchat: null, chilloutvr: null }
    for (const { platform, platformAccountId: accountId, friendId } of members) {
      if (this.accounts.has({ platform, accountId })) friendIds[platform] = friendId
    }
    return friendIds
  }

  /** The person with the name their preferred account has now, while VRX knows it. */
  private named(person: Person): Person {
    const { preferredPlatform } = person
    const friendId = this.friendIdsOf(person)[preferredPlatform]
    const name = friendId && this.nameOf(preferredPlatform, friendId)?.slice(0, MAX_NAME_LENGTH)
    return !name || name === person.defaultName ? person : { ...person, defaultName: name }
  }

  /** The file checks everyone: a change that breaks a rule writes nothing. */
  private save(people: Record<string, Person>): void {
    this.file.write({ ...this.file.read(), people })
  }
}
