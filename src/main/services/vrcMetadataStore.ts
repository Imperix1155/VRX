import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFile } from 'atomically'
import { z } from 'zod'
import { METADATA_CACHE_MAX, type MetadataSnapshotEntry } from './adapters/MetadataResolver'
import type { GroupMeta } from './adapters/vrchat/GroupResolver'
import type { WorldMeta } from './adapters/vrchat/WorldResolver'
import { errorCode } from './errorCode'

/**
 * Launch-to-launch copy of VRChat world and group names (the resolver
 * caches) for one signed-in account.
 *
 * Every VRChat lookup waits in the one-request-per-second line, so after a
 * launch friends' world and group names used to fill in one by one. A name past
 * its time is kept too: it shows while it is looked up again.
 *
 * Contract:
 *  - One JSON file per account under the injected directory (an app.getPath()
 *    child), named by the SHA-256 of the account id; the file repeats that hash
 *    and is ignored if it differs. Account data never crosses accounts.
 *  - Reads are validated record by record; invalid records are dropped, an
 *    invalid file is ignored. A write replaces the whole file at once.
 *  - `clearAll()` deletes every account's file (explicit VRChat sign-out).
 *  - Failures degrade to "nothing stored". The log callback never receives
 *    account ids, names, or paths.
 */

export const VRC_METADATA_DIRECTORY = 'vrchat-metadata'

/** An account's file, also one VRX was still writing when it closed. */
const FILE_NAME_RE = /^[0-9a-f]{64}\./

const id = z.string().min(1).max(128)
const name = z.string().min(1).max(512)
const picture = z.string().max(2048).startsWith('https://').nullable()
const expiresAt = z.number().finite()

const worldSchema = z.object({ id, meta: z.object({ name, thumbnailUrl: picture }), expiresAt })
const groupSchema = z.object({ id, meta: z.object({ name, iconUrl: picture }), expiresAt })
const records = z.array(z.unknown()).max(METADATA_CACHE_MAX)
const fileSchema = z.object({
  version: z.literal(1),
  account: z.string(),
  worlds: records,
  groups: records
})

export interface VrcMetadataSnapshot {
  worlds: MetadataSnapshotEntry<WorldMeta>[]
  groups: MetadataSnapshotEntry<GroupMeta>[]
}

export interface VrcMetadataStoreOptions {
  directory: string
  log?: (message: string, meta?: Record<string, unknown>) => void
}

const valid = <T>(entries: unknown[], schema: z.ZodType<T>): T[] =>
  entries.flatMap((entry) => {
    const parsed = schema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })

export class VrcMetadataStore {
  private readonly directory: string
  private readonly log: (message: string, meta?: Record<string, unknown>) => void
  private signOuts = 0

  constructor(options: VrcMetadataStoreOptions) {
    this.directory = options.directory
    this.log = options.log ?? ((): void => {})
  }

  static accountKey(accountId: string): string {
    return createHash('sha256').update(`vrchat\u0000${accountId}`).digest('hex')
  }

  /** Synchronous so the first roster after sign-in is already enriched. */
  load(accountId: string): VrcMetadataSnapshot | null {
    const account = VrcMetadataStore.accountKey(accountId)
    let file: unknown
    try {
      file = JSON.parse(readFileSync(this.path(account), 'utf8'))
    } catch (error) {
      if (errorCode(error) !== 'ENOENT')
        this.log('vrchat metadata read failed', { code: errorCode(error) })
      return null
    }
    const parsed = fileSchema.safeParse(file)
    if (!parsed.success || parsed.data.account !== account) return null
    const { worlds, groups } = parsed.data
    return { worlds: valid(worlds, worldSchema), groups: valid(groups, groupSchema) }
  }

  async save(accountId: string, { worlds, groups }: VrcMetadataSnapshot): Promise<void> {
    const { signOuts } = this
    const account = VrcMetadataStore.accountKey(accountId)
    const path = this.path(account)
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const body = JSON.stringify({ version: 1, account, worlds, groups })
      await writeFile(path, body, { mode: 0o600 })
      // A sign-out in the meantime wins.
      if (signOuts !== this.signOuts) await rm(path, { force: true })
    } catch (error) {
      this.log('vrchat metadata write failed', { code: errorCode(error) })
    }
  }

  /** Explicit VRChat sign-out: every account's file goes, also one being saved. */
  clearAll(): void {
    this.signOuts += 1
    try {
      for (const file of readdirSync(this.directory)) {
        if (FILE_NAME_RE.test(file)) rmSync(join(this.directory, file), { force: true })
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT')
        this.log('vrchat metadata clear failed', { code: errorCode(error) })
    }
  }

  private path(account: string): string {
    return join(this.directory, `${account}.json`)
  }
}
