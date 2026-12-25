import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdapterEvent } from '@shared/types'
import {
  CVR_KEY,
  CVR_ME,
  cvrKit,
  cvrMe,
  signedInCvr,
  type CvrKit
} from './__testutils__/accountKit'
import { OFFLINE, type Reply } from './__testutils__/fakeWeb'

const ASK = 'POST /users/auth'
const typed = { username: 'trinity', password: 'rabbit' }
const signedIn = {
  platform: 'chilloutvr',
  state: 'authenticated',
  accountId: CVR_ME,
  displayName: 'trinity'
}

describe('signing in to ChilloutVR', () => {
  it('sends the password once, and from then on the key it gave out', async () => {
    const kit = cvrKit()
    await kit.adapter.login(typed)
    const app = {
      Platform: 'pc_standalone',
      CompatibleVersions: '0,1,2',
      MatureContentDlc: 'false'
    }
    const [ask] = kit.web.sent
    expect(ask!.body).toEqual({ AuthType: 2, Username: 'trinity', Password: 'rabbit' })
    expect(ask!.headers).toMatchObject(app)
    expect(ask!.headers).not.toHaveProperty('AccessKey')

    kit.web.on('GET /friends', [])
    await kit.adapter.getFriends()
    expect(kit.web.sent[1]!.headers).toMatchObject({
      ...app,
      Username: 'trinity',
      AccessKey: 'key-1'
    })
  })

  it('shows the key of an earlier run once, as itself', async () => {
    const kit = cvrKit({ saved: CVR_KEY })
    expect(await kit.adapter.getAuthStatus()).toEqual(signedIn)
    expect(kit.web.sent.map(({ what, body }) => [what, body])).toEqual([
      [ASK, { AuthType: 1, Username: 'trinity', Password: 'key-1' }]
    ])
  })

  it('takes over and saves the new key such an answer may hold', async () => {
    const kit = cvrKit({ saved: CVR_KEY })
    kit.web.on(ASK, cvrMe({ accessKey: 'key-2' }))
    expect(await kit.adapter.getAuthStatus()).toEqual(signedIn)
    expect(kit.store.saved).toEqual([{ username: 'trinity', accessKey: 'key-2' }])
    kit.web.on('GET /friends', [])
    await kit.adapter.getFriends()
    expect(kit.web.sent.at(-1)!.headers).toMatchObject({ AccessKey: 'key-2' })
  })

  it.each<[string, Record<string, unknown>]>([
    ['no key', { accessKey: undefined }],
    ['a key that cannot go into a header', { accessKey: 'key\r\nX-Evil: 1' }],
    ['no name', { username: '' }],
    ['no id', { userId: undefined }],
    ['an id VRX cannot save under', { userId: 'bad id' }]
  ])('needs a whole answer, not one with %s', async (_, odd) => {
    const kit = cvrKit()
    kit.web.on(ASK, cvrMe(odd))
    expect(await kit.adapter.login(typed)).toMatchObject({ error: 'unexpected_response' })
    expect(kit.store.saved).toEqual([])
  })

  it('has no second factor', async () => {
    const kit = cvrKit()
    const answer = { ok: false, needs2fa: false, error: 'unsupported_2fa' }
    expect(await kit.adapter.verify2fa()).toEqual(answer)
    expect(kit.web.asked).toEqual([])
  })
})

