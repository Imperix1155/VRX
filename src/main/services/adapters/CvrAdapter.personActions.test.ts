import { afterEach, describe, expect, it, vi } from 'vitest'
import { PERSON_ACTIONS, type PersonAction } from '@shared/personActions'
import type { AdapterEvent } from '@shared/types'
import type { CredentialStore } from './BaseAdapter'
import { CommunityDataError } from './CommunityAdapter'
import { CvrAdapter } from './CvrAdapter'
import type { CVRCredentials } from './CvrApiClient'
import { CVRRateLimitError, RequestCancelledError, SocketClosedError } from './errors'
import { ActionRefusedError } from './PersonActionsAdapter'
import { instantAdmission, jsonResponse } from './__testutils__/adapterTestKit'
import { FakeSocket } from './__testutils__/fakeSocket'

const ME = '3a1661f1-3eeb-426e-92ec-1b2f08e609b5'
const FRIEND = 'b81d5892-5119-4f44-b473-7bf4ffda0458'

function store(): CredentialStore {
  const credentials: CVRCredentials = { username: 'cvr-user', accessKey: 'cvr-access-key' }
  return { load: () => JSON.stringify(credentials), save: () => {}, delete: () => {} }
}

function signedIn(socket = new FakeSocket(), accountId = ME): CvrAdapter {
  const adapter = new CvrAdapter(store(), instantAdmission(), { socketFactory: () => socket })
  Object.assign(
    adapter as unknown as { validated: boolean; accountId: string; displayName: string },
    { validated: true, accountId, displayName: 'Guide visitor' }
  )
  return adapter
}

async function connected(accountId = ME): Promise<{
  adapter: CvrAdapter
  socket: FakeSocket
  events: AdapterEvent[]
  stop: () => void
}> {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(jsonResponse({ message: 'ok', data: [] })))
  )
  const socket = new FakeSocket()
  const adapter = signedIn(socket, accountId)
  const events: AdapterEvent[] = []
  const stop = adapter.subscribe((event) => events.push(event))
  await new Promise((resolve) => setImmediate(resolve))
  socket.fire('open')
  return { adapter, socket, events, stop }
}

const act = (adapter: CvrAdapter, action: PersonAction, userId = FRIEND): Promise<void> =>
  adapter.act(action, { userId, requestId: userId }, adapter.captureLease()!)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('CvrAdapter person actions', () => {
  it('sends one frame per action on the live connection, and claims nothing more', async () => {
    const { adapter, socket, events, stop } = await connected()
    const heard = events.length
    for (const action of PERSON_ACTIONS) await act(adapter, action)
    expect(socket.sent).toEqual(
      [6, 7, 5, 8, 30, 31].map((RequestType) => ({ RequestType, Data: { id: FRIEND } }))
    )
    // ChilloutVR answers no frame: the list it sends afterwards says who is a friend.
    expect(events).toHaveLength(heard)
    stop()
  })

  it('sends nothing and says so while the connection is closed', async () => {
    const adapter = signedIn()
    expect(adapter.canAct()).toBe(false)
    await expect(act(adapter, 'block')).rejects.toBeInstanceOf(SocketClosedError)

    const live = await connected()
    expect(live.adapter.canAct()).toBe(true)
    live.socket.fire('close', 1006, Buffer.from(''))
    expect(live.adapter.canAct()).toBe(false)
    await expect(act(live.adapter, 'unfriend')).rejects.toBeInstanceOf(SocketClosedError)
    expect(live.socket.sent).toEqual([])
    live.stop()

    // Closing already, though its close event is still to come: `ws` would take
    // the frame and drop it.
    const closing = await connected()
    closing.socket.readyState = 2
    expect(closing.adapter.canAct()).toBe(false)
    await expect(act(closing.adapter, 'block')).rejects.toBeInstanceOf(SocketClosedError)
    expect(closing.socket.sent).toEqual([])
    closing.stop()
  })

  it('waits out a 429 cooldown', async () => {
    const { adapter, socket, stop } = await connected()
    Object.defineProperty(
      (adapter as unknown as { admission: object }).admission,
      'cooldownRemainingMs',
      { get: () => 5_000 }
    )
    for (const action of PERSON_ACTIONS)
      await expect(act(adapter, action)).rejects.toBeInstanceOf(CVRRateLimitError)
    expect(socket.sent).toEqual([])
    stop()
  })

  it('sends nothing about the signed-in user, for a malformed ID or an old session', async () => {
    // ChilloutVR may write the account's own ID in either case.
    const { adapter, socket, stop } = await connected(ME.toUpperCase())
    for (const userId of [ME, 'not-a-guid', '../users/auth', ''])
      await expect(act(adapter, 'block', userId)).rejects.toBeInstanceOf(ActionRefusedError)
    const lease = adapter.captureLease()!
    adapter.clearSession()
    await expect(
      adapter.act('block', { userId: FRIEND, requestId: null }, lease)
    ).rejects.toBeInstanceOf(RequestCancelledError)
    expect(socket.sent).toEqual([])
    stop()
  })
})

describe('CvrAdapter block check', () => {
  const isBlocked = (adapter: CvrAdapter): Promise<boolean | null> =>
    adapter.getBlocked(FRIEND, adapter.captureLease()!)
  const person = (data: object): Response => jsonResponse({ message: 'ok', data })

  it('reads isBlocked from the person record', async () => {
    const fetchMock = vi.fn(async (...sent: [string]) => {
      void sent
      return person({ id: FRIEND.toUpperCase(), isBlocked: true })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(isBlocked(signedIn())).resolves.toBe(true)
    expect(new URL(fetchMock.mock.calls[0]![0]).pathname).toBe(`/1/users/${FRIEND}`)
  })

  it('does not know when the record does not say, and refuses another person', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(person({ id: FRIEND }))
        .mockResolvedValueOnce(person({ id: ME, isBlocked: true }))
    )
    await expect(isBlocked(signedIn())).resolves.toBeNull()
    // Another adapter: the first answer would serve this read too.
    await expect(isBlocked(signedIn())).rejects.toBeInstanceOf(CommunityDataError)
  })
})
