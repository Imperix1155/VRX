import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthStatus, LoginResult, Platform } from '@shared/types'
import type { AccountNoteAdapter } from './AccountNoteAdapter'
import { ApiAdmissionController } from './ApiAdmissionController'
import type { CommunityAdapter } from './CommunityAdapter'
import {
  CVR_KEY,
  CVR_ME,
  cvrKit,
  cvrMe,
  VRC_COOKIE,
  VRC_ME,
  vrcKit,
  vrcMe,
  type Kit
} from './__testutils__/accountKit'
import { OFFLINE, type FakeWeb, type Reply, type ReplyFacts } from './__testutils__/fakeWeb'
import {
  AuthError,
  HttpStatusError,
  NetworkError,
  PlatformDataError,
  RateLimitError,
  RequestCancelledError,
  RequestsPausedError
} from './errors'
import type { IPlatformAdapter } from './IPlatformAdapter'

/** What both adapters have, with one read and one write to try requests with. */
type SomeAdapter = IPlatformAdapter &
  Pick<CommunityAdapter, 'getPlayersOnline'> &
  Pick<AccountNoteAdapter, 'writeAccountNote'> & { reconnectNow(): void }
type SomeKit = Kit<SomeAdapter, unknown>

interface Options {
  /** Whether an earlier run left the first account's key. */
  isSaved?: boolean
  admission?: ApiAdmissionController
}

interface Side {
  platform: Platform
  kit: (options?: Options) => SomeKit
  /** The request that asks whose a sign-in is. */
  ask: string
  first: { accountId: string; displayName: string; key: unknown }
  second: { accountId: string; displayName: string; key: unknown }
  /** What accepts whoever signs in, as the one or the other account. */
  firstReply: [data: object, reply?: ReplyFacts]
  secondReply: [data: object, reply?: ReplyFacts]
  import: (kit: SomeKit, key: unknown) => Promise<LoginResult>
  badKey: unknown
  read: string
  readData: unknown
  friendId: string
  write: string
  writeBody: unknown
}

const VRC_TWO = 'usr_00000000-0000-4000-8000-000000000002'
const CVR_TWO = 'a1b2c3d4-0000-4000-8000-000000000002'
const importInto = (kit: SomeKit, key: unknown): Promise<LoginResult> =>
  (kit.adapter as unknown as { importSession(key: unknown): Promise<LoginResult> }).importSession(
    key
  )

const vrchat: Side = {
  platform: 'vrchat',
  kit: ({ isSaved, admission } = {}) => {
    const kit = vrcKit({ saved: isSaved ? VRC_COOKIE : undefined, admission })
    kit.web.on('GET /auth/user', ...vrchat.firstReply)
    return kit
  },
  ask: 'GET /auth/user',
  first: { accountId: VRC_ME, displayName: 'Neo', key: VRC_COOKIE },
  second: { accountId: VRC_TWO, displayName: 'Morpheus', key: 'auth=two' },
  firstReply: [vrcMe(), { setCookies: [`${VRC_COOKIE}; Path=/; HttpOnly`] }],
  secondReply: [
    vrcMe({ id: VRC_TWO, displayName: 'Morpheus' }),
    { setCookies: ['auth=two; Path=/; HttpOnly'] }
  ],
  import: importInto,
  badKey: 'auth=one\r\nX-Evil: 1',
  read: 'GET /visits',
  readData: 5,
  friendId: VRC_TWO,
  write: 'POST /userNotes',
  writeBody: { targetUserId: VRC_TWO, note: 'hello' }
}

