import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ReadVrcx } from './vrcxDatabase'

const MAX_COOKIE_STORAGE_BYTES = 256 * 1024
/** What a cookie value may hold (RFC 6265), so none can add to the header. */
const COOKIE_VALUE = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/
const VRCHAT_DOMAIN = /^\.?(api\.)?vrchat\.cloud$/i

const vrcxCookies = z.array(z.object({ Name: z.string(), Value: z.string(), Domain: z.string() }))

/** VRCX keeps its cookies as base64 JSON in the `cookies` table, row `default`. */
function readCookies(vrcx: DatabaseSync): z.infer<typeof vrcxCookies> {
  const row = vrcx
    .prepare("SELECT value FROM cookies WHERE key = 'default' AND octet_length(value) <= ?")
    .get(MAX_COOKIE_STORAGE_BYTES)
  const stored = z.string().parse(row?.value)
  return vrcxCookies.parse(JSON.parse(Buffer.from(stored, 'base64').toString('utf8')))
}

/** The VRChat session among them as one Cookie header. */
function sessionHeader(cookies: z.infer<typeof vrcxCookies>): string | null {
  const named = (name: string): typeof cookies =>
    cookies.filter((cookie) => cookie.Name === name && VRCHAT_DOMAIN.test(cookie.Domain))
  const auth = named('auth')
  const twoFactorAuth = named('twoFactorAuth')
  // With two of a kind VRX cannot know which one is meant.
  if (auth.length !== 1 || twoFactorAuth.length > 1) return null
  const session = [...auth, ...twoFactorAuth]
  if (!session.every((cookie) => COOKIE_VALUE.test(cookie.Value))) return null
  return session.map((cookie) => `${cookie.Name}=${cookie.Value}`).join('; ')
}

/**
 * Read VRCX's saved VRChat cookies and return them as one
 * `auth=…; twoFactorAuth=…` Cookie header, or null. It persists nothing:
 * VrcAdapter.importSession checks the cookie with VRChat and binds its owner
 * before anything is saved.
 */
export async function importVrcxSession(readVrcx: ReadVrcx): Promise<string | null> {
  const answer = await readVrcx((vrcx) => sessionHeader(readCookies(vrcx)))
  return answer.ok ? answer.value : null
}
