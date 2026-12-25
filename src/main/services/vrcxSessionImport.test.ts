import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { ReadVrcx } from './vrcxDatabase'
import { importVrcxSession } from './vrcxSessionImport'

const encode = (cookies: unknown): string => Buffer.from(JSON.stringify(cookies)).toString('base64')
const cookie = (Name: string, Value: string, Domain = '.vrchat.cloud'): object => ({
  Name,
  Value,
  Domain,
  Path: '/',
  Secure: true,
  HttpOnly: true
})

/** Import from a VRCX database whose saved cookies are `stored`. */
async function importFrom(stored: string | Uint8Array | null): Promise<string | null> {
  const vrcx = new DatabaseSync(':memory:')
  if (stored !== null) {
    vrcx.exec('CREATE TABLE cookies (`key` TEXT PRIMARY KEY, `value` TEXT)')
    vrcx.prepare('INSERT INTO cookies VALUES (?, ?)').run('default', stored)
    vrcx.prepare('INSERT INTO cookies VALUES (?, ?)').run('other', 'not this one')
  }
  const readVrcx: ReadVrcx = async (read) => {
    try {
      return { ok: true, value: await read(vrcx) }
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
  }
  return importVrcxSession(readVrcx)
}

describe('importVrcxSession', () => {
  it('returns the VRChat session VRCX saved', async () => {
    const stored = encode([
      cookie('auth', 'authcookie_primary'),
      cookie('twoFactorAuth', 'twofactor_secondary'),
      cookie('auth', 'another_site', 'example.com')
    ])
    await expect(importFrom(stored)).resolves.toBe(
      'auth=authcookie_primary; twoFactorAuth=twofactor_secondary'
    )
    await expect(importFrom(encode([cookie('auth', 'a', 'api.vrchat.cloud')]))).resolves.toBe(
      'auth=a'
    )
  })

  it('returns null when VRCX is open or not installed', async () => {
    await expect(
      importVrcxSession(() => Promise.resolve({ ok: false, reason: 'busy' }))
    ).resolves.toBeNull()
  })

  it.each([
    ['no cookies table', null],
    ['text that is not base64', '%%%'],
    ['no JSON', Buffer.from('{').toString('base64')],
    ['no list', encode(cookie('auth', 'authcookie_primary'))],
    ['an entry that is no cookie', encode([{}, cookie('auth', 'authcookie_primary')])],
    ['bytes in place of text', new Uint8Array([0xff, 0xfe])],
    ['no VRChat cookie', encode([cookie('auth', 'a', 'example.com')])],
    ['a second step without a sign-in', encode([cookie('twoFactorAuth', 'a')])],
    ['two sign-ins', encode([cookie('auth', 'a'), cookie('auth', 'b', 'api.vrchat.cloud')])],
    [
      'two second steps',
      encode([cookie('auth', 'a'), cookie('twoFactorAuth', 'b'), cookie('twoFactorAuth', 'c')])
    ],
    ['more than a sign-in ever needs', encode([cookie('auth', 'a'), cookie('b', 'x'.repeat(3e5))])]
  ])('returns null for %s', async (_what, stored) => {
    await expect(importFrom(stored)).resolves.toBeNull()
  })

  it.each([
    'authcookie\npoison',
    'authcookie\u0000poison',
    'authcookie\u007fpoison',
    'authcookie_é',
    'authcookie with-space',
    'authcookie,forged',
    'authcookie\\forged',
    'authcookie; twoFactorAuth=forged',
    ''
  ])('refuses the cookie value %j', async (value) => {
    await expect(importFrom(encode([cookie('auth', value)]))).resolves.toBeNull()
    await expect(
      importFrom(encode([cookie('auth', 'a'), cookie('twoFactorAuth', value)]))
    ).resolves.toBeNull()
  })
})
