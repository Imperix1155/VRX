import { describe, expect, it, vi } from 'vitest'
import type { LoginResult } from '@shared/types'
import {
  signedInVrc,
  VRC_COOKIE,
  VRC_ME,
  vrcKit,
  vrcMe,
  type VrcKit
} from './__testutils__/accountKit'
import { OFFLINE, type Reply } from './__testutils__/fakeWeb'

const typed = { username: 'neo', password: 'redpill' }
const ASK = 'GET /auth/user'
const TOTP = 'POST /auth/twofactorauth/totp/verify'
const EMAIL = 'POST /auth/twofactorauth/emailotp/verify'
const newCookie = { setCookies: ['auth=two; Path=/; HttpOnly; Expires=Wed, 21 Oct 2037 07:28:00'] }
const accepted = { setCookies: ['twoFactorAuth=code-1; Path=/; HttpOnly'] }
const failure = (error: string): LoginResult => ({ ok: false, needs2fa: false, error })

/** Signed out, with the password accepted and the code still to come. */
async function waitingForCode(kinds: unknown[] = ['totp', 'otp']): Promise<VrcKit> {
  const kit = vrcKit()
  kit.web.once(ASK, { requiresTwoFactorAuth: kinds }, newCookie)
  expect(await kit.adapter.login(typed)).toMatchObject({ needs2fa: true })
  kit.web.sent.length = 0
  return kit
}

describe('VRChat sign-in with a password', () => {
  it('sends both the way VRChat reads them, and keeps only the cookie', async () => {
    const kit = vrcKit()
    kit.web.on(ASK, vrcMe(), newCookie)
    await kit.adapter.login({ username: 'né o:1', password: 'p:ß' })
    const { Authorization, Cookie } = kit.web.sent[0]!.headers
    const pair = Buffer.from(Authorization!.replace('Basic ', ''), 'base64').toString()
    expect(pair).toBe('n%C3%A9%20o%3A1:p%3A%C3%9F')
    expect(Cookie).toBeUndefined()
    expect(kit.store.saved).toEqual(['auth=two'])
  })

  it.each<[string, object, Reply]>([
    ['no cookie', vrcMe(), {}],
    ['another cookie', vrcMe(), { setCookies: ['cf=1'] }],
    ['a cookie that cannot go into a header', vrcMe(), { setCookies: ['auth=caf\u00e9'] }],
    ['no name', vrcMe({ displayName: ' ' }), newCookie],
    ['an id VRX cannot save under', vrcMe({ id: 'bad:id' }), newCookie]
  ])('needs a whole answer, not one with %s', async (_, me, reply) => {
    const kit = await signedInVrc()
    kit.web.on(ASK, me, reply)
    expect(await kit.adapter.login(typed)).toEqual(failure('unexpected_response'))
    expect(kit.store.held()).toBe(VRC_COOKIE)
    expect(kit.accounts).toEqual([VRC_ME])
  })

  it('tells the alerts the status the user has', async () => {
    const kit = vrcKit()
    kit.web.on(ASK, vrcMe({ status: 'busy' }), newCookie)
    await kit.adapter.login(typed)
    expect(kit.ownStatus.mock.calls).toEqual([['dnd', undefined]])
  })
})

