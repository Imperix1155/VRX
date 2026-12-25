import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { FRIEND_ALERT_KINDS } from '@shared/alertPicks'
import type { AccountRef, AccountSaveResult } from '@shared/types'
import { FAVORITE_WORLD_NAME_MAX, FAVORITE_WORLDS_MAX } from '@shared/favorites'
import { accountKey, isPlatformId, type AccountSession } from './accountSession'
import { JsonFile, type JsonFileLog, type JsonFileStorage } from './jsonFile'

/** Most friends one account can have in any one of these lists. */
export const SOCIAL_LIST_MAX = 5_000

const FULL = 'full'
const idSchema = z.string().refine(isPlatformId)

/** Friend or world id → value, up to a cap. */
function capped<T extends z.ZodType>(
  value: T,
  maximum = SOCIAL_LIST_MAX
): z.ZodType<Record<string, z.output<T>>> {
  return z.record(idSchema, value).refine((entries) => Object.keys(entries).length <= maximum, FULL)
}

const namespaceSchemas = {
  favorites: capped(z.literal(true)),
  favoriteWorlds: capped(
    z.strictObject({
      name: z.string().max(FAVORITE_WORLD_NAME_MAX),
      thumbnailUrl: z.string().max(2_048).nullable(),
      addedAt: z.number().int().nonnegative()
    }),
    FAVORITE_WORLDS_MAX
  ),
  notes: capped(z.string().max(10_000)),
  /** Per friend: the last note text VRX's copy and the account copy agreed on. */
  noteSync: capped(z.string().max(10_000)),
  socialPrefs: z.strictObject({
    followedFriendIds: z.array(idSchema).max(SOCIAL_LIST_MAX, FULL).optional()
  }),
  /** Alerts turned off for a friend. One who is not named has every kind on. */
  perFriendOptOuts: capped(z.array(z.enum(FRIEND_ALERT_KINDS)).max(FRIEND_ALERT_KINDS.length)),
  /** Friends whose alerts still go out during Do not disturb. */
  doNotDisturbBypass: capped(z.literal(true))
}

type Schemas = typeof namespaceSchemas
export type SocialNamespace = keyof Schemas
export type SocialData<N extends SocialNamespace> = z.output<Schemas[N]>

/** Namespaces are checked one by one as they are read, so a bad one does not hide the rest. */
const fileSchema = z.object({
  storeFormatVersion: z.literal(1),
  accounts: z.record(z.string(), z.record(z.string(), z.unknown()).catch({}))
})
const savedSchema = z.object({ schemaVersion: z.literal(1), data: z.unknown() })

/**
 * What VRX keeps for each account in `social.json`: notes, stars and alert
 * picks. Nothing here is sent to a platform.
 */
export class SocialStore {
  private readonly file: JsonFile<z.infer<typeof fileSchema>>
  /** Checked lists by account and namespace: alerts ask on every friend change. */
  private readonly checked = new Map<string, unknown>()

  constructor(
    private readonly accountSession: AccountSession,
    storage: JsonFileStorage,
    log?: JsonFileLog
  ) {
    this.file = new JsonFile(storage, fileSchema, { storeFormatVersion: 1, accounts: {} }, log)
  }

  /** What is saved for the account, or null while it is not signed in. Throws
   *  while the file can't be read. */
  read<N extends SocialNamespace>(
    account: AccountRef,
    namespace: N
  ): Readonly<SocialData<N>> | null {
    if (!this.accountSession.has(account)) return null
    const id = accountKey(account.platform, account.accountId)
    const key = `${id}:${namespace}`
    if (!this.checked.has(key)) {
      const saved = savedSchema.safeParse(this.file.read().accounts[id]?.[namespace])
      const parsed = namespaceSchemas[namespace].safeParse(saved.data?.data)
      this.checked.set(key, parsed.success ? parsed.data : {})
    }
    return this.checked.get(key) as SocialData<N>
  }

  /** Changes one list of the account. `change` gets what is saved now and
   *  answers what to save instead. */
  update<N extends SocialNamespace>(
    account: AccountRef,
    namespace: N,
    change: (saved: Readonly<SocialData<N>>) => SocialData<N>
  ): AccountSaveResult {
    try {
      const before = this.read(account, namespace)
      if (before === null) return { ok: false, reason: 'stale' }
      const next = namespaceSchemas[namespace].safeParse(change(before))
      if (!next.success) {
        const full = next.error.issues.some((issue) => issue.message === FULL)
        return { ok: false, reason: full ? 'full' : 'invalid' }
      }
      if (isDeepStrictEqual(next.data, before)) return { ok: true }
      const file = this.file.read()
      // VRX 1.5 reads a list only when it names its account too.
      const { platform, accountId } = account
      const saved = {
        schemaVersion: 1,
        platform,
        platformAccountId: accountId,
        data: next.data
      }
      const id = accountKey(platform, accountId)
      this.file.write({
        ...file,
        accounts: { ...file.accounts, [id]: { ...file.accounts[id], [namespace]: saved } }
      })
      this.checked.set(`${id}:${namespace}`, next.data)
      return { ok: true }
    } catch {
      return { ok: false, reason: 'invalid' }
    }
  }
}

/** A list of ids with these put in or taken out. */
export function withIds(
  saved: Readonly<Record<string, true>>,
  ids: readonly string[],
  on: boolean
): Record<string, true> {
  const next = { ...saved }
  for (const id of ids) {
    if (on) next[id] = true
    else delete next[id]
  }
  return next
}
