import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { COMMUNITY_CACHE_MS } from '@shared/community'
import { PERSON_ACTIONS, type PersonAction } from '@shared/personActions'
import type { AdapterEvent } from '@shared/types'
import type { CredentialStore } from './BaseAdapter'
import { CommunityDataError } from './CommunityAdapter'
import { AuthError, HttpStatusError, RateLimitError } from './errors'
import { ActionRefusedError } from './PersonActionsAdapter'
import { VrcAdapter } from './VrcAdapter'
import {
  instantAdmission,
  jsonResponse,
  markVrcSessionEstablished
} from './__testutils__/adapterTestKit'

const ME = 'usr_12345678-1234-1234-1234-123456789abc'
const FRIEND = 'usr_5a3c1e2d-0000-4000-8000-000000000001'
const OTHER = 'usr_5a3c1e2d-0000-4000-8000-000000000002'
const REQUEST = 'not_5a3c1e2d-0000-4000-8000-000000000001'
const BASE = 'https://api.vrchat.cloud/api/1'

const store = (): CredentialStore => ({
  load: () => 'auth=synthetic',
  save: () => {},
  delete: () => {}
})

function signedIn(): VrcAdapter {
  const adapter = new VrcAdapter(store(), instantAdmission())
  markVrcSessionEstablished(adapter)
  Object.assign(adapter as unknown as { accountId: string }, { accountId: ME })
  return adapter
}

/** VRChat answers every request from now on with this. */
function answers(
  body: unknown,
  status = 200
): Mock<(url: string, init: RequestInit) => Promise<Response>> {
  const fetchMock = vi.fn(async () => jsonResponse(body, status))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const act = (
  adapter: VrcAdapter,
  action: PersonAction,
  userId = FRIEND,
  requestId: string | null = REQUEST
): Promise<void> => adapter.act(action, { userId, requestId }, adapter.captureLease()!)

const isBlocked = (adapter: VrcAdapter, userId = FRIEND): Promise<boolean | null> =>
  adapter.getBlocked(userId, adapter.captureLease()!)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('VrcAdapter person actions', () => {
  it.each<[PersonAction, string, string, unknown]>([
    ['accept', 'PUT', `/auth/user/notifications/${REQUEST}/accept`, undefined],
    ['decline', 'PUT', `/auth/user/notifications/${REQUEST}/hide`, undefined],
    ['add', 'POST', `/user/${FRIEND}/friendRequest`, undefined],
    ['unfriend', 'DELETE', `/auth/user/friends/${FRIEND}`, undefined],
    ['block', 'POST', '/auth/user/playermoderations', { moderated: FRIEND, type: 'block' }],
    ['unblock', 'PUT', '/auth/user/unplayermoderate', { moderated: FRIEND, type: 'block' }]
  ])('%s: one %s %s', async (action, method, path, body) => {
    const fetchMock = answers({ success: { status_code: 200 } })
    await act(signedIn(), action)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(BASE + path)
    expect(init.method).toBe(method)
    expect(init.body === undefined ? undefined : JSON.parse(init.body as string)).toEqual(body)
    expect(init.headers).toMatchObject({
      Cookie: 'auth=synthetic',
      'User-Agent': expect.stringMatching(/^VRX\//)
    })
  })

  it('says a friend left as soon as VRChat took the Unfriend', async () => {
    const adapter = signedIn()
    const events: AdapterEvent[] = []
    adapter.subscribe((event) => events.push(event))
    const friendEvents = (): AdapterEvent[] =>
      events.filter(({ type }) => type.startsWith('friend'))
    answers({}, 500)
    await expect(act(adapter, 'unfriend')).rejects.toThrow()
    answers({})
    await act(adapter, 'block')
    expect(friendEvents()).toEqual([])
    await act(adapter, 'unfriend')
    expect(friendEvents()).toEqual([
      { type: 'friend-removed', platform: 'vrchat', platformUserId: FRIEND }
    ])
    adapter.clearSession()
  })

  it('never sends one again after a 429', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const fetchMock = answers({}, 429)
    await expect(act(signedIn(), 'block')).rejects.toBeInstanceOf(RateLimitError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('tells a refusal from a failure and from a session that is over', async () => {
    const adapter = signedIn()
    const events: string[] = []
    adapter.subscribe((event) => events.push(event.type))
    answers({}, 404)
    await expect(act(adapter, 'accept')).rejects.toBeInstanceOf(ActionRefusedError)
    answers({}, 403)
    await expect(act(adapter, 'block')).rejects.toBeInstanceOf(ActionRefusedError)
    answers({}, 500)
    await expect(act(adapter, 'accept')).rejects.toBeInstanceOf(HttpStatusError)
    expect(events).not.toContain('auth-invalidated')
    answers({}, 401)
    await expect(act(adapter, 'accept')).rejects.toBeInstanceOf(AuthError)
    expect(events).toContain('auth-invalidated')
  })

  it('sends nothing about the signed-in user or for a malformed ID', async () => {
    const fetchMock = answers({})
    const adapter = signedIn()
    for (const action of PERSON_ACTIONS) {
      for (const userId of [ME, 'usr_x/../../auth', '../auth/user', '']) {
        await expect(act(adapter, action, userId)).rejects.toBeInstanceOf(ActionRefusedError)
      }
    }
    for (const requestId of [null, '', '../x']) {
      await expect(act(adapter, 'accept', FRIEND, requestId)).rejects.toBeInstanceOf(
        ActionRefusedError
      )
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('needs a session that is safely kept', () => {
    expect(new VrcAdapter(store(), instantAdmission()).captureLease()).toBeNull()
  })
})

describe('VrcAdapter block list', () => {
  it('reads it the way VRCX does, once for every profile', async () => {
    const fetchMock = answers([
      { id: 'pmod_1', type: 'block', targetUserId: FRIEND },
      { id: 'pmod_2', type: 'mute', targetUserId: OTHER }
    ])
    const adapter = signedIn()
    await expect(Promise.all([isBlocked(adapter), isBlocked(adapter, OTHER)])).resolves.toEqual([
      true,
      false
    ])
    await expect(isBlocked(adapter)).resolves.toBe(true)
    // No filter: VRCX asks for the whole list, and the filtered form read as
    // "signed out" on a real account.
    expect(fetchMock.mock.calls.map(([url, { method }]) => [method, url])).toEqual([
      ['GET', `${BASE}/auth/user/playermoderations`]
    ])
  })

  it('reads it again after five minutes', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1_000)
    const fetchMock = answers([])
    const adapter = signedIn()
    await isBlocked(adapter)
    now.mockReturnValue(1_000 + COMMUNITY_CACHE_MS - 1)
    await isBlocked(adapter)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    now.mockReturnValue(1_000 + COMMUNITY_CACHE_MS)
    await isBlocked(adapter)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['block', 'unblock'] as const)('reads it again after its own %s', async (action) => {
    const fetchMock = answers([])
    const adapter = signedIn()
    await isBlocked(adapter)
    // Another action says nothing about it.
    await act(adapter, 'add')
    await isBlocked(adapter)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await act(adapter, action)
    answers([{ type: 'block', targetUserId: FRIEND }])
    await expect(isBlocked(adapter)).resolves.toBe(true)
  })

  it('takes a reply it cannot read as an error, not as not blocked', async () => {
    answers({ error: 'nope' })
    await expect(isBlocked(signedIn())).rejects.toBeInstanceOf(CommunityDataError)
  })
})