describe('VRChat’s second factor', () => {
  it('is not needed when VRChat names none', async () => {
    const kit = vrcKit()
    kit.web.on(ASK, vrcMe({ requiresTwoFactorAuth: [] }), newCookie)
    expect(await kit.adapter.login(typed)).toEqual({ ok: true })
  })

  it.each<[unknown[], string, string]>([
    [['totp', 'otp'], 'totp', TOTP],
    [['emailOtp'], 'email', EMAIL]
  ])('%j: asks for the %s code and sends it to its own address', async (kinds, method, verify) => {
    const kit = vrcKit()
    kit.listen()
    kit.web.once(ASK, { requiresTwoFactorAuth: kinds }, newCookie)
    expect(await kit.adapter.login(typed)).toEqual({ ok: false, needs2fa: true, method })
    expect(await kit.adapter.getAuthStatus()).toEqual({
      platform: 'vrchat',
      state: 'needs-2fa',
      twoFactorMethod: method,
      accountId: null,
      displayName: null
    })
    // Half a sign-in is good for nothing else.
    expect(kit.adapter.captureLease()).toBeNull()
    expect(kit.store.saved).toEqual([])
    expect(kit.sockets).toEqual([])

    kit.web.sent.length = 0
    kit.web.on(verify, { verified: true }, accepted)
    expect(await kit.adapter.verify2fa('123456')).toEqual({ ok: true })
    expect(kit.web.sent.slice(0, 2)).toMatchObject([
      { what: verify, body: { code: '123456' }, headers: { Cookie: 'auth=two' } },
      { what: ASK, headers: { Cookie: 'auth=two; twoFactorAuth=code-1' } }
    ])
    expect(kit.store.saved).toEqual(['auth=two; twoFactorAuth=code-1'])
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ accountId: VRC_ME })
    await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
  })

  it('takes over a new cookie that comes with the accepted code', async () => {
    const kit = await waitingForCode()
    const both = { setCookies: ['auth=three; Path=/', 'twoFactorAuth=code-1; Path=/'] }
    kit.web.on(TOTP, { verified: true }, both)
    expect(await kit.adapter.verify2fa('123456')).toEqual({ ok: true })
    expect(kit.store.held()).toBe('auth=three; twoFactorAuth=code-1')
  })

  it.each<[string, unknown, Reply, string]>([
    ['a wrong code', null, 400, 'invalid_2fa_code'],
    ['a refused code', null, 401, 'invalid_2fa_code'],
    ['a code that did not count', { verified: false }, 200, 'invalid_2fa_code'],
    ['a request to slow down', null, 429, 'rate_limited'],
    ['a server error', null, 502, 'http_502'],
    ['no answer', null, OFFLINE, 'network_error']
  ])('still waits for the code after %s', async (_, data, reply, error) => {
    const kit = await waitingForCode()
    kit.web.once(TOTP, data, reply)
    expect(await kit.adapter.verify2fa('000000')).toEqual(failure(error))
    expect(kit.web.asked).toEqual([TOTP])
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'needs-2fa' })
  })

  it('sends an accepted code once: when only the name is missing, it asks for that again', async () => {
    const kit = await waitingForCode()
    kit.web.on(TOTP, { verified: true }, accepted)
    kit.web.once(ASK, null, 503)
    expect(await kit.adapter.verify2fa('123456')).toEqual(failure('http_503'))
    expect(await kit.adapter.verify2fa('123456')).toEqual({ ok: true })
    expect(kit.web.asked).toEqual([TOTP, ASK, ASK])
  })

  it('does not take a cookie that cannot go into a header', async () => {
    const kit = await waitingForCode()
    kit.web.on(TOTP, { verified: true }, { setCookies: ['twoFactorAuth=caf\u00e9'] })
    expect(await kit.adapter.verify2fa('123456')).toEqual(failure('unexpected_response'))
    expect(kit.store.saved).toEqual([])
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'needs-2fa' })
  })

  it('is over when the finished sign-in cannot be saved', async () => {
    const kit = await waitingForCode()
    kit.web.on(TOTP, { verified: true }, accepted)
    kit.store.failNextSave()
    expect(await kit.adapter.verify2fa('123456')).toEqual({
      ...failure('credential_persistence_failed'),
      sessionCleared: true
    })
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'unauthenticated' })
  })

  it('gives way to a sign-in that starts while the code is checked', async () => {
    const kit = await waitingForCode()
    const answer = kit.web.hold(TOTP)
    const verifying = kit.adapter.verify2fa('123456')
    await vi.waitFor(() => expect(kit.web.asked).toEqual([TOTP]))
    kit.web.on(ASK, vrcMe(), { setCookies: ['auth=other'] })
    expect(await kit.adapter.login(typed)).toEqual({ ok: true })
    answer({ verified: true }, { ...accepted, isLate: true })
    expect(await verifying).toMatchObject({ ok: false })
    expect(kit.store.held()).toBe('auth=other')
  })

  it('ends whoever was signed in: a restart must not bring them back', async () => {
    const kit = await signedInVrc()
    const lease = kit.adapter.captureLease()!
    kit.web.once(ASK, { requiresTwoFactorAuth: ['totp'] }, newCookie)
    await kit.adapter.login(typed)
    expect(lease.aborted).toBe(true)
    expect(kit.accounts.at(-1)).toBeNull()
    expect(kit.store.held()).toBeUndefined()
  })

  it('is not asked for when the old sign-in cannot be deleted', async () => {
    const kit = await signedInVrc()
    kit.store.delete = () => {
      throw new Error('disk busy')
    }
    kit.web.once(ASK, { requiresTwoFactorAuth: ['totp'] }, newCookie)
    expect(await kit.adapter.login(typed)).toEqual(failure('credential_persistence_failed'))
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ accountId: VRC_ME })
  })

  it('has nothing to check while nobody is signing in', async () => {
    const kit = vrcKit()
    expect(await kit.adapter.verify2fa('123456')).toMatchObject({ ok: false })
    expect(kit.web.asked).toEqual([])
  })
})