describe('a refusal a dead key would get as well', () => {
  const PRIVATE = 'GET /users/a1b2c3d4-0000-4000-8000-000000000009'
  const over: AdapterEvent = { type: 'auth-invalidated', platform: 'chilloutvr' }
  const refused = ({ adapter }: CvrKit): Promise<unknown> =>
    adapter.getProfile('a1b2c3d4-0000-4000-8000-000000000009', adapter.captureLease()!)

  async function listening(): Promise<{ kit: CvrKit; events: AdapterEvent[] }> {
    const kit = await signedInCvr()
    kit.web.on(PRIVATE, null, 403)
    const events = kit.listen()
    await vi.advanceTimersByTimeAsync(0)
    return { kit, events }
  }
  const checks = ({ web }: CvrKit): number => web.asked.filter((what) => what === ASK).length

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('makes VRX show the key once more, and only once while it still counts', async () => {
    const { kit, events } = await listening()
    const lease = kit.adapter.captureLease()
    for (let i = 0; i < 5; i++) {
      await expect(refused(kit)).rejects.toMatchObject({ status: 403 })
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(checks(kit)).toBe(1)
    expect(events).not.toContainEqual(over)
    expect(kit.adapter.captureLease()).toBe(lease)
    expect(kit.sockets).toHaveLength(1)
  })

  it.each([401, 403])('ends the session when the key is refused too (%i)', async (status) => {
    const { kit, events } = await listening()
    kit.web.on(ASK, null, status)
    await expect(refused(kit)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toContainEqual(over)
    expect(kit.store.held()).toBeUndefined()
    expect(await kit.adapter.getAuthStatus()).toMatchObject({
      state: 'unauthenticated',
      endedByPlatform: true
    })
  })

  it.each<[string, unknown, Reply]>([
    ['nothing comes back', null, OFFLINE],
    ['ChilloutVR is down', null, 503],
    ['the answer says nothing', { odd: true }, 200]
  ])('changes nothing when %s', async (_, data, reply) => {
    const { kit, events } = await listening()
    kit.web.on(ASK, data, reply)
    await expect(refused(kit)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    await expect(refused(kit)).rejects.toThrow()
    expect(checks(kit)).toBe(1)
    expect(events).not.toContainEqual(over)
    expect(await kit.adapter.getAuthStatus()).toEqual(signedIn)
  })

  it('takes over a new key: another session of the same account', async () => {
    const { kit, events } = await listening()
    const lease = kit.adapter.captureLease()!
    kit.web.on(ASK, cvrMe({ accessKey: 'key-2' }))
    await expect(refused(kit)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    expect(kit.store.held()).toEqual({ username: 'trinity', accessKey: 'key-2' })
    expect(kit.accounts).not.toContain(null)
    expect(lease.aborted).toBe(true)
    expect(events).not.toContainEqual(over)
    // The live connection starts again with it, and it is not asked about again.
    expect(kit.sockets.map(({ headers }) => headers!.AccessKey)).toEqual(['key-1', 'key-2'])
    await expect(refused(kit)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    expect(checks(kit)).toBe(1)
  })

  it('is over when that new key cannot be saved', async () => {
    const { kit, events } = await listening()
    kit.web.on(ASK, cvrMe({ accessKey: 'key-2' }))
    kit.store.failNextSave()
    await expect(refused(kit)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toContainEqual(over)
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ state: 'unauthenticated' })
    expect(kit.accounts.at(-1)).toBeNull()
  })

  it('says nothing about who signed in meanwhile', async () => {
    const { kit } = await listening()
    const answer = kit.web.hold(ASK)
    await expect(refused(kit)).rejects.toThrow()
    kit.web.on(ASK, cvrMe({ username: 'morpheus', accessKey: 'key-2' }))
    expect(await kit.adapter.login({ username: 'morpheus', password: 'x' })).toEqual({ ok: true })
    answer(null, { status: 401, isLate: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(await kit.adapter.getAuthStatus()).toMatchObject({ displayName: 'morpheus' })
  })

  it.each([
    [401, 1],
    [403, 1],
    [500, 0]
  ])('a live connection turned down with a %i asks %i times', async (statusCode, times) => {
    const { kit } = await listening()
    for (let i = 0; i < 3; i++) {
      const { socket } = kit.sockets.at(-1)!
      socket.fire('upgrade-rejected', { statusCode, retryAfter: null })
      socket.fire('close')
      await vi.advanceTimersByTimeAsync(60_000)
    }
    expect(kit.sockets.length).toBeGreaterThan(3)
    expect(checks(kit)).toBe(times)
  })
})