const chilloutvr: Side = {
  platform: 'chilloutvr',
  kit: ({ isSaved, admission } = {}) => cvrKit({ saved: isSaved ? CVR_KEY : undefined, admission }),
  ask: 'POST /users/auth',
  first: { accountId: CVR_ME, displayName: 'trinity', key: CVR_KEY },
  second: {
    accountId: CVR_TWO,
    displayName: 'morpheus',
    key: { username: 'morpheus', accessKey: 'key-2' }
  },
  firstReply: [cvrMe()],
  secondReply: [cvrMe({ username: 'morpheus', accessKey: 'key-2', userId: CVR_TWO })],
  import: importInto,
  badKey: { username: 'trinity', accessKey: 'key\r\nX-Evil: 1' },
  read: 'GET https://api.chilloutvr.net/1/public/userstats',
  readData: { usersOnline: { overall: 5 } },
  friendId: CVR_TWO,
  write: `POST /users/${CVR_TWO}/note`,
  writeBody: { note: 'hello' }
}

const typed = { username: 'neo@example.com', password: 'red pill' }

afterEach(() => {
  vi.useRealTimers()
})

describe.each([vrchat, chilloutvr])('$platform', (side) => {
  const { platform, ask, first, second } = side
  const signedIn = ({ accountId, displayName }: Side['first']): AuthStatus => ({
    platform,
    state: 'authenticated',
    accountId,
    displayName
  })
  const nobody: AuthStatus = {
    platform,
    state: 'unauthenticated',
    accountId: null,
    displayName: null
  }
  const asSecond = (web: FakeWeb): void => web.on(ask, ...side.secondReply)
  const read = ({ adapter }: SomeKit): Promise<number> =>
    adapter.getPlayersOnline(adapter.captureLease() ?? AbortSignal.abort())

  /** With the first account signed in, and what that took forgotten. */
  async function ready(options: Options = {}): Promise<SomeKit> {
    const kit = side.kit({ isSaved: true, ...options })
    expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
    kit.web.on(side.read, side.readData)
    kit.web.sent.length = 0
    return kit
  }

  describe('signing in', () => {
    it('saves the key the platform gave out, never what was typed', async () => {
      const kit = side.kit()
      expect(await kit.adapter.getAuthStatus()).toEqual(nobody)
      expect(kit.web.asked).toEqual([])

      expect(await kit.adapter.login(typed)).toEqual({ ok: true })
      expect(kit.store.saved).toEqual([first.key])
      expect(kit.accounts.at(-1)).toBe(first.accountId)
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
      // The platform has just said whose it is.
      expect(kit.web.asked).toEqual([ask])
    })

    it('says that name and password do not match, and keeps who is signed in', async () => {
      const kit = await ready()
      kit.web.on(ask, null, 401)
      const refused = { ok: false, needs2fa: false, error: 'invalid_credentials' }
      expect(await kit.adapter.login(typed)).toEqual(refused)
      // Again and again: a wrong password never pauses anything.
      for (let i = 0; i < 4; i++) expect(await kit.adapter.login(typed)).toEqual(refused)
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
      expect(kit.store.held()).toEqual(first.key)
    })

    it.each<[string, unknown, Reply]>([
      ['network_error', null, OFFLINE],
      ['http_502', null, 502],
      ['rate_limited', null, 429],
      ['unexpected_response', { surprise: true }, 200]
    ])('says %s after one request, and keeps who is signed in', async (error, data, reply) => {
      const kit = await ready()
      const lease = kit.adapter.captureLease()
      kit.web.on(ask, data, reply)
      expect(await kit.adapter.login(typed)).toEqual({ ok: false, needs2fa: false, error })
      expect(kit.web.asked).toEqual([ask])
      expect(kit.adapter.captureLease()).toBe(lease)
      expect(kit.accounts).not.toContain(null)
    })

    it.each([
      { username: ' ', password: 'x' },
      { username: 'neo', password: '' },
      { username: 'neo\n', password: 'x' },
      { username: 'neo', password: 'x\u0000' }
    ])('sends nothing for what cannot be a sign-in (%#)', async (odd) => {
      const kit = side.kit()
      expect(await kit.adapter.login(odd)).toMatchObject({ error: 'invalid_credentials' })
      expect(kit.web.asked).toEqual([])
    })

    it('takes a password in any alphabet', async () => {
      const kit = side.kit()
      expect(await kit.adapter.login({ username: 'ネオ', password: '赤い薬' })).toEqual({
        ok: true
      })
    })

    it('as somebody else ends the old session first', async () => {
      const kit = await ready()
      const lease = kit.adapter.captureLease()!
      asSecond(kit.web)
      expect(await kit.adapter.login(typed)).toEqual({ ok: true })
      expect(lease.aborted).toBe(true)
      expect(kit.accounts.slice(-2)).toEqual([null, second.accountId])
      expect(kit.store.held()).toEqual(second.key)
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(second))
    })

    it('as the same person with a new key ends the session, not the account', async () => {
      const kit = side.kit()
      asSecond(kit.web)
      await kit.adapter.login(typed)
      const lease = kit.adapter.captureLease()!
      const [data, reply] = side.secondReply
      kit.web.on(ask, { ...data, accessKey: 'key-3' }, { ...reply, setCookies: ['auth=three'] })
      const told = kit.accounts.length
      expect(await kit.adapter.login(typed)).toEqual({ ok: true })
      expect(lease.aborted).toBe(true)
      expect(kit.accounts.slice(told)).toEqual([second.accountId])
      expect(kit.store.saved).toHaveLength(2)
    })

    it('is over when the key cannot be saved', async () => {
      const kit = await ready()
      asSecond(kit.web)
      kit.store.failNextSave()
      expect(await kit.adapter.login(typed)).toEqual({
        ok: false,
        needs2fa: false,
        error: 'credential_persistence_failed',
        sessionCleared: true
      })
      expect(await kit.adapter.getAuthStatus()).toEqual(nobody)
      expect(kit.adapter.captureLease()).toBeNull()
      expect(kit.store.held()).toBeUndefined()
      expect(kit.accounts.at(-1)).toBeNull()
    })

    it.each(['before', 'after'])(
      'twice at once: the later one counts, with the older answer %s its own',
      async (order) => {
        const kit = side.kit()
        const answers = [kit.web.hold(ask), kit.web.hold(ask)]
        const older = kit.adapter.login(typed)
        await vi.waitFor(() => expect(kit.web.asked).toHaveLength(1))
        const newer = kit.adapter.login(typed)
        await vi.waitFor(() => expect(kit.web.asked).toHaveLength(2))
        const answerOlder = async (): Promise<void> => {
          const [data, reply] = side.firstReply
          answers[0]!(data, { ...reply, isLate: true })
          expect(await older).toMatchObject({ ok: false })
        }
        if (order === 'before') await answerOlder()
        answers[1]!(...side.secondReply)
        expect(await newer).toEqual({ ok: true })
        if (order === 'after') await answerOlder()
        expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(second))
        expect(kit.store.saved).toEqual([second.key])
      }
    )

    it('is called off by signing out', async () => {
      const kit = await ready()
      const answer = kit.web.hold(ask)
      const login = kit.adapter.login(typed)
      await vi.waitFor(() => expect(kit.web.asked).toEqual([ask]))
      kit.adapter.clearSession()
      const [data, reply] = side.secondReply
      answer(data, { ...reply, isLate: true })
      expect(await login).toMatchObject({ ok: false })
      expect(await kit.adapter.getAuthStatus()).toEqual(nobody)
      expect(kit.store.held()).toBeUndefined()
    })
  })

  describe('with a key another program has', () => {
    it('shows it to the platform, then saves it', async () => {
      const kit = side.kit()
      expect(await side.import(kit, first.key)).toEqual({ ok: true })
      expect(kit.store.saved).toEqual([first.key])
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
    })

    it('sends nothing for one that cannot be a key', async () => {
      const kit = side.kit()
      const notFound = { ok: false, needs2fa: false, error: 'session_import_not_found' }
      expect(await side.import(kit, side.badKey)).toEqual(notFound)
      expect(await side.import(kit, null)).toEqual(notFound)
      expect(kit.web.asked).toEqual([])
    })

    it('says that the platform turned it down, and keeps who is signed in', async () => {
      const kit = await ready()
      kit.web.on(ask, null, 401)
      expect(await side.import(kit, second.key)).toEqual({
        ok: false,
        needs2fa: false,
        error: 'session_import_rejected'
      })
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
      expect(kit.store.held()).toEqual(first.key)
    })
  })

  describe('a key from an earlier run', () => {
    it('is used for nothing before the platform accepted it', async () => {
      const kit = side.kit({ isSaved: true })
      kit.listen()
      expect(kit.adapter.captureLease()).toBeNull()
      await expect(kit.adapter.getFriends()).rejects.toThrow(AuthError)
      expect(kit.web.asked).toEqual([])
      expect(kit.sockets).toEqual([])
      expect(kit.accounts).toEqual([])

      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
      expect(kit.adapter.captureLease()).toBeInstanceOf(AbortSignal)
      expect(kit.accounts).toEqual([first.accountId])
      await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
    })

    it('is asked about once, however many want to know, and saved again', async () => {
      const kit = side.kit({ isSaved: true })
      const all = [kit.adapter.getAuthStatus(), kit.adapter.getAuthStatus()]
      expect(await Promise.all(all)).toEqual([signedIn(first), signedIn(first)])
      await kit.adapter.getAuthStatus()
      expect(kit.web.asked).toEqual([ask])
      expect(kit.store.saved).toEqual([first.key])
    })

    it('that the platform turns down is gone, and the platform ended that session', async () => {
      const kit = side.kit({ isSaved: true })
      kit.web.on(ask, null, 401)
      const ended = { ...nobody, endedByPlatform: true }
      expect(await kit.adapter.getAuthStatus()).toEqual(ended)
      expect(await kit.adapter.getAuthStatus()).toEqual(ended)
      expect(kit.web.asked).toEqual([ask])
      expect(kit.store.held()).toBeUndefined()
      expect(kit.accounts.at(-1)).toBeNull()

      kit.adapter.clearSession()
      expect(await kit.adapter.getAuthStatus()).toEqual(nobody)
    })

    it('that was turned down is forgotten by the next sign-in', async () => {
      const kit = side.kit({ isSaved: true })
      kit.web.once(ask, null, 401)
      await kit.adapter.getAuthStatus()
      await kit.adapter.login(typed)
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
    })

    it('that was turned down goes even when the file cannot be written', async () => {
      const kit = side.kit({ isSaved: true })
      kit.store.delete = () => {
        throw new Error('disk busy')
      }
      kit.web.on(ask, null, 401)
      expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'unauthenticated' })
    })

    it.each<[string, unknown, Reply, object]>([
      ['no answer', null, OFFLINE, { unreachable: true }],
      ['a request to slow down', null, 429, { unreachable: true }],
      ['a server error', null, 503, {}],
      ['an unreadable answer', { surprise: true }, 200, {}]
    ])('stays for the next check after %s', async (_, data, reply, more) => {
      vi.useFakeTimers()
      const kit = side.kit({ isSaved: true })
      kit.web.once(ask, data, reply)
      const error = { platform, state: 'error', accountId: null, displayName: null, ...more }
      expect(await kit.adapter.getAuthStatus()).toEqual(error)
      expect(kit.store.held()).toEqual(first.key)
      expect(kit.adapter.captureLease()).toBeNull()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
    })

    it('that cannot be saved again signs out', async () => {
      const kit = side.kit({ isSaved: true })
      kit.store.failNextSave()
      expect(await kit.adapter.getAuthStatus()).toEqual(nobody)
      expect(kit.store.held()).toBeUndefined()
      expect(kit.accounts.at(-1)).toBeNull()
    })

    it('that cannot be read is none', async () => {
      const kit = side.kit()
      kit.store.load = () => 'auth=one\r\nX-Evil: 1'
      const again = side.kit()
      expect(await again.adapter.getAuthStatus()).toEqual(nobody)
      expect(again.web.asked).toEqual([])
    })

    it('gives way to a sign-in that lands during the check', async () => {
      const kit = side.kit({ isSaved: true })
      const answer = kit.web.hold(ask)
      const status = kit.adapter.getAuthStatus()
      await vi.waitFor(() => expect(kit.web.asked).toEqual([ask]))
      asSecond(kit.web)
      expect(await kit.adapter.login(typed)).toEqual({ ok: true })
      answer(null, { status: 401, isLate: true })
      expect(await status).toEqual(signedIn(second))
      expect(kit.store.held()).toEqual(second.key)
    })
  })

  describe('signing out', () => {
    it('forgets the account here and on disk, and says so', async () => {
      const kit = await ready()
      const events = kit.listen()
      const lease = kit.adapter.captureLease()!
      kit.adapter.clearSession()
      expect(lease.aborted).toBe(true)
      expect(kit.store.held()).toBeUndefined()
      expect(kit.accounts.at(-1)).toBeNull()
      expect(events).toEqual([
        { type: 'connection', platform, health: 'reconnecting' },
        { type: 'connection', platform, health: 'down' },
        { type: 'auth-invalidated', platform }
      ])
      expect(await kit.adapter.getAuthStatus()).toEqual(nobody)
    })

    it('changes nothing when the key cannot be deleted', async () => {
      const kit = await ready()
      const { delete: remove } = kit.store
      kit.store.delete = () => {
        throw new Error('disk busy')
      }
      expect(() => kit.adapter.clearSession()).toThrow('disk busy')
      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
      kit.store.delete = remove
    })

    it('stops what is on its way and what still waits', async () => {
      const kit = await ready()
      const answer = kit.web.hold(side.read)
      const running = read(kit)
      await vi.waitFor(() => expect(kit.web.asked).toEqual([side.read]))
      const waiting = read(kit)
      kit.adapter.clearSession()
      answer(side.readData, { isLate: true })
      await expect(running).rejects.toThrow(RequestCancelledError)
      await expect(waiting).rejects.toThrow(RequestCancelledError)
      expect(kit.web.asked).toEqual([side.read])
    })
  })

  describe('a request', () => {
    it('goes out with the key, follows no redirect and has a time limit', async () => {
      const kit = await ready()
      expect(await read(kit)).toBe(5)
      const { init, headers } = kit.web.sent[0]!
      expect(init).toMatchObject({ redirect: 'error', body: undefined })
      expect(init.signal).toBeInstanceOf(AbortSignal)
      expect(headers['User-Agent']).toMatch(/^VRX\/\d+\.\d+\.\d+\S* \(https:/)
      expect(headers).not.toHaveProperty('Content-Type')
    })

    it('says what it sends when it writes', async () => {
      const kit = await ready()
      kit.web.on(side.write, null)
      await kit.adapter.writeAccountNote(side.friendId, 'hello', kit.adapter.captureLease()!)
      expect(kit.web.sent).toMatchObject([
        { what: side.write, body: side.writeBody, headers: { 'Content-Type': 'application/json' } }
      ])
    })

    it('answered with a 401 ends the session but keeps the key for the next check', async () => {
      const kit = await ready()
      const events = kit.listen()
      const told = kit.accounts.length
      const lease = kit.adapter.captureLease()!
      kit.web.on(side.read, null, 401)
      await expect(read(kit)).rejects.toMatchObject({ name: 'AuthError', status: 401 })
      expect(lease.aborted).toBe(true)
      expect(kit.adapter.captureLease()).toBeNull()
      expect(events.filter(({ type }) => type === 'auth-invalidated')).toHaveLength(1)
      // The account's data stays until the platform says that the key is dead.
      expect(kit.accounts).toHaveLength(told)
      expect(kit.store.held()).toEqual(first.key)

      expect(await kit.adapter.getAuthStatus()).toEqual(signedIn(first))
      expect(kit.adapter.captureLease()!.aborted).toBe(false)
    })

    it('answered with a 403 leaves the session alone', async () => {
      const kit = await ready()
      const events = kit.listen()
      kit.web.on(side.read, null, 403)
      await expect(read(kit)).rejects.toMatchObject({ name: 'AuthError', status: 403 })
      expect(kit.adapter.captureLease()!.aborted).toBe(false)
      expect(events).not.toContainEqual({ type: 'auth-invalidated', platform })
    })

    it.each<[string, unknown, Reply, new (...args: never[]) => Error]>([
      ['a server error', null, 500, HttpStatusError],
      ['no answer', null, OFFLINE, NetworkError],
      ['another kind of reply', 'soon', 200, PlatformDataError]
    ])('fails once with %s', async (_, data, reply, kind) => {
      const kit = await ready()
      kit.web.on(side.read, data, reply)
      await expect(read(kit)).rejects.toThrow(kind)
      expect(kit.web.asked).toEqual([side.read])
    })

    it('whose reply breaks off is a failure of the network', async () => {
      const kit = await ready()
      const broken = new ReadableStream({ pull: (stream) => stream.error(new Error('reset')) })
      vi.stubGlobal('fetch', () => Promise.resolve(new Response(broken)))
      await expect(read(kit)).rejects.toThrow(NetworkError)
    })

    it('answered with nothing at all did what it was to do, unless it was to read', async () => {
      const kit = await ready()
      vi.stubGlobal('fetch', () => Promise.resolve(new Response('')))
      const lease = kit.adapter.captureLease()!
      await kit.adapter.writeAccountNote(side.friendId, 'hello', lease)
      await expect(read(kit)).rejects.toThrow(PlatformDataError)
    })

    it('waits for nobody: after a 429 nothing goes out until its time is over', async () => {
      vi.useFakeTimers()
      const kit = await ready({ admission: new ApiAdmissionController() })
      await vi.advanceTimersByTimeAsync(1_100)
      kit.web.once(side.read, null, { status: 429, headers: { 'Retry-After': '30' } })
      await expect(read(kit)).rejects.toThrow(RateLimitError)
      await expect(read(kit)).rejects.toThrow(RateLimitError)
      expect(await kit.adapter.login(typed)).toMatchObject({ error: 'rate_limited' })
      expect(kit.web.asked).toEqual([side.read])
      await vi.advanceTimersByTimeAsync(30_200)
      expect(await read(kit)).toBe(5)
    })
  })

  describe('three failures in a row', () => {
    /** The friends list is what VRX reads again and again on its own. */
    const friends = platform === 'vrchat' ? ask : 'GET /friends'

    async function failTwice(kit: SomeKit): Promise<void> {
      for (let i = 0; i < 2; i++) {
        kit.web.once(friends, null, 500)
        await expect(kit.adapter.getFriends()).rejects.toThrow(HttpStatusError)
      }
      kit.web.sent.length = 0
    }

    it('pause everything for a minute', async () => {
      vi.useFakeTimers()
      const kit = await ready()
      await failTwice(kit)
      kit.web.once(friends, null, OFFLINE)
      await expect(kit.adapter.getFriends()).rejects.toThrow(NetworkError)
      kit.web.sent.length = 0
      await expect(read(kit)).rejects.toThrow(RequestsPausedError)
      await expect(kit.adapter.getFriends()).rejects.toThrow(RequestsPausedError)
      expect(kit.web.asked).toEqual([])
      const paused = kit.log.mock.calls.filter(([, message]) => message.includes('pausing'))
      expect(paused).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(60_000)
      expect(await read(kit)).toBe(5)
    })

    it('stop also what waited for its turn', async () => {
      const kit = await ready()
      await failTwice(kit)
      const fail = kit.web.hold(friends)
      const last = kit.adapter.getFriends()
      await vi.waitFor(() => expect(kit.web.asked).toEqual([friends]))
      const turn = vi.spyOn(kit.admission, 'acquire')
      const { promise, resolve } = Promise.withResolvers<void>()
      turn.mockReturnValueOnce(promise)
      const waiting = read(kit)
      fail(null, 500)
      await expect(last).rejects.toThrow()
      resolve()
      await expect(waiting).rejects.toThrow(RequestsPausedError)
      expect(kit.web.asked).toEqual([friends])
    })

    it('let a sign-in through, which ends the pause', async () => {
      const kit = await ready()
      await failTwice(kit)
      kit.web.once(friends, null, 500)
      await expect(kit.adapter.getFriends()).rejects.toThrow()
      expect(await kit.adapter.login(typed)).toEqual({ ok: true })
      expect(await read(kit)).toBe(5)
    })

    it('do not count when something came through in between', async () => {
      const kit = await ready()
      await failTwice(kit)
      await read(kit)
      await failTwice(kit)
      expect(await read(kit)).toBe(5)
    })

    it('do not count when the user asked for them', async () => {
      const kit = await ready()
      for (let i = 0; i < 4; i++) {
        kit.web.once(side.read, null, 500)
        await expect(read(kit)).rejects.toThrow(HttpStatusError)
      }
      expect(await read(kit)).toBe(5)
    })

    it('count when a session is refused each time it opens again', async () => {
      const kit = await ready()
      kit.web.on(side.read, null, 401)
      for (let i = 0; i < 3; i++) {
        await kit.adapter.getAuthStatus()
        await expect(read(kit)).rejects.toThrow(AuthError)
      }
      await kit.adapter.getAuthStatus()
      await expect(read(kit)).rejects.toThrow(RequestsPausedError)
    })
  })

  describe('the live connection', () => {
    it('is one for everyone who listens, and ends with the last of them', async () => {
      const kit = await ready()
      const heard = vi.fn()
      const first = kit.adapter.subscribe(() => {
        throw new Error('broken')
      })
      const second = kit.adapter.subscribe(heard)
      await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
      const { socket } = kit.sockets[0]!
      socket.fire('open')
      expect(heard).toHaveBeenLastCalledWith({ type: 'connection', platform, health: 'live' })
      first()
      first()
      expect(socket.close).not.toHaveBeenCalled()
      second()
      expect(socket.close).toHaveBeenCalledOnce()
      expect(kit.sockets).toHaveLength(1)
    })

    it('starts with a sign-in for whoever listens already, and anew with the next', async () => {
      const kit = side.kit()
      const events = kit.listen()
      expect(events).toEqual([])
      await kit.adapter.login(typed)
      await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
      asSecond(kit.web)
      await kit.adapter.login(typed)
      expect(kit.sockets[0]!.socket.close).toHaveBeenCalled()
      await vi.waitFor(() => expect(kit.sockets).toHaveLength(2))
      kit.sockets[0]!.socket.fire('open')
      expect(events).not.toContainEqual({ type: 'connection', platform, health: 'live' })
    })

    it('is dropped on request once it is open, and comes back', async () => {
      const kit = await ready()
      kit.adapter.reconnectNow()
      kit.listen()
      await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
      const { socket } = kit.sockets[0]!
      kit.adapter.reconnectNow()
      expect(socket.terminate).not.toHaveBeenCalled()
      socket.fire('open')
      kit.adapter.reconnectNow()
      expect(socket.terminate).toHaveBeenCalledOnce()
    })

    it('refused with a 429 slows the requests down as well', async () => {
      const kit = await ready()
      kit.listen()
      await vi.waitFor(() => expect(kit.sockets).toHaveLength(1))
      const refusal = { statusCode: 429, retryAfter: '20' }
      kit.sockets[0]!.socket.fire('upgrade-rejected', refusal)
      await expect(read(kit)).rejects.toThrow(RateLimitError)
    })
  })
})