describe('a second factor that ran out', () => {
  const half = { requiresTwoFactorAuth: ['totp', 'otp'] }

  it('asks for a code at launch and keeps the saved sign-in', async () => {
    const kit = vrcKit({ saved: 'auth=one; twoFactorAuth=old' })
    kit.web.once(ASK, half)
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'needs-2fa' })
    expect(kit.store.held()).toBe('auth=one; twoFactorAuth=old')

    kit.web.on(TOTP, { verified: true }, accepted)
    expect(await kit.adapter.verify2fa('123456')).toEqual({ ok: true })
    // Beside the new one, the old cookie would be the one that counts.
    expect(kit.store.held()).toBe('auth=one; twoFactorAuth=code-1')
  })

  it('while VRX runs ends the account until the code is there', async () => {
    const kit = await signedInVrc()
    kit.web.on('GET /visits', null, 401)
    const lease = kit.adapter.captureLease()!
    await expect(kit.adapter.getPlayersOnline(lease)).rejects.toThrow('HTTP 401')
    expect(kit.accounts).toEqual([VRC_ME])
    kit.web.once(ASK, half)
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'needs-2fa' })
    expect(kit.accounts).toEqual([VRC_ME, null])
  })

  it('that the friends list shows is a refusal like any other', async () => {
    const kit = await signedInVrc()
    const events = kit.listen()
    kit.web.once(ASK, half)
    await expect(kit.adapter.getFriends()).rejects.toMatchObject({ status: 401 })
    expect(events).toContainEqual({ type: 'auth-invalidated', platform: 'vrchat' })
    expect(kit.adapter.captureLease()).toBeNull()
  })

  it('in a cookie from VRCX leads to the code as well', async () => {
    const kit = vrcKit()
    kit.web.once(ASK, half)
    const cookie = 'auth=vrcx; twoFactorAuth=old'
    expect(await kit.adapter.importSession(cookie)).toMatchObject({ needs2fa: true })
    kit.web.on(TOTP, { verified: true }, accepted)
    expect(await kit.adapter.verify2fa('123456')).toEqual({ ok: true })
    expect(kit.store.held()).toBe('auth=vrcx; twoFactorAuth=code-1')
  })
})

describe('VRChat’s live token', () => {
  const TOKEN = 'GET /auth'
  const address = (token: string): string => `wss://pipeline.vrchat.cloud/?authToken=${token}`

  it('is asked for before each connection', async () => {
    const kit = await signedInVrc()
    kit.listen()
    await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
    expect(kit.sockets[0]!.url).toBe(address('live-token'))
    expect(kit.web.sent).toMatchObject([{ what: TOKEN, headers: { Cookie: VRC_COOKIE } }])
  })

  it.each<[string, unknown, Reply]>([
    ['a server error', null, 502],
    ['no answer', null, OFFLINE],
    ['an answer without one', {}, 200]
  ])('is the cookie’s own value after %s', async (_, data, reply) => {
    const kit = await signedInVrc()
    kit.web.on(TOKEN, data, reply)
    kit.listen()
    await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
    expect(kit.sockets[0]!.url).toBe(address('one'))
    expect(kit.adapter.captureLease()!.aborted).toBe(false)
  })

  it('refused ends the session, and once the cookie proved good the cookie goes instead', async () => {
    const kit = await signedInVrc()
    kit.web.on(TOKEN, null, 401)
    const events = kit.listen()
    const died = { type: 'auth-invalidated', platform: 'vrchat' }
    await vi.waitFor(() => expect(events).toContainEqual(died))
    expect(kit.adapter.captureLease()).toBeNull()
    expect(kit.sockets).toEqual([])
    expect(kit.store.held()).toBe(VRC_COOKIE)

    events.length = 0
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'authenticated' })
    await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
    expect(kit.sockets[0]!.url).toBe(address('one'))
    expect(events).not.toContainEqual(died)
  })
})

describe('what the picture cache asks with', () => {
  it('is the cookie, as long as the session lasts', async () => {
    const kit = await signedInVrc()
    const session = kit.adapter.pictureSession()!
    expect(session).toEqual({ signal: kit.adapter.captureLease(), cookie: VRC_COOKIE })
    kit.adapter.clearSession()
    expect(session.signal.aborted).toBe(true)
    expect(kit.adapter.pictureSession()).toBeNull()
  })

  it('is nothing before VRChat accepted the cookie', () => {
    expect(vrcKit({ saved: VRC_COOKIE }).adapter.pictureSession()).toBeNull()
  })
})
